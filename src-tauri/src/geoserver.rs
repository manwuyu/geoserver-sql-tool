use reqwest::{Client, Method, Url};
use serde::Serialize;
use std::time::Duration;

const MAX_RESPONSE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct GeoServerReply {
    pub status: u16,
    pub body: String,
}

fn parse_request(method: &str, raw_url: &str) -> Result<(Method, Url), String> {
    let method = match method {
        "GET" => Method::GET,
        "PUT" => Method::PUT,
        _ => return Err("仅支持 GeoServer GET 和 PUT 请求。".into()),
    };
    let url = Url::parse(raw_url).map_err(|_| "GeoServer 地址格式无效。".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("GeoServer 地址只支持 HTTP 或 HTTPS。".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("请勿将账号密码写入 GeoServer URL。".into());
    }
    Ok((method, url))
}

#[tauri::command]
pub async fn geoserver_request(
    method: String,
    url: String,
    username: String,
    password: String,
    body: Option<String>,
) -> Result<GeoServerReply, String> {
    let (method, url) = parse_request(&method, &url)?;
    if username.trim().is_empty() {
        return Err("GeoServer 用户名不能为空。".into());
    }
    if method == Method::PUT && body.is_none() {
        return Err("PUT 请求缺少完整 GeoServer JSON 对象。".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "无法初始化 GeoServer 网络连接。".to_string())?;
    let mut request = client
        .request(method.clone(), url)
        .basic_auth(username, Some(password));
    if method == Method::PUT {
        request = request.header(reqwest::header::CONTENT_TYPE, "application/json");
        request = request.body(body.unwrap_or_default());
    }

    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            "GeoServer 请求超时，服务器状态可能未知。请先重新读取确认状态，不要盲目重发。"
                .to_string()
        } else {
            "无法连接 GeoServer。请检查地址、网络和服务状态；认证信息已从错误中省略。".to_string()
        }
    })?;
    let status = response.status().as_u16();
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "无法读取 GeoServer 响应正文。".to_string())?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err("GeoServer 响应超过 10 MB 安全上限。".into());
    }
    let body = String::from_utf8(bytes.to_vec())
        .map_err(|_| "GeoServer 响应不是有效 UTF-8 文本。".to_string())?;
    Ok(GeoServerReply { status, body })
}

#[cfg(test)]
mod tests {
    use super::{geoserver_request, parse_request};
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn local_rest_get_put_preserves_json_and_returns_status_separately() {
        // 只连接本机模拟服务，验证实际 Rust HTTP 命令，不访问用户环境。
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let original = r#"{"featureType":{"name":"mock_view","sql":"select 1"}}"#;
        let changed = r#"{"featureType":{"name":"mock_view","sql":"select 2"}}"#;
        let server = std::thread::spawn(move || {
            let mut current = original;
            for expected_method in ["GET", "PUT", "GET"] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0; 4096];
                let header_end = loop {
                    let count = socket.read(&mut buffer).unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&buffer[..count]);
                    if let Some(position) = bytes.windows(4).position(|chunk| chunk == b"\r\n\r\n")
                    {
                        break position + 4;
                    }
                };
                let headers = String::from_utf8(bytes[..header_end].to_vec()).unwrap();
                assert!(
                    headers.starts_with(&format!("{expected_method} /geoserver/rest/mock.json "))
                );
                let lower = headers.to_lowercase();
                assert!(lower.contains("authorization: basic "));
                let length: usize = lower
                    .lines()
                    .find_map(|line| {
                        line.strip_prefix("content-length:")
                            .map(|value| value.trim().parse().unwrap())
                    })
                    .unwrap_or(0);
                while bytes.len() < header_end + length {
                    let count = socket.read(&mut buffer).unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&buffer[..count]);
                }
                if expected_method == "PUT" {
                    assert!(lower.contains("content-type: application/json"));
                    assert_eq!(&bytes[header_end..header_end + length], changed.as_bytes());
                    current = changed;
                }
                let body = if expected_method == "PUT" {
                    ""
                } else {
                    current
                };
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            let mut expected_sql = "select 1";
            for method in ["GET", "PUT", "GET"] {
                if method == "PUT" {
                    expected_sql = "select 2";
                }
                let reply = geoserver_request(
                    method.into(),
                    format!("http://{address}/geoserver/rest/mock.json"),
                    "mock-user".into(),
                    "mock-password".into(),
                    if method == "PUT" {
                        Some(changed.into())
                    } else {
                        None
                    },
                )
                .await
                .unwrap();
                assert_eq!(reply.status, 200);
                if method != "PUT" {
                    let actual: serde_json::Value = serde_json::from_str(&reply.body).unwrap();
                    assert_eq!(actual["featureType"]["sql"], expected_sql);
                    assert!(!reply.body.contains("HTTP/"));
                }
            }
        });
        server.join().unwrap();
    }

    #[test]
    fn permits_only_http_get_and_put_without_embedded_credentials() {
        assert!(parse_request("GET", "http://localhost/geoserver/rest").is_ok());
        assert!(parse_request("PUT", "https://example.test/geoserver/rest").is_ok());
        assert!(parse_request("POST", "http://localhost/geoserver/rest").is_err());
        assert!(parse_request("GET", "file:///tmp/config.json").is_err());
        assert!(parse_request("GET", "http://user:pass@localhost/geoserver").is_err());
    }
}
