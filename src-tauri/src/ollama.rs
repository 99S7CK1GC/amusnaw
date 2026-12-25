use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OllamaStatus {
    pub available: bool,
    pub models: Vec<String>,
}

/// Checks localhost Ollama with a tight 500ms timeout and zero extra HTTP crate deps.
pub fn check_status() -> OllamaStatus {
    let addr: SocketAddr = "127.0.0.1:11434".parse().unwrap();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return OllamaStatus {
            available: false,
            models: Vec::new(),
        };
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let req = "GET /api/tags HTTP/1.1\r\nHost: 127.0.0.1:11434\r\nConnection: close\r\n\r\n";
    if stream.write_all(req.as_bytes()).is_err() {
        return OllamaStatus {
            available: false,
            models: Vec::new(),
        };
    }
    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    let body = resp.split("\r\n\r\n").nth(1).unwrap_or("");
    let Ok(json) = serde_json::from_str::<serde_json::Value>(body) else {
        return OllamaStatus {
            available: true,
            models: Vec::new(),
        };
    };
    let models = json
        .get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    OllamaStatus {
        available: true,
        models,
    }
}

pub fn ask_ollama(model: &str, prompt: &str) -> Result<String, String> {
    let addr: SocketAddr = "127.0.0.1:11434".parse().unwrap();
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(800))
        .map_err(|_| "Ollama is not running on 127.0.0.1:11434".to_string())?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let payload = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "stream": false
    })
    .to_string();
    let req = format!(
        "POST /api/generate HTTP/1.1\r\nHost: 127.0.0.1:11434\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        payload.len(),
        payload
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Failed sending to Ollama: {e}"))?;
    let mut resp = String::new();
    stream
        .read_to_string(&mut resp)
        .map_err(|e| format!("Failed reading Ollama reply: {e}"))?;
    let body = resp.split("\r\n\r\n").nth(1).unwrap_or("");
    let json: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("Invalid Ollama response: {e}"))?;
    json.get("response")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .ok_or_else(|| "Ollama returned an empty response".to_string())
}
