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
        "POST" => Method::POST,
        _ => return Err("GeoServer 请求方法不受支持。".into()),
    };
    let url = Url::parse(raw_url).map_err(|_| "GeoServer 地址格式无效。".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("GeoServer 地址只支持 HTTP 或 HTTPS。".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("请勿将账号密码写入 GeoServer URL。".into());
    }
    if method == Method::POST {
        let path = url.path().trim_end_matches('/');
        let is_reload = path.ends_with("/rest/reload");
        let is_feature_type_create = path.split('/').collect::<Vec<_>>().windows(6).any(|parts| {
            parts[0] == "rest"
                && parts[1] == "workspaces"
                && !parts[2].is_empty()
                && parts[3] == "datastores"
                && !parts[4].is_empty()
                && parts[5] == "featuretypes.json"
        });
        if !is_reload && !is_feature_type_create {
            return Err("POST 仅允许用于 /rest/reload 或 workspace/datastore 的 featuretypes.json 创建端点。".into());
        }
        if is_feature_type_create && url.query().is_some() {
            return Err("Feature Type 创建地址不能包含查询参数。".into());
        }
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
    if method == Method::POST && !url.path().trim_end_matches('/').ends_with("/rest/reload") {
        let raw_body = body
            .as_deref()
            .ok_or("Feature Type 创建请求缺少 JSON body。")?;
        let value: serde_json::Value = serde_json::from_str(raw_body)
            .map_err(|_| "Feature Type 创建请求 body 不是有效 JSON。")?;
        let feature_type = value
            .get("featureType")
            .ok_or("JSON 缺少 featureType 对象。")?;
        let name = feature_type
            .get("name")
            .and_then(serde_json::Value::as_str)
            .ok_or("featureType.name 缺失或无效。")?;
        if feature_type
            .get("nativeName")
            .and_then(serde_json::Value::as_str)
            != Some(name)
        {
            return Err("featureType.nativeName 必须与 name 一致。".into());
        }
        let raw_entries = feature_type
            .get("metadata")
            .and_then(|value| value.get("entry"))
            .ok_or("featureType.metadata.entry 缺失或无效。")?;
        let entries = raw_entries
            .as_array()
            .cloned()
            .unwrap_or_else(|| vec![raw_entries.clone()]);
        let matching = entries.iter().any(|entry| {
            entry.get("@key").and_then(serde_json::Value::as_str) == Some("JDBC_VIRTUAL_TABLE")
                && entry
                    .get("virtualTable")
                    .and_then(|value| value.get("name"))
                    .and_then(serde_json::Value::as_str)
                    == Some(name)
        });
        if !matching {
            return Err("未找到名称与 Feature Type 一致的 JDBC Virtual Table。".into());
        }
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "无法初始化 GeoServer 网络连接。".to_string())?;
    let mut request = client
        .request(method.clone(), url)
        .basic_auth(username, Some(password));
    if method == Method::PUT || (method == Method::POST && body.is_some()) {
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
    fn permits_reload_post_and_rejects_other_methods_or_embedded_credentials() {
        assert!(parse_request("GET", "http://localhost/geoserver/rest").is_ok());
        assert!(parse_request("PUT", "https://example.test/geoserver/rest").is_ok());
        assert!(parse_request("POST", "http://localhost/geoserver/rest/reload").is_ok());
        assert!(parse_request("POST", "http://localhost/custom-context/rest/reload").is_ok());
        assert!(parse_request("POST", "http://localhost/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json").is_ok());
        assert!(parse_request("POST", "http://localhost/geoserver/rest/workspaces/other/datastores/zhsw_gis/featuretypes.json").is_ok());
        assert!(parse_request("POST", "http://localhost/geoserver/rest/reset").is_err());
        assert!(parse_request("POST", "http://localhost/geoserver/rest").is_err());
        assert!(parse_request("POST", "http://localhost/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes/old.json").is_err());
        assert!(parse_request("POST", "http://localhost/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json?quietOnNotFound=true").is_err());
        assert!(parse_request("GET", "file:///tmp/config.json").is_err());
        assert!(parse_request("GET", "http://user:pass@localhost/geoserver").is_err());
    }

    #[test]
    fn feature_type_post_sends_full_json_and_rejects_malformed_or_mismatched_payloads() {
        let body = r#"{malformed"#;
        assert!(tauri::async_runtime::block_on(geoserver_request(
            "POST".into(),
            "http://localhost/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json".into(),
            "mock".into(), "pw".into(), Some(body.into()),
        )).is_err());

        let bad_body = r#"{"featureType":{"name":"new_view","nativeName":"wrong","metadata":{"entry":[{"@key":"JDBC_VIRTUAL_TABLE","virtualTable":{"name":"new_view"}}]}}}"#;
        assert!(tauri::async_runtime::block_on(geoserver_request(
            "POST".into(),
            "http://localhost/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json".into(),
            "mock".into(), "pw".into(), Some(bad_body.into()),
        )).is_err());

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let expected = r#"{"featureType":{"name":"new_view","nativeName":"new_view","metadata":{"entry":{"@key":"JDBC_VIRTUAL_TABLE","virtualTable":{"name":"new_view","sql":"select 1"}}}}}"#;
        let server = std::thread::spawn(move || {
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
                if let Some(position) = bytes.windows(4).position(|chunk| chunk == b"\r\n\r\n") {
                    break position + 4;
                }
            };
            let headers = String::from_utf8(bytes[..header_end].to_vec())
                .unwrap()
                .to_lowercase();
            assert!(headers.starts_with(
                "post /geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json "
            ));
            assert!(headers.contains("content-type: application/json"));
            assert!(headers.contains("authorization: basic "));
            let length: usize = headers
                .lines()
                .find_map(|line| {
                    line.strip_prefix("content-length:")
                        .map(|value| value.trim().parse().unwrap())
                })
                .unwrap();
            while bytes.len() < header_end + length {
                let count = socket.read(&mut buffer).unwrap();
                assert!(count > 0);
                bytes.extend_from_slice(&buffer[..count]);
            }
            assert_eq!(&bytes[header_end..header_end + length], expected.as_bytes());
            write!(
                socket,
                "HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
        });
        let reply = tauri::async_runtime::block_on(geoserver_request(
            "POST".into(), format!("http://{address}/geoserver/rest/workspaces/zhsw/datastores/zhsw_gis/featuretypes.json"),
            "mock".into(), "pw".into(), Some(expected.into()),
        )).unwrap();
        assert_eq!(reply.status, 201);
        server.join().unwrap();
    }
}
