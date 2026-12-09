//! v0.6 AI agent plan §7 — tool calls for the desktop's own AI: the
//! person's cloud provider (`cloud_ai`) and local Ollama (`local_ai`).
//!
//! One neutral shape in and out, the same as the server's
//! `backend/lib/ai-providers.js`:
//!   messages: { role: system | user, content }
//!           | { role: assistant, content, toolCalls?: [{ id, name, arguments }], reasoning? }
//!           | { role: tool, toolCallId, name, content }
//!   tools:    [{ name, description, parameters (JSON schema) }]
//!   reply:    { content, toolCalls, usage: { input, output }, reasoning? }
//! Each protocol's request and reply are built and read here; nothing
//! about the board is known here.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::workspace::WorkspaceError;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub arguments: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolMessage {
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<ToolCall>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub reasoning: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolReply {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    pub usage: Usage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    pub model: String,
    pub provider: String,
}

const MAX_MESSAGES: usize = 200;
const MAX_BYTES: usize = 600_000;
const MAX_TOOLS: usize = 40;

fn tool_name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Checked before anything goes over the network.
pub fn validate(messages: &[ToolMessage], tools: &[ToolSpec]) -> Result<(), WorkspaceError> {
    let bad = |m: &str| Err(WorkspaceError::validation_failed(m.to_string()));
    if messages.is_empty() || messages.len() > MAX_MESSAGES {
        return bad("AI chat needs 1 to 200 messages");
    }
    if tools.is_empty() || tools.len() > MAX_TOOLS {
        return bad("tools must be a list of 1 to 40");
    }
    for t in tools {
        if !tool_name_ok(&t.name) {
            return bad("every tool needs a name of letters, digits, _ or -");
        }
        if t.description.len() > 2000 || !t.parameters.is_object() {
            return bad("every tool needs a description and parameters (a JSON schema)");
        }
    }
    let mut total = 0usize;
    for m in messages {
        if !matches!(m.role.as_str(), "system" | "user" | "assistant" | "tool") {
            return bad("unknown message role");
        }
        if m.role == "tool" && (m.tool_call_id.as_deref().unwrap_or("").is_empty() || m.name.as_deref().unwrap_or("").is_empty()) {
            return bad("a tool result needs toolCallId and name");
        }
        total += m.content.len() + m.reasoning.as_deref().map_or(0, str::len);
        for c in &m.tool_calls {
            total += c.arguments.to_string().len();
        }
    }
    if total > MAX_BYTES {
        return bad("AI chat request is too large");
    }
    Ok(())
}

fn system_text(messages: &[ToolMessage]) -> String {
    messages.iter().filter(|m| m.role == "system").map(|m| m.content.as_str()).collect::<Vec<_>>().join("\n\n")
}

fn args_of(raw: Option<&Value>) -> Value {
    match raw {
        Some(Value::Object(_)) => raw.cloned().unwrap_or(json!({})),
        Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok().filter(Value::is_object).unwrap_or(json!({})),
        _ => json!({}),
    }
}

fn str_at<'a>(v: &'a Value, pointer: &str) -> Option<&'a str> {
    v.pointer(pointer).and_then(Value::as_str)
}

fn num_at(v: &Value, pointer: &str) -> u64 {
    v.pointer(pointer).and_then(Value::as_u64).unwrap_or(0)
}

// ---------------------------------------------------------------------------
// OpenAI-compatible (most providers)
// ---------------------------------------------------------------------------

pub fn openai_body(model: &str, messages: &[ToolMessage], tools: &[ToolSpec], max_tokens: u32) -> Value {
    let messages: Vec<Value> = messages
        .iter()
        .map(|m| {
            if m.role == "tool" {
                return json!({ "role": "tool", "tool_call_id": m.tool_call_id, "content": m.content });
            }
            if m.role == "assistant" && !m.tool_calls.is_empty() {
                let mut out = json!({
                    "role": "assistant",
                    "content": if m.content.is_empty() { Value::Null } else { Value::String(m.content.clone()) },
                    "tool_calls": m.tool_calls.iter().map(|c| json!({
                        "id": c.id, "type": "function",
                        "function": { "name": c.name, "arguments": c.arguments.to_string() },
                    })).collect::<Vec<_>>(),
                });
                // DeepSeek's thinking models want their reasoning back with the tool calls.
                if let Some(r) = &m.reasoning {
                    out["reasoning_content"] = Value::String(r.clone());
                }
                return out;
            }
            json!({ "role": m.role, "content": m.content })
        })
        .collect();
    json!({
        "model": model,
        "messages": messages,
        "tools": tools.iter().map(|t| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.parameters } })).collect::<Vec<_>>(),
        "temperature": 0.3,
        "max_tokens": max_tokens,
        "stream": false,
    })
}

pub fn read_openai(data: &Value) -> (String, Vec<ToolCall>, Usage, Option<String>) {
    let message = data.pointer("/choices/0/message").cloned().unwrap_or(json!({}));
    let calls = message
        .get("tool_calls")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .enumerate()
                .filter_map(|(i, c)| {
                    let name = str_at(c, "/function/name")?;
                    Some(ToolCall {
                        id: c.get("id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("call_{i}")),
                        name: name.to_string(),
                        arguments: args_of(c.pointer("/function/arguments")),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    (
        message.get("content").and_then(Value::as_str).unwrap_or("").to_string(),
        calls,
        Usage { input: num_at(data, "/usage/prompt_tokens"), output: num_at(data, "/usage/completion_tokens") },
        message.get("reasoning_content").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string),
    )
}

// ---------------------------------------------------------------------------
// Anthropic
// ---------------------------------------------------------------------------

pub fn anthropic_body(model: &str, messages: &[ToolMessage], tools: &[ToolSpec], max_tokens: u32) -> Value {
    let mut out: Vec<Value> = Vec::new();
    for m in messages {
        match m.role.as_str() {
            "system" => {}
            "tool" => {
                let block = json!({ "type": "tool_result", "tool_use_id": m.tool_call_id, "content": m.content });
                // Results of one turn's calls go back together, in one user message.
                let joined = out.last_mut().and_then(|last| {
                    let all_results = last["role"] == "user"
                        && last["content"].as_array().is_some_and(|b| b.iter().all(|x| x["type"] == "tool_result"));
                    if all_results {
                        last["content"].as_array_mut()
                    } else {
                        None
                    }
                });
                match joined {
                    Some(blocks) => blocks.push(block),
                    None => out.push(json!({ "role": "user", "content": [block] })),
                }
            }
            "assistant" if !m.tool_calls.is_empty() => {
                let mut blocks: Vec<Value> = Vec::new();
                if !m.content.is_empty() {
                    blocks.push(json!({ "type": "text", "text": m.content }));
                }
                for c in &m.tool_calls {
                    blocks.push(json!({ "type": "tool_use", "id": c.id, "name": c.name, "input": c.arguments }));
                }
                out.push(json!({ "role": "assistant", "content": blocks }));
            }
            role => out.push(json!({ "role": if role == "assistant" { "assistant" } else { "user" }, "content": m.content })),
        }
    }
    let mut body = json!({
        "model": model,
        "messages": out,
        "tools": tools.iter().map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.parameters })).collect::<Vec<_>>(),
        "temperature": 0.3,
        "max_tokens": max_tokens,
    });
    let system = system_text(messages);
    if !system.is_empty() {
        body["system"] = Value::String(system);
    }
    body
}

pub fn read_anthropic(data: &Value) -> (String, Vec<ToolCall>, Usage, Option<String>) {
    let blocks = data.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
    let text = blocks.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n");
    let calls = blocks
        .iter()
        .filter(|b| b["type"] == "tool_use")
        .filter_map(|b| Some(ToolCall { id: b["id"].as_str()?.to_string(), name: b["name"].as_str()?.to_string(), arguments: args_of(b.get("input")) }))
        .collect();
    (text, calls, Usage { input: num_at(data, "/usage/input_tokens"), output: num_at(data, "/usage/output_tokens") }, None)
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------

pub fn gemini_body(messages: &[ToolMessage], tools: &[ToolSpec], max_tokens: u32) -> Value {
    let mut contents: Vec<Value> = Vec::new();
    for m in messages {
        match m.role.as_str() {
            "system" => {}
            "tool" => {
                let part = json!({ "functionResponse": { "name": m.name, "response": { "result": m.content } } });
                let joined = contents.last_mut().and_then(|last| {
                    let all_responses = last["role"] == "user"
                        && last["parts"].as_array().is_some_and(|p| p.iter().all(|x| x.get("functionResponse").is_some()));
                    if all_responses {
                        last["parts"].as_array_mut()
                    } else {
                        None
                    }
                });
                match joined {
                    Some(parts) => parts.push(part),
                    None => contents.push(json!({ "role": "user", "parts": [part] })),
                }
            }
            "assistant" => {
                let mut parts: Vec<Value> = Vec::new();
                if !m.content.is_empty() {
                    parts.push(json!({ "text": m.content }));
                }
                for c in &m.tool_calls {
                    parts.push(json!({ "functionCall": { "name": c.name, "args": c.arguments } }));
                }
                contents.push(json!({ "role": "model", "parts": parts }));
            }
            _ => contents.push(json!({ "role": "user", "parts": [{ "text": m.content }] })),
        }
    }
    let mut body = json!({
        "contents": contents,
        "tools": [{ "functionDeclarations": tools.iter().map(|t| json!({ "name": t.name, "description": t.description, "parameters": t.parameters })).collect::<Vec<_>>() }],
        "generationConfig": { "temperature": 0.3, "maxOutputTokens": max_tokens },
    });
    let system = system_text(messages);
    if !system.is_empty() {
        body["system_instruction"] = json!({ "parts": [{ "text": system }] });
    }
    body
}

pub fn read_gemini(data: &Value) -> (String, Vec<ToolCall>, Usage, Option<String>) {
    let parts = data.pointer("/candidates/0/content/parts").and_then(Value::as_array).cloned().unwrap_or_default();
    let text = parts.iter().filter_map(|p| p["text"].as_str()).collect::<String>();
    let calls = parts
        .iter()
        .enumerate()
        .filter_map(|(i, p)| {
            let name = str_at(p, "/functionCall/name")?;
            Some(ToolCall { id: format!("call_{i}_{name}"), name: name.to_string(), arguments: args_of(p.pointer("/functionCall/args")) })
        })
        .collect();
    (
        text,
        calls,
        Usage { input: num_at(data, "/usageMetadata/promptTokenCount"), output: num_at(data, "/usageMetadata/candidatesTokenCount") },
        None,
    )
}

// ---------------------------------------------------------------------------
// Ollama (local)
// ---------------------------------------------------------------------------

pub fn ollama_body(model: &str, messages: &[ToolMessage], tools: &[ToolSpec]) -> Value {
    let messages: Vec<Value> = messages
        .iter()
        .map(|m| {
            if m.role == "tool" {
                return json!({ "role": "tool", "content": m.content, "tool_name": m.name });
            }
            if m.role == "assistant" && !m.tool_calls.is_empty() {
                return json!({
                    "role": "assistant",
                    "content": m.content,
                    "tool_calls": m.tool_calls.iter().map(|c| json!({ "function": { "name": c.name, "arguments": c.arguments } })).collect::<Vec<_>>(),
                });
            }
            json!({ "role": m.role, "content": m.content })
        })
        .collect();
    json!({
        "model": model,
        "messages": messages,
        "tools": tools.iter().map(|t| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.parameters } })).collect::<Vec<_>>(),
        "stream": false,
    })
}

pub fn read_ollama(data: &Value) -> (String, Vec<ToolCall>, Usage, Option<String>) {
    let calls = data
        .pointer("/message/tool_calls")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .enumerate()
                .filter_map(|(i, c)| {
                    let name = str_at(c, "/function/name")?;
                    Some(ToolCall { id: format!("call_{i}_{name}"), name: name.to_string(), arguments: args_of(c.pointer("/function/arguments")) })
                })
                .collect()
        })
        .unwrap_or_default();
    (
        str_at(data, "/message/content").unwrap_or("").to_string(),
        calls,
        Usage { input: num_at(data, "/prompt_eval_count"), output: num_at(data, "/eval_count") },
        str_at(data, "/message/thinking").filter(|s| !s.is_empty()).map(str::to_string),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(role: &str, content: &str) -> ToolMessage {
        ToolMessage { role: role.into(), content: content.into(), tool_calls: vec![], tool_call_id: None, name: None, reasoning: None }
    }

    fn turn() -> Vec<ToolMessage> {
        let call = ToolCall { id: "c1".into(), name: "add_cards".into(), arguments: json!({ "cards": [{ "text": "A" }] }) };
        vec![
            msg("system", "Be brief."),
            msg("user", "Make a card"),
            ToolMessage { tool_calls: vec![call], reasoning: Some("think".into()), ..msg("assistant", "") },
            ToolMessage { tool_call_id: Some("c1".into()), name: Some("add_cards".into()), ..msg("tool", "Made c1.") },
        ]
    }

    fn tools() -> Vec<ToolSpec> {
        vec![ToolSpec { name: "add_cards".into(), description: "Make cards".into(), parameters: json!({ "type": "object" }) }]
    }

    #[test]
    fn checks_before_the_network() {
        assert!(validate(&turn(), &tools()).is_ok());
        assert!(validate(&[], &tools()).is_err());
        assert!(validate(&turn(), &[]).is_err());
        let mut bad = turn();
        bad[3].name = None;
        assert!(validate(&bad, &tools()).is_err());
        let odd = vec![ToolSpec { name: "no spaces".into(), ..tools().remove(0) }];
        assert!(validate(&turn(), &odd).is_err());
    }

    #[test]
    fn each_protocol_gets_the_turn_in_its_own_shape() {
        let o = openai_body("m", &turn(), &tools(), 100);
        assert_eq!(o["messages"][2]["tool_calls"][0]["function"]["arguments"], r#"{"cards":[{"text":"A"}]}"#);
        assert_eq!(o["messages"][2]["reasoning_content"], "think");
        assert_eq!(o["messages"][3]["tool_call_id"], "c1");
        assert_eq!(o["tools"][0]["function"]["name"], "add_cards");

        let a = anthropic_body("m", &turn(), &tools(), 100);
        assert_eq!(a["system"], "Be brief.");
        assert_eq!(a["messages"][1]["content"][0]["type"], "tool_use");
        assert_eq!(a["messages"][2]["content"][0]["tool_use_id"], "c1");
        assert_eq!(a["tools"][0]["input_schema"]["type"], "object");

        let g = gemini_body(&turn(), &tools(), 100);
        assert_eq!(g["contents"][1]["parts"][0]["functionCall"]["name"], "add_cards");
        assert_eq!(g["contents"][2]["parts"][0]["functionResponse"]["response"]["result"], "Made c1.");

        let l = ollama_body("llama", &turn(), &tools());
        assert_eq!(l["messages"][2]["tool_calls"][0]["function"]["arguments"]["cards"][0]["text"], "A");
        assert_eq!(l["messages"][3]["tool_name"], "add_cards");
    }

    #[test]
    fn replies_are_read_back_into_one_shape() {
        let (text, calls, usage, reasoning) = read_openai(&json!({
            "choices": [{ "message": { "content": null, "reasoning_content": "hm", "tool_calls": [{ "id": "x", "function": { "name": "move_cards", "arguments": "{\"moves\":[]}" } }] } }],
            "usage": { "prompt_tokens": 10, "completion_tokens": 2 },
        }));
        assert_eq!(text, "");
        assert_eq!(calls, vec![ToolCall { id: "x".into(), name: "move_cards".into(), arguments: json!({ "moves": [] }) }]);
        assert_eq!(usage, Usage { input: 10, output: 2 });
        assert_eq!(reasoning.as_deref(), Some("hm"));

        let (_, calls, usage, _) = read_anthropic(&json!({ "content": [{ "type": "tool_use", "id": "t", "name": "group", "input": { "name": "G" } }], "usage": { "input_tokens": 5, "output_tokens": 1 } }));
        assert_eq!(calls[0].arguments["name"], "G");
        assert_eq!(usage.input, 5);

        let (_, calls, _, _) = read_gemini(&json!({ "candidates": [{ "content": { "parts": [{ "functionCall": { "name": "connect", "args": { "from": "c1" } } }] } }] }));
        assert_eq!(calls[0].name, "connect");

        let (text, calls, usage, _) = read_ollama(&json!({ "message": { "content": "ok", "tool_calls": [{ "function": { "name": "arrange", "arguments": { "cards": ["c1"] } } }] }, "prompt_eval_count": 7, "eval_count": 3 }));
        assert_eq!(text, "ok");
        assert_eq!(calls[0].arguments["cards"][0], "c1");
        assert_eq!(usage, Usage { input: 7, output: 3 });
        // A bad arguments string is read as no arguments, not an error.
        let (_, calls, _, _) = read_openai(&json!({ "choices": [{ "message": { "tool_calls": [{ "function": { "name": "a", "arguments": "{oops" } }] } }] }));
        assert_eq!(calls[0].arguments, json!({}));
    }
}
