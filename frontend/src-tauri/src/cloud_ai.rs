//! Cloud AI for the desktop app: the person's own provider, model and key,
//! used when working in a local workspace (no StudyKit account).
//!
//! The provider, model and address are kept in the app's config folder;
//! the key is kept in the system keychain and never sent back to the
//! WebView, only its mask. Requests go from here, not from the WebView.
//! The providers and their request shapes follow the server's
//! `backend/lib/ai-providers.js`, without local Ollama (handled by
//! `local_ai`).

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::ai_tools::{self, ToolMessage, ToolReply, ToolSpec};
use crate::local_ai::{LocalAiChatResponse, LocalAiMessage};
use crate::workspace::WorkspaceError;

const SETTINGS_FILE: &str = "cloud-ai.json";
const KEYCHAIN_SERVICE: &str = "com.studykit.desktop";
const KEYCHAIN_ACCOUNT: &str = "cloud-ai-key";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    OpenAi,
    Anthropic,
    Gemini,
}

pub struct Preset {
    pub id: &'static str,
    pub label: &'static str,
    pub base_url: &'static str,
    pub protocol: Protocol,
    pub custom: bool,
}

const fn preset(id: &'static str, label: &'static str, base_url: &'static str, protocol: Protocol) -> Preset {
    Preset { id, label, base_url, protocol, custom: false }
}

pub const PRESETS: &[Preset] = &[
    preset("openai", "OpenAI", "https://api.openai.com/v1", Protocol::OpenAi),
    preset("anthropic", "Anthropic", "https://api.anthropic.com/v1", Protocol::Anthropic),
    preset("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta", Protocol::Gemini),
    preset("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", Protocol::OpenAi),
    preset("groq", "Groq", "https://api.groq.com/openai/v1", Protocol::OpenAi),
    preset("deepseek", "DeepSeek", "https://api.deepseek.com", Protocol::OpenAi),
    preset("minimax", "MiniMax", "https://api.minimaxi.com/v1", Protocol::OpenAi),
    preset("moonshot", "Kimi / Moonshot", "https://api.moonshot.cn/v1", Protocol::OpenAi),
    preset("zhipu", "智谱 GLM", "https://open.bigmodel.cn/api/paas/v4", Protocol::OpenAi),
    preset("dashscope", "阿里云百炼", "https://dashscope.aliyuncs.com/compatible-mode/v1", Protocol::OpenAi),
    preset("volcengine", "火山方舟 / 豆包", "https://ark.cn-beijing.volces.com/api/v3", Protocol::OpenAi),
    preset("baidu", "百度千帆 / 文心", "https://qianfan.baidubce.com/v2", Protocol::OpenAi),
    preset("tencent", "腾讯混元", "https://api.hunyuan.cloud.tencent.com/v1", Protocol::OpenAi),
    preset("siliconflow", "硅基流动", "https://api.siliconflow.cn/v1", Protocol::OpenAi),
    Preset { id: "custom", label: "OpenAI-compatible", base_url: "", protocol: Protocol::OpenAi, custom: true },
];

fn find_preset(id: &str) -> Result<&'static Preset, WorkspaceError> {
    PRESETS
        .iter()
        .find(|p| p.id == id)
        .ok_or_else(|| WorkspaceError::validation_failed(format!("unknown AI provider: {id}")))
}

#[derive(Debug, Clone, Serialize)]
pub struct ProviderInfo {
    pub id: String,
    pub label: String,
    pub custom: bool,
}

/// What is kept in the config folder (no key).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoredSettings {
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub credential_mask: Option<String>,
}

/// What the WebView sees.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CloudAiProfile {
    pub provider: String,
    pub model: String,
    pub base_url: String,
    pub credential_mask: Option<String>,
}

impl From<StoredSettings> for CloudAiProfile {
    fn from(s: StoredSettings) -> Self {
        CloudAiProfile { provider: s.provider, model: s.model, base_url: s.base_url, credential_mask: s.credential_mask }
    }
}

pub fn mask(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let head: String = chars[..3].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

// ---------------------------------------------------------------------------
// Where things are kept
// ---------------------------------------------------------------------------

pub trait KeyStore {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, key: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

pub struct Keychain;

impl Keychain {
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).map_err(|e| format!("keychain: {e}"))
    }
}

impl KeyStore for Keychain {
    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(key) => Ok(Some(key)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("keychain: {e}")),
        }
    }
    fn set(&self, key: &str) -> Result<(), String> {
        Self::entry()?.set_password(key).map_err(|e| format!("keychain: {e}"))
    }
    fn delete(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("keychain: {e}")),
        }
    }
}

/// The key as read once in this run. A build without a stable signature
/// makes macOS ask for the login password on every keychain read (unless
/// "Always Allow" was chosen for this very build), so the app reads it at
/// most once per launch and keeps it in memory, where each request has it
/// anyway. Saving or removing the key updates what is kept; a failed read
/// is not kept, so the next request tries again.
pub struct CachedKeys<'a, S: KeyStore> {
    inner: &'a S,
    cache: &'a Mutex<Option<Option<String>>>,
}

impl<'a, S: KeyStore> CachedKeys<'a, S> {
    pub fn new(inner: &'a S, cache: &'a Mutex<Option<Option<String>>>) -> Self {
        Self { inner, cache }
    }
    fn kept(&self) -> std::sync::MutexGuard<'_, Option<Option<String>>> {
        self.cache.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl<S: KeyStore> KeyStore for CachedKeys<'_, S> {
    fn get(&self) -> Result<Option<String>, String> {
        let mut kept = self.kept();
        if let Some(key) = kept.as_ref() {
            return Ok(key.clone());
        }
        let key = self.inner.get()?;
        *kept = Some(key.clone());
        Ok(key)
    }
    fn set(&self, key: &str) -> Result<(), String> {
        let mut kept = self.kept();
        self.inner.set(key)?;
        *kept = Some(Some(key.to_string()));
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        let mut kept = self.kept();
        self.inner.delete()?;
        *kept = Some(None);
        Ok(())
    }
}

static KEY_THIS_RUN: Mutex<Option<Option<String>>> = Mutex::new(None);

/// The system keychain, read at most once per launch.
fn keychain() -> CachedKeys<'static, Keychain> {
    CachedKeys::new(&Keychain, &KEY_THIS_RUN)
}

fn read_settings(dir: &Path) -> Option<StoredSettings> {
    let raw = std::fs::read_to_string(dir.join(SETTINGS_FILE)).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_settings(dir: &Path, settings: &StoredSettings) -> Result<(), WorkspaceError> {
    std::fs::create_dir_all(dir).map_err(|e| WorkspaceError::creation_failed(format!("config folder: {e}")))?;
    let raw = serde_json::to_string_pretty(settings).map_err(|e| WorkspaceError::creation_failed(e.to_string()))?;
    std::fs::write(dir.join(SETTINGS_FILE), raw).map_err(|e| WorkspaceError::creation_failed(format!("save AI settings: {e}")))
}

fn clean_base_url(value: &str) -> Result<String, WorkspaceError> {
    let value = value.trim().trim_end_matches('/');
    let rest = value
        .strip_prefix("https://")
        .or_else(|| value.strip_prefix("http://"))
        .ok_or_else(|| WorkspaceError::validation_failed("the address must start with https:// or http://"))?;
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || host.contains('@') || value.chars().any(char::is_whitespace) {
        return Err(WorkspaceError::validation_failed("the address is not valid"));
    }
    Ok(value.to_string())
}

/// Save the settings. An empty key keeps the one kept, for the same provider only.
pub fn save(
    dir: &Path,
    keys: &dyn KeyStore,
    provider: &str,
    model: &str,
    base_url: Option<&str>,
    api_key: Option<&str>,
) -> Result<CloudAiProfile, WorkspaceError> {
    let preset = find_preset(provider)?;
    let base_url = if preset.custom {
        clean_base_url(base_url.unwrap_or(""))?
    } else {
        String::new()
    };
    let previous = read_settings(dir);
    let new_key = api_key.map(str::trim).filter(|k| !k.is_empty());
    let credential_mask = match new_key {
        Some(key) => {
            keys.set(key).map_err(WorkspaceError::creation_failed)?;
            Some(mask(key))
        }
        None => {
            let kept = previous
                .as_ref()
                .filter(|p| p.provider == provider)
                .and_then(|p| p.credential_mask.clone());
            let has_key = keys.get().map_err(WorkspaceError::db_unusable)?.is_some();
            match kept {
                Some(mask) if has_key => Some(mask),
                _ => return Err(WorkspaceError::validation_failed("an API key is needed for this provider")),
            }
        }
    };
    let settings = StoredSettings {
        provider: provider.to_string(),
        model: model.trim().to_string(),
        base_url,
        credential_mask,
    };
    write_settings(dir, &settings)?;
    Ok(settings.into())
}

pub fn remove(dir: &Path, keys: &dyn KeyStore) -> Result<(), WorkspaceError> {
    keys.delete().map_err(WorkspaceError::db_unusable)?;
    match std::fs::remove_file(dir.join(SETTINGS_FILE)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(WorkspaceError::db_unusable(format!("remove AI settings: {e}"))),
    }
}

// ---------------------------------------------------------------------------
// Requests, built and read without the network so they can be tested
// ---------------------------------------------------------------------------

pub struct Call {
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub body: Option<serde_json::Value>,
}

/// One request target: the provider, its address, the key and the model.
pub struct Target {
    pub protocol: Protocol,
    pub base_url: String,
    pub key: String,
    pub model: String,
}

fn enc(value: &str) -> String {
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn auth_headers(target: &Target) -> Vec<(&'static str, String)> {
    match target.protocol {
        Protocol::Anthropic => vec![("x-api-key", target.key.clone()), ("anthropic-version", "2023-06-01".into())],
        Protocol::Gemini => vec![],
        Protocol::OpenAi => vec![("Authorization", format!("Bearer {}", target.key))],
    }
}

pub fn models_call(target: &Target) -> Call {
    let url = match target.protocol {
        Protocol::Gemini => format!("{}/models?key={}", target.base_url, enc(&target.key)),
        _ => format!("{}/models", target.base_url),
    };
    Call { url, headers: auth_headers(target), body: None }
}

pub fn read_models(protocol: Protocol, data: &serde_json::Value) -> Vec<String> {
    let list = match protocol {
        Protocol::Gemini => data.get("models"),
        _ => data.get("data").or_else(|| data.get("models")),
    };
    list.and_then(serde_json::Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("id").or_else(|| item.get("name")).and_then(serde_json::Value::as_str))
                .map(|name| name.trim_start_matches("models/").to_string())
                .filter(|name| !name.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

pub fn chat_call(target: &Target, messages: &[LocalAiMessage], max_tokens: u32) -> Call {
    let system: Vec<&str> = messages.iter().filter(|m| m.role == "system").map(|m| m.content.as_str()).collect();
    let others = messages.iter().filter(|m| m.role != "system");
    match target.protocol {
        Protocol::OpenAi => Call {
            url: format!("{}/chat/completions", target.base_url),
            headers: auth_headers(target),
            body: Some(serde_json::json!({
                "model": target.model,
                "messages": messages.iter().map(|m| serde_json::json!({ "role": m.role, "content": m.content })).collect::<Vec<_>>(),
                "temperature": 0.3,
                "max_tokens": max_tokens,
                "stream": false,
            })),
        },
        Protocol::Anthropic => {
            let mut body = serde_json::json!({
                "model": target.model,
                "messages": others.map(|m| serde_json::json!({ "role": m.role, "content": m.content })).collect::<Vec<_>>(),
                "temperature": 0.3,
                "max_tokens": max_tokens,
            });
            if !system.is_empty() {
                body["system"] = serde_json::Value::String(system.join("\n\n"));
            }
            Call { url: format!("{}/messages", target.base_url), headers: auth_headers(target), body: Some(body) }
        }
        Protocol::Gemini => {
            let mut body = serde_json::json!({
                "contents": others.map(|m| serde_json::json!({
                    "role": if m.role == "assistant" { "model" } else { "user" },
                    "parts": [{ "text": m.content }],
                })).collect::<Vec<_>>(),
                "generationConfig": { "temperature": 0.3, "maxOutputTokens": max_tokens },
            });
            if !system.is_empty() {
                body["system_instruction"] = serde_json::json!({ "parts": [{ "text": system.join("\n\n") }] });
            }
            Call {
                url: format!("{}/models/{}:generateContent?key={}", target.base_url, enc(&target.model), enc(&target.key)),
                headers: auth_headers(target),
                body: Some(body),
            }
        }
    }
}

/// v0.6: a turn with tools (AI agent plan §7), in each protocol's shape.
pub fn tool_call(target: &Target, messages: &[ToolMessage], tools: &[ToolSpec], max_tokens: u32) -> Call {
    match target.protocol {
        Protocol::OpenAi => Call {
            url: format!("{}/chat/completions", target.base_url),
            headers: auth_headers(target),
            body: Some(ai_tools::openai_body(&target.model, messages, tools, max_tokens)),
        },
        Protocol::Anthropic => Call {
            url: format!("{}/messages", target.base_url),
            headers: auth_headers(target),
            body: Some(ai_tools::anthropic_body(&target.model, messages, tools, max_tokens)),
        },
        Protocol::Gemini => Call {
            url: format!("{}/models/{}:generateContent?key={}", target.base_url, enc(&target.model), enc(&target.key)),
            headers: auth_headers(target),
            body: Some(ai_tools::gemini_body(messages, tools, max_tokens)),
        },
    }
}

pub fn read_reply(protocol: Protocol, data: &serde_json::Value) -> Option<String> {
    match protocol {
        Protocol::OpenAi => data
            .pointer("/choices/0/message/content")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string),
        Protocol::Anthropic => data.get("content").and_then(serde_json::Value::as_array).map(|items| {
            items
                .iter()
                .filter(|item| item.get("type").and_then(serde_json::Value::as_str) == Some("text"))
                .filter_map(|item| item.get("text").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        }),
        Protocol::Gemini => data.pointer("/candidates/0/content/parts").and_then(serde_json::Value::as_array).map(|parts| {
            parts
                .iter()
                .filter_map(|part| part.get("text").and_then(serde_json::Value::as_str))
                .collect::<String>()
        }),
    }
}

/// The provider's own words on an error, kept short.
pub fn error_message(status: u16, text: &str) -> String {
    let parsed: Option<serde_json::Value> = serde_json::from_str(text).ok();
    let said = parsed
        .as_ref()
        .and_then(|v| v.pointer("/error/message").or_else(|| v.get("message")).or_else(|| v.get("error")))
        .and_then(serde_json::Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| text.trim().to_string());
    let said: String = if said.is_empty() { format!("HTTP {status}") } else { said.chars().take(500).collect() };
    format!("AI provider error ({status}): {said}")
}

fn validate_messages(messages: &[LocalAiMessage]) -> Result<(), WorkspaceError> {
    if messages.is_empty() || messages.len() > 64 {
        return Err(WorkspaceError::validation_failed("AI chat needs 1 to 64 messages"));
    }
    let total: usize = messages.iter().map(|m| m.content.len()).sum();
    if total > 400_000 {
        return Err(WorkspaceError::validation_failed("AI chat request is too large"));
    }
    if messages.iter().any(|m| !matches!(m.role.as_str(), "system" | "user" | "assistant")) {
        return Err(WorkspaceError::validation_failed("AI chat roles must be system, user or assistant"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

async fn send(call: Call, timeout: Duration) -> Result<serde_json::Value, WorkspaceError> {
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| WorkspaceError::db_unusable(format!("HTTP client: {e}")))?;
    let mut request = match &call.body {
        Some(body) => client.post(&call.url).json(body),
        None => client.get(&call.url),
    };
    for (name, value) in &call.headers {
        request = request.header(*name, value);
    }
    let response = request
        .send()
        .await
        .map_err(|e| WorkspaceError::db_unusable(format!("could not reach the AI provider: {}", e.without_url())))?;
    let status = response.status().as_u16();
    let text = response
        .text()
        .await
        .map_err(|e| WorkspaceError::db_unusable(format!("could not read the AI reply: {}", e.without_url())))?;
    if !(200..300).contains(&status) {
        return Err(WorkspaceError::db_unusable(error_message(status, &text)));
    }
    serde_json::from_str(&text).map_err(|_| WorkspaceError::db_unusable("the AI provider returned invalid JSON"))
}

fn config_dir(app: &tauri::AppHandle) -> Result<PathBuf, WorkspaceError> {
    app.path()
        .app_config_dir()
        .map_err(|e| WorkspaceError::creation_failed(format!("config folder: {e}")))
}

fn target(app: &tauri::AppHandle) -> Result<(StoredSettings, Target), WorkspaceError> {
    let settings = read_settings(&config_dir(app)?)
        .ok_or_else(|| WorkspaceError::validation_failed("cloud AI is not set up"))?;
    let preset = find_preset(&settings.provider)?;
    let key = keychain()
        .get()
        .map_err(WorkspaceError::db_unusable)?
        .ok_or_else(|| WorkspaceError::validation_failed("the API key is missing; save it again"))?;
    let base_url = if preset.custom { settings.base_url.clone() } else { preset.base_url.to_string() };
    let model = settings.model.clone();
    Ok((settings, Target { protocol: preset.protocol, base_url, key, model }))
}

async fn reply(target: &Target, messages: &[LocalAiMessage], max_tokens: u32) -> Result<String, WorkspaceError> {
    if target.model.is_empty() {
        return Err(WorkspaceError::validation_failed("choose a model first"));
    }
    let data = send(chat_call(target, messages, max_tokens), Duration::from_secs(120)).await?;
    read_reply(target.protocol, &data).ok_or_else(|| WorkspaceError::db_unusable("the AI reply has no text"))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn cloud_ai_providers_v1() -> Vec<ProviderInfo> {
    PRESETS
        .iter()
        .map(|p| ProviderInfo { id: p.id.to_string(), label: p.label.to_string(), custom: p.custom })
        .collect()
}

#[tauri::command]
pub fn cloud_ai_get_v1(app: tauri::AppHandle) -> Result<Option<CloudAiProfile>, WorkspaceError> {
    Ok(read_settings(&config_dir(&app)?).map(CloudAiProfile::from))
}

#[tauri::command]
pub fn cloud_ai_save_v1(
    app: tauri::AppHandle,
    provider: String,
    model: String,
    base_url: Option<String>,
    api_key: Option<String>,
) -> Result<CloudAiProfile, WorkspaceError> {
    save(&config_dir(&app)?, &keychain(), &provider, &model, base_url.as_deref(), api_key.as_deref())
}

#[tauri::command]
pub fn cloud_ai_remove_v1(app: tauri::AppHandle) -> Result<(), WorkspaceError> {
    remove(&config_dir(&app)?, &keychain())
}

#[tauri::command]
pub async fn cloud_ai_models_v1(app: tauri::AppHandle) -> Result<Vec<String>, WorkspaceError> {
    let (_, target) = target(&app)?;
    let data = send(models_call(&target), Duration::from_secs(30)).await?;
    Ok(read_models(target.protocol, &data))
}

/// A short real reply: shows the key, the address and the model all work.
#[tauri::command]
pub async fn cloud_ai_test_v1(app: tauri::AppHandle) -> Result<(), WorkspaceError> {
    let (_, target) = target(&app)?;
    let ping = [LocalAiMessage { role: "user".into(), content: "Reply with OK.".into() }];
    reply(&target, &ping, 16).await.map(|_| ())
}

#[tauri::command]
pub async fn cloud_ai_chat_v1(
    app: tauri::AppHandle,
    messages: Vec<LocalAiMessage>,
) -> Result<LocalAiChatResponse, WorkspaceError> {
    validate_messages(&messages)?;
    let (settings, target) = target(&app)?;
    let content = reply(&target, &messages, 4096).await?;
    Ok(LocalAiChatResponse { content, model: settings.model, provider: "cloud".to_string() })
}

/// v0.6: one turn with tools; the board's tools run in the WebView.
#[tauri::command]
pub async fn cloud_ai_tools_v1(
    app: tauri::AppHandle,
    messages: Vec<ToolMessage>,
    tools: Vec<ToolSpec>,
) -> Result<ToolReply, WorkspaceError> {
    ai_tools::validate(&messages, &tools)?;
    let (settings, target) = target(&app)?;
    if target.model.is_empty() {
        return Err(WorkspaceError::validation_failed("choose a model first"));
    }
    let data = send(tool_call(&target, &messages, &tools, 4096), Duration::from_secs(120)).await?;
    let (content, tool_calls, usage, reasoning) = match target.protocol {
        Protocol::OpenAi => ai_tools::read_openai(&data),
        Protocol::Anthropic => ai_tools::read_anthropic(&data),
        Protocol::Gemini => ai_tools::read_gemini(&data),
    };
    Ok(ToolReply { content, tool_calls, usage, reasoning, model: settings.model, provider: "cloud".to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct MemoryKeys(RefCell<Option<String>>);
    impl KeyStore for MemoryKeys {
        fn get(&self) -> Result<Option<String>, String> {
            Ok(self.0.borrow().clone())
        }
        fn set(&self, key: &str) -> Result<(), String> {
            *self.0.borrow_mut() = Some(key.to_string());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            *self.0.borrow_mut() = None;
            Ok(())
        }
    }

    /// Counts reads, so a test can see how often the keychain would ask.
    #[derive(Default)]
    struct CountingKeys {
        key: RefCell<Option<String>>,
        reads: std::cell::Cell<u32>,
        fail_next: std::cell::Cell<bool>,
    }
    impl KeyStore for CountingKeys {
        fn get(&self) -> Result<Option<String>, String> {
            self.reads.set(self.reads.get() + 1);
            if self.fail_next.replace(false) {
                return Err("keychain: user cancelled".into());
            }
            Ok(self.key.borrow().clone())
        }
        fn set(&self, key: &str) -> Result<(), String> {
            *self.key.borrow_mut() = Some(key.to_string());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            *self.key.borrow_mut() = None;
            Ok(())
        }
    }

    #[test]
    fn the_key_is_read_from_the_keychain_once_per_run_and_kept_current() {
        let store = CountingKeys::default();
        *store.key.borrow_mut() = Some("sk-1".into());
        let cache = Mutex::new(None);
        let keys = CachedKeys::new(&store, &cache);
        // Cancelled at the password prompt: not kept, asked again next time.
        store.fail_next.set(true);
        assert!(keys.get().is_err());
        assert_eq!(keys.get().unwrap().as_deref(), Some("sk-1"));
        assert_eq!(keys.get().unwrap().as_deref(), Some("sk-1"));
        assert_eq!(store.reads.get(), 2);
        // Saving or removing updates what is kept, without another read.
        keys.set("sk-2").unwrap();
        assert_eq!(keys.get().unwrap().as_deref(), Some("sk-2"));
        keys.delete().unwrap();
        assert_eq!(keys.get().unwrap(), None);
        assert_eq!(store.reads.get(), 2);
        assert_eq!(*store.key.borrow(), None);
    }

    fn msg(role: &str, content: &str) -> LocalAiMessage {
        LocalAiMessage { role: role.into(), content: content.into() }
    }

    fn target(protocol: Protocol) -> Target {
        Target { protocol, base_url: "https://api.example.com/v1".into(), key: "sk-secret+1".into(), model: "m-1".into() }
    }

    #[test]
    fn the_key_goes_to_the_keychain_and_only_its_mask_to_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let keys = MemoryKeys::default();
        let profile = save(dir.path(), &keys, "deepseek", " deepseek-flash ", None, Some(" sk-abcdef123456 ")).unwrap();
        assert_eq!(profile.model, "deepseek-flash");
        assert_eq!(profile.credential_mask.as_deref(), Some("sk-••••3456"));
        assert_eq!(keys.get().unwrap().as_deref(), Some("sk-abcdef123456"));
        let file = std::fs::read_to_string(dir.path().join(SETTINGS_FILE)).unwrap();
        assert!(!file.contains("abcdef"));
    }

    #[test]
    fn an_empty_key_keeps_the_kept_one_for_the_same_provider_only() {
        let dir = tempfile::tempdir().unwrap();
        let keys = MemoryKeys::default();
        assert!(save(dir.path(), &keys, "deepseek", "", None, None).is_err());
        save(dir.path(), &keys, "deepseek", "", None, Some("sk-abcdef123456")).unwrap();
        let again = save(dir.path(), &keys, "deepseek", "deepseek-flash", None, Some("")).unwrap();
        assert_eq!(again.model, "deepseek-flash");
        assert!(save(dir.path(), &keys, "openai", "gpt", None, None).is_err());
        remove(dir.path(), &keys).unwrap();
        assert!(keys.get().unwrap().is_none());
        assert!(read_settings(dir.path()).is_none());
    }

    #[test]
    fn a_custom_provider_needs_a_web_address() {
        let dir = tempfile::tempdir().unwrap();
        let keys = MemoryKeys::default();
        assert!(save(dir.path(), &keys, "custom", "m", None, Some("k")).is_err());
        assert!(save(dir.path(), &keys, "custom", "m", Some("ftp://x"), Some("k")).is_err());
        assert!(save(dir.path(), &keys, "custom", "m", Some("https://u:p@x.com"), Some("k")).is_err());
        let p = save(dir.path(), &keys, "custom", "m", Some(" https://x.com/v1/ "), Some("k")).unwrap();
        assert_eq!(p.base_url, "https://x.com/v1");
        assert!(save(dir.path(), &keys, "nope", "m", None, Some("k")).is_err());
    }

    #[test]
    fn requests_follow_each_protocol() {
        let messages = [msg("system", "Be brief."), msg("user", "Hi"), msg("assistant", "Hello"), msg("user", "Again")];

        let openai = chat_call(&target(Protocol::OpenAi), &messages, 16);
        assert_eq!(openai.url, "https://api.example.com/v1/chat/completions");
        assert_eq!(openai.headers, vec![("Authorization", "Bearer sk-secret+1".to_string())]);
        let body = openai.body.unwrap();
        assert_eq!(body["messages"].as_array().unwrap().len(), 4);
        assert_eq!(body["max_tokens"], 16);

        let anthropic = chat_call(&target(Protocol::Anthropic), &messages, 16);
        assert_eq!(anthropic.url, "https://api.example.com/v1/messages");
        assert!(anthropic.headers.contains(&("x-api-key", "sk-secret+1".to_string())));
        let body = anthropic.body.unwrap();
        assert_eq!(body["system"], "Be brief.");
        assert_eq!(body["messages"].as_array().unwrap().len(), 3);

        let gemini = chat_call(&target(Protocol::Gemini), &messages, 16);
        assert_eq!(gemini.url, "https://api.example.com/v1/models/m-1:generateContent?key=sk-secret%2B1");
        let body = gemini.body.unwrap();
        assert_eq!(body["contents"][1]["role"], "model");
        assert_eq!(body["system_instruction"]["parts"][0]["text"], "Be brief.");

        assert_eq!(models_call(&target(Protocol::OpenAi)).url, "https://api.example.com/v1/models");
        assert_eq!(models_call(&target(Protocol::Gemini)).url, "https://api.example.com/v1/models?key=sk-secret%2B1");
    }

    #[test]
    fn replies_models_and_errors_are_read() {
        let openai = serde_json::json!({ "choices": [{ "message": { "content": "OK" } }] });
        assert_eq!(read_reply(Protocol::OpenAi, &openai).as_deref(), Some("OK"));
        let anthropic = serde_json::json!({ "content": [{ "type": "text", "text": "O" }, { "type": "thinking" }, { "type": "text", "text": "K" }] });
        assert_eq!(read_reply(Protocol::Anthropic, &anthropic).as_deref(), Some("O\nK"));
        let gemini = serde_json::json!({ "candidates": [{ "content": { "parts": [{ "text": "O" }, { "text": "K" }] } }] });
        assert_eq!(read_reply(Protocol::Gemini, &gemini).as_deref(), Some("OK"));
        assert_eq!(read_reply(Protocol::OpenAi, &serde_json::json!({})), None);

        let list = serde_json::json!({ "data": [{ "id": "a" }, { "id": "b" }] });
        assert_eq!(read_models(Protocol::OpenAi, &list), vec!["a", "b"]);
        let glist = serde_json::json!({ "models": [{ "name": "models/gemini-x" }] });
        assert_eq!(read_models(Protocol::Gemini, &glist), vec!["gemini-x"]);

        assert_eq!(error_message(401, r#"{"error":{"message":"bad key"}}"#), "AI provider error (401): bad key");
        assert_eq!(error_message(500, ""), "AI provider error (500): HTTP 500");
    }

    #[test]
    fn chat_rejects_unsafe_input_before_the_network() {
        assert!(validate_messages(&[]).is_err());
        assert!(validate_messages(&[msg("tool", "x")]).is_err());
        assert!(validate_messages(&[msg("user", "x")]).is_ok());
    }

    #[test]
    fn the_mask_shows_only_the_ends() {
        assert_eq!(mask("short"), "••••••••");
        assert_eq!(mask("sk-1234567890"), "sk-••••7890");
    }
}
