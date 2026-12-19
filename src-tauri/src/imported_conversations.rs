//! Lecture des exports de conversations Claude et ChatGPT.

use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;
use zip::ZipArchive;

const MAX_ARCHIVE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_JSON_BYTES: usize = 256 * 1024 * 1024;
const MAX_CLAUDE_FILES: usize = 10_000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedMessage {
    pub role: String,
    pub text: String,
    pub created_at: Option<f64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedConversation {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub created_at: Option<f64>,
    pub messages: Vec<ImportedMessage>,
}

#[tauri::command]
pub fn conversations_import(path: String) -> Result<Vec<ImportedConversation>, String> {
    let source = Path::new(&path);
    if source.is_dir() {
        return import_claude_directory(source);
    }
    let bytes = std::fs::read(source)
        .map_err(|error| format!("Lecture de l’export impossible : {error}"))?;
    if bytes.len() as u64 > MAX_ARCHIVE_BYTES {
        return Err("L’export dépasse la limite de 512 Mo.".into());
    }

    if path.to_ascii_lowercase().ends_with(".jsonl") {
        return parse_claude_session(&bytes, source.file_stem().and_then(|name| name.to_str()));
    }
    let json = if path.to_ascii_lowercase().ends_with(".zip") {
        read_export_json(&bytes)?
    } else {
        bytes
    };
    if json.len() > MAX_JSON_BYTES {
        return Err("Le fichier conversations.json dépasse la limite de 256 Mo.".into());
    }
    let root: Value = serde_json::from_slice(&json)
        .map_err(|error| format!("Le fichier ne contient pas un export JSON valide : {error}"))?;
    parse_export(&root)
}

#[tauri::command]
pub fn conversations_list_claude_sessions(path: String) -> Result<Vec<String>, String> {
    let root = Path::new(&path);
    if !root.is_dir() {
        return Err("Le chemin choisi n’est pas un dossier .claude.".into());
    }
    let mut files = Vec::new();
    collect_jsonl_files(root, &mut files)?;
    files.sort();
    if files.is_empty() {
        return Err("Aucun fichier de session .jsonl trouvé dans ce dossier.".into());
    }
    Ok(files
        .into_iter()
        .map(|file| file.to_string_lossy().into_owned())
        .collect())
}

fn import_claude_directory(root: &Path) -> Result<Vec<ImportedConversation>, String> {
    let mut files = Vec::new();
    collect_jsonl_files(root, &mut files)?;
    if files.is_empty() {
        return Err("Aucun fichier de session .jsonl trouvé dans ce dossier. Choisis .claude ou .claude/projects.".into());
    }
    files.sort();
    let mut conversations = Vec::new();
    for path in files {
        let bytes = std::fs::read(&path)
            .map_err(|error| format!("Lecture du fichier de session impossible : {error}"))?;
        if let Ok(mut parsed) =
            parse_claude_session(&bytes, path.file_stem().and_then(|name| name.to_str()))
        {
            conversations.append(&mut parsed);
        }
    }
    if conversations.is_empty() {
        return Err("Aucune conversation Claude Code lisible trouvée. Les réglages et identifiants .claude ne sont pas importés.".into());
    }
    Ok(conversations)
}

fn collect_jsonl_files(directory: &Path, files: &mut Vec<PathBuf>) -> Result<(), String> {
    if files.len() >= MAX_CLAUDE_FILES {
        return Err("Le dossier .claude contient plus de 10 000 fichiers ; réduis la sélection au dossier projects d’un projet.".into());
    }
    let entries = std::fs::read_dir(directory)
        .map_err(|error| format!("Impossible de parcourir le dossier .claude : {error}"))?;
    for entry in entries {
        let entry =
            entry.map_err(|error| format!("Lecture du dossier .claude impossible : {error}"))?;
        let kind = entry
            .file_type()
            .map_err(|error| format!("Lecture du type de fichier impossible : {error}"))?;
        if kind.is_dir() {
            collect_jsonl_files(&entry.path(), files)?;
        } else if kind.is_file()
            && entry
                .path()
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("jsonl"))
            && !entry.file_name().to_string_lossy().starts_with("agent-")
        {
            files.push(entry.path());
            if files.len() > MAX_CLAUDE_FILES {
                return Err("Le dossier .claude contient plus de 10 000 fichiers ; réduis la sélection au dossier projects d’un projet.".into());
            }
        }
    }
    Ok(())
}

fn parse_claude_session(
    bytes: &[u8],
    fallback_id: Option<&str>,
) -> Result<Vec<ImportedConversation>, String> {
    if bytes.len() > MAX_JSON_BYTES {
        return Err("Un fichier de session .jsonl dépasse la limite de 256 Mo.".into());
    }
    let contents = std::str::from_utf8(bytes)
        .map_err(|error| format!("Le fichier .jsonl n’est pas en UTF-8 : {error}"))?;
    let mut messages = Vec::new();
    let mut id = None;
    let mut title = None;
    let mut created_at = None;
    for line in contents.lines().filter(|line| !line.trim().is_empty()) {
        let Ok(record) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if id.is_none() {
            id = string(record.get("sessionId"));
        }
        if created_at.is_none() {
            created_at = timestamp(record.get("timestamp"));
        }
        match record.get("type").and_then(Value::as_str) {
            Some("summary") => title = string(record.get("summary")).or(title),
            Some("custom-title") => {
                title = string(
                    record
                        .get("customTitle")
                        .or_else(|| record.get("custom_title")),
                )
                .or(title)
            }
            Some("user" | "assistant") => {
                if record.get("isSidechain").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let role = record
                    .get("message")
                    .and_then(|message| message.get("role"))
                    .and_then(Value::as_str)
                    .unwrap_or_else(|| record.get("type").and_then(Value::as_str).unwrap_or(""));
                if role != "user" && role != "assistant" {
                    continue;
                }
                let Some(message) = record.get("message") else {
                    continue;
                };
                let text = claude_message_text(message.get("content"));
                if text.trim().is_empty() {
                    continue;
                }
                if title.is_none() && role == "user" {
                    title = Some(
                        text.lines()
                            .next()
                            .unwrap_or("Conversation Claude Code")
                            .chars()
                            .take(100)
                            .collect(),
                    );
                }
                messages.push(ImportedMessage {
                    role: role.to_owned(),
                    text,
                    created_at: timestamp(record.get("timestamp")),
                });
            }
            _ => {}
        }
    }
    if messages.is_empty() {
        return Ok(Vec::new());
    }
    Ok(vec![ImportedConversation {
        id: id
            .or_else(|| fallback_id.map(str::to_owned))
            .unwrap_or_else(|| "claude-code-session".into()),
        provider: "Claude".into(),
        title: title.unwrap_or_else(|| "Conversation Claude Code".into()),
        created_at,
        messages,
    }])
}

fn claude_message_text(content: Option<&Value>) -> String {
    let Some(content) = content else {
        return String::new();
    };
    if let Some(text) = content.as_str() {
        return text.to_owned();
    }
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter(|block| {
                    block
                        .get("type")
                        .and_then(Value::as_str)
                        .is_none_or(|kind| kind == "text")
                })
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

fn read_export_json(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|error| format!("ZIP illisible : {error}"))?;
    let mut candidate = None;
    for index in 0..archive.len() {
        let file = archive
            .by_index(index)
            .map_err(|error| format!("Entrée ZIP illisible : {error}"))?;
        let entry_name = file
            .name()
            .map_err(|error| format!("Nom d’entrée ZIP illisible : {error}"))?;
        if file.is_dir() || !entry_name.to_ascii_lowercase().ends_with(".json") {
            continue;
        }
        let name = entry_name.to_ascii_lowercase();
        let priority = if name.ends_with("conversations.json") {
            0
        } else if name.contains("conversation") {
            1
        } else {
            2
        };
        if candidate
            .as_ref()
            .is_none_or(|(best, _): &(usize, usize)| priority < *best)
        {
            candidate = Some((priority, index));
            if priority == 0 {
                break;
            }
        }
    }
    let Some((_, index)) = candidate else {
        return Err("Aucun fichier JSON de conversations n’a été trouvé dans le ZIP.".into());
    };
    let mut file = archive
        .by_index(index)
        .map_err(|error| format!("Fichier JSON illisible : {error}"))?;
    if file.size() > MAX_JSON_BYTES as u64 {
        return Err("Le fichier conversations.json dépasse la limite de 256 Mo.".into());
    }
    let mut content = Vec::with_capacity(file.size() as usize);
    file.read_to_end(&mut content)
        .map_err(|error| format!("Extraction du JSON impossible : {error}"))?;
    Ok(content)
}

fn parse_export(root: &Value) -> Result<Vec<ImportedConversation>, String> {
    let is_lutin_archive =
        root.get("schema").and_then(Value::as_str) == Some("lutin.conversation-archive/v1");
    let values: Vec<&Value> = if let Some(values) = root
        .as_array()
        .or_else(|| root.get("conversations").and_then(Value::as_array))
    {
        values.iter().collect()
    } else if root
        .get("chat_messages")
        .and_then(Value::as_array)
        .is_some()
        || root.get("mapping").and_then(Value::as_object).is_some()
    {
        vec![root]
    } else {
        return Err("Format non reconnu : aucun tableau de conversations.".into());
    };
    let mut conversations = Vec::new();
    for (index, value) in values.iter().enumerate() {
        if is_lutin_archive {
            if let Some(conversation) = parse_lutin_archive(value, index) {
                conversations.push(conversation);
            }
        } else if value
            .get("chat_messages")
            .and_then(Value::as_array)
            .is_some()
        {
            if let Some(conversation) = parse_claude(value, index) {
                conversations.push(conversation);
            }
        } else if value.get("mapping").and_then(Value::as_object).is_some() {
            if let Some(conversation) = parse_chatgpt(value, index) {
                conversations.push(conversation);
            }
        }
    }
    if conversations.is_empty() {
        return Err("Format non reconnu. Choisis un export JSON Lutin, Claude ou ChatGPT.".into());
    }
    Ok(conversations)
}

fn parse_lutin_archive(value: &Value, index: usize) -> Option<ImportedConversation> {
    let provider = match value.get("provider")?.as_str()? {
        "Claude" => "Claude",
        "ChatGPT" => "ChatGPT",
        _ => return None,
    };
    let messages = value
        .get("messages")?
        .as_array()?
        .iter()
        .filter_map(|message| {
            let role = match message.get("role")?.as_str()? {
                "user" => "user",
                "assistant" => "assistant",
                _ => return None,
            };
            let text = message.get("text")?.as_str()?.to_owned();
            (!text.trim().is_empty()).then(|| ImportedMessage {
                role: role.to_owned(),
                text,
                created_at: timestamp(message.get("createdAt")),
            })
        })
        .collect();
    Some(ImportedConversation {
        id: string(value.get("id")).unwrap_or_else(|| format!("lutin-{index}")),
        provider: provider.to_owned(),
        title: string(value.get("title")).unwrap_or_else(|| format!("Conversation {provider}")),
        created_at: timestamp(value.get("createdAt")),
        messages,
    })
}

fn parse_claude(value: &Value, index: usize) -> Option<ImportedConversation> {
    let messages = value
        .get("chat_messages")?
        .as_array()?
        .iter()
        .filter_map(|message| {
            let sender = message.get("sender")?.as_str()?;
            let role = match sender {
                "human" | "user" => "user",
                "assistant" => "assistant",
                _ => return None,
            };
            let text = text_of(message.get("text").or_else(|| message.get("content"))?);
            (!text.trim().is_empty()).then(|| ImportedMessage {
                role: role.into(),
                text,
                created_at: timestamp(message.get("created_at")),
            })
        })
        .collect::<Vec<_>>();
    Some(ImportedConversation {
        id: string(value.get("uuid").or_else(|| value.get("id")))
            .unwrap_or_else(|| format!("claude-{index}")),
        provider: "Claude".into(),
        title: string(value.get("name").or_else(|| value.get("title")))
            .unwrap_or_else(|| "Conversation Claude".into()),
        created_at: timestamp(value.get("created_at")),
        messages,
    })
}

fn parse_chatgpt(value: &Value, index: usize) -> Option<ImportedConversation> {
    let mapping = value.get("mapping")?.as_object()?;
    let mut ordered = Vec::new();
    if let Some(current) = value.get("current_node").and_then(Value::as_str) {
        let mut cursor = Some(current);
        let mut visited = std::collections::HashSet::new();
        while let Some(node_id) = cursor {
            if !visited.insert(node_id) {
                break;
            }
            let Some(node) = mapping.get(node_id) else {
                break;
            };
            if let Some(message) = node.get("message").filter(|message| !message.is_null()) {
                ordered.push(message.clone());
            }
            cursor = node.get("parent").and_then(Value::as_str);
        }
        ordered.reverse();
    }
    // Exports plus anciens ou incomplets : l'ordre temporel est le meilleur recours.
    if ordered.is_empty() {
        ordered = mapping
            .values()
            .filter_map(|node| {
                node.get("message")
                    .filter(|message| !message.is_null())
                    .cloned()
            })
            .collect();
        ordered.sort_by(|a, b| {
            timestamp(a.get("create_time"))
                .unwrap_or(0.0)
                .total_cmp(&timestamp(b.get("create_time")).unwrap_or(0.0))
        });
    }
    let messages = ordered
        .into_iter()
        .filter_map(|message| {
            let role = message.get("author")?.get("role")?.as_str()?;
            if role != "user" && role != "assistant" {
                return None;
            }
            let text = text_of(message.get("content")?);
            (!text.trim().is_empty()).then(|| ImportedMessage {
                role: role.into(),
                text,
                created_at: timestamp(message.get("create_time")),
            })
        })
        .collect::<Vec<_>>();
    Some(ImportedConversation {
        id: string(value.get("id")).unwrap_or_else(|| format!("chatgpt-{index}")),
        provider: "ChatGPT".into(),
        title: string(value.get("title")).unwrap_or_else(|| "Conversation ChatGPT".into()),
        created_at: timestamp(value.get("create_time")),
        messages,
    })
}

fn string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn timestamp(value: Option<&Value>) -> Option<f64> {
    value.and_then(|value| {
        value.as_f64().or_else(|| {
            let text = value.as_str()?;
            text.parse().ok().or_else(|| parse_rfc3339(text))
        })
    })
}

fn parse_rfc3339(value: &str) -> Option<f64> {
    let bytes = value.as_bytes();
    if bytes.len() < 20
        || bytes.get(4) != Some(&b'-')
        || bytes.get(7) != Some(&b'-')
        || !matches!(bytes.get(10), Some(b'T' | b't' | b' '))
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return None;
    }
    let number = |start: usize, end: usize| {
        std::str::from_utf8(bytes.get(start..end)?)
            .ok()?
            .parse::<i64>()
            .ok()
    };
    let year = number(0, 4)?;
    let month = number(5, 7)?;
    let day = number(8, 10)?;
    let hour = number(11, 13)?;
    let minute = number(14, 16)?;
    let second = number(17, 19)?;
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }

    let mut position = 19;
    let mut fraction = 0.0;
    if bytes.get(position) == Some(&b'.') {
        position += 1;
        let start = position;
        while bytes.get(position).is_some_and(u8::is_ascii_digit) {
            position += 1;
        }
        if position == start {
            return None;
        }
        let digits = std::str::from_utf8(&bytes[start..position]).ok()?;
        fraction = format!("0.{digits}").parse().ok()?;
    }
    let offset = match bytes.get(position) {
        Some(b'Z' | b'z') if position + 1 == bytes.len() => 0,
        Some(sign @ (b'+' | b'-'))
            if position + 6 == bytes.len() && bytes.get(position + 3) == Some(&b':') =>
        {
            let hours = number(position + 1, position + 3)?;
            let minutes = number(position + 4, position + 6)?;
            if hours > 23 || minutes > 59 {
                return None;
            }
            let amount = hours * 3600 + minutes * 60;
            if *sign == b'+' { amount } else { -amount }
        }
        _ => return None,
    };
    let adjusted_year = year - i64::from(month <= 2);
    let era = if adjusted_year >= 0 {
        adjusted_year
    } else {
        adjusted_year - 399
    } / 400;
    let year_of_era = adjusted_year - era * 400;
    let shifted_month = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146097 + day_of_era - 719468;
    Some((days * 86400 + hour * 3600 + minute * 60 + second - offset) as f64 + fraction)
}

fn text_of(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.to_owned();
    }
    if let Some(parts) = value.as_array() {
        return parts
            .iter()
            .filter_map(|part| {
                if let Some(text) = part.as_str() {
                    return Some(text.to_owned());
                }
                part.get("text").and_then(Value::as_str).map(str::to_owned)
            })
            .collect::<Vec<_>>()
            .join("\n");
    }
    if let Some(parts) = value.get("parts").and_then(Value::as_array) {
        return text_of(&Value::Array(parts.clone()));
    }
    if let Some(text) = value.get("text").and_then(Value::as_str) {
        return text.to_owned();
    }
    if let Some(content) = value.get("content") {
        return text_of(content);
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_and_converts_claude_export() {
        let root = serde_json::json!([{"uuid":"c1","name":"Sujet","chat_messages":[
            {"sender":"human","text":"Salut","created_at":"2025-01-01T00:00:00Z"},
            {"sender":"assistant","text":"Bonjour"}, {"sender":"system","text":"ignore"}
        ]}]);
        let result = parse_export(&root).unwrap();
        assert_eq!(result[0].provider, "Claude");
        assert_eq!(result[0].messages.len(), 2);
        assert_eq!(result[0].messages[0].created_at, Some(1735689600.0));
    }

    #[test]
    fn imports_claude_code_jsonl_transcript_and_skips_sidechains() {
        let session = r#"{"type":"user","sessionId":"session-1","timestamp":"2025-01-01T00:00:00Z","message":{"role":"user","content":[{"type":"text","text":"Question"}]}}
{"type":"assistant","sessionId":"session-1","timestamp":"2025-01-01T00:00:02Z","message":{"role":"assistant","content":[{"type":"text","text":"Réponse"},{"type":"tool_use","name":"Read"}]}}
{"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":[{"type":"text","text":"Sous-agent"}]}}
{"type":"summary","summary":"Sujet de la session"}"#;
        let result = parse_claude_session(session.as_bytes(), Some("fallback-id")).unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, "session-1");
        assert_eq!(result[0].title, "Sujet de la session");
        assert_eq!(result[0].messages.len(), 2);
        assert_eq!(result[0].messages[1].text, "Réponse");
        assert_eq!(result[0].messages[0].created_at, Some(1735689600.0));
    }

    #[test]
    fn lists_every_session_file_without_a_directory_size_ceiling() {
        let root = std::env::temp_dir().join(format!(
            "lutin-claude-import-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let project = root.join("projects").join("project-hash");
        std::fs::create_dir_all(&project).unwrap();
        let first = project.join("session-one.jsonl");
        let second = project.join("session-two.jsonl");
        std::fs::write(&first, "{}\n").unwrap();
        std::fs::write(&second, "{}\n").unwrap();
        std::fs::write(project.join("agent-worker.jsonl"), "{}\n").unwrap();
        std::fs::write(root.join("settings.json"), "{}\n").unwrap();

        let result =
            conversations_list_claude_sessions(root.to_string_lossy().into_owned()).unwrap();

        assert_eq!(result.len(), 2);
        assert!(
            result
                .iter()
                .any(|path| path.ends_with("session-one.jsonl"))
        );
        assert!(
            result
                .iter()
                .any(|path| path.ends_with("session-two.jsonl"))
        );
        assert!(std::fs::remove_dir_all(root).is_ok());
    }

    #[test]
    fn accepts_a_single_conversation_json_and_nested_text_blocks() {
        let root = serde_json::json!({"uuid":"one","chat_messages":[
            {"sender":"assistant","content":[{"type":"text","text":"Partie 1"},{"text":"Partie 2"}]}
        ]});
        let result = parse_export(&root).unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].messages[0].text, "Partie 1\nPartie 2");
    }

    #[test]
    fn chatgpt_follows_the_selected_branch_not_regenerated_answers() {
        let root = serde_json::json!([{"id":"branch","current_node":"answer-new","mapping":{
            "user":{"parent":null,"message":{"author":{"role":"user"},"content":{"parts":["Question"]},"create_time":1}},
            "answer-old":{"parent":"user","message":{"author":{"role":"assistant"},"content":{"parts":["Ancienne réponse"]},"create_time":2}},
            "answer-new":{"parent":"user","message":{"author":{"role":"assistant"},"content":{"parts":["Réponse retenue"]},"create_time":3}}
        }}]);
        let result = parse_export(&root).unwrap();
        assert_eq!(
            result[0]
                .messages
                .iter()
                .map(|message| message.text.as_str())
                .collect::<Vec<_>>(),
            ["Question", "Réponse retenue"]
        );
    }

    #[test]
    fn parses_iso_dates_with_fraction_and_timezone() {
        assert_eq!(
            parse_rfc3339("2025-01-01T01:00:00.250+01:00"),
            Some(1735689600.25)
        );
        assert_eq!(parse_rfc3339("not-a-date"), None);
    }

    #[test]
    fn reads_lutin_archive_json_for_round_trip_import() {
        let root = serde_json::json!({
            "schema":"lutin.conversation-archive/v1",
            "conversations":[{"id":"c1","provider":"Claude","title":"Sujet","createdAt":10.0,
                "messages":[{"role":"user","text":"Salut","createdAt":10.0},
                    {"role":"assistant","text":"Bonjour","createdAt":11.0}]}]
        });
        let result = parse_export(&root).unwrap();
        assert_eq!(result[0].messages.len(), 2);
        assert_eq!(result[0].messages[1].text, "Bonjour");
        assert_eq!(result[0].created_at, Some(10.0));
    }

    #[test]
    fn detects_and_converts_chatgpt_export() {
        let root = serde_json::json!([{"id":"c1","title":"Sujet","mapping":{
            "a":{"message":{"author":{"role":"user"},"content":{"parts":["Salut"]},"create_time":1}},
            "b":{"message":{"author":{"role":"assistant"},"content":{"parts":["Bonjour"]},"create_time":2}}
        }}]);
        let result = parse_export(&root).unwrap();
        assert_eq!(result[0].provider, "ChatGPT");
        assert_eq!(result[0].messages[1].text, "Bonjour");
    }
}
