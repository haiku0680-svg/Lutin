//! Création multimédia OpenRouter via la clé déjà enregistrée dans OpenCode.
//! La clé n'est jamais renvoyée à la webview ni écrite dans les journaux.

use std::io::Read;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;

use crate::server::{ServerConnection, ServerManager};

const API: &str = "https://openrouter.ai/api/v1";
const MAX_AUDIO_BYTES: u64 = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_JSON_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaModel {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub price: Option<String>,
    pub voices: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaImage {
    pub data_url: String,
    pub cost: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAudio {
    pub data_url: String,
    pub mime: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoJob {
    pub id: String,
    pub status: String,
    pub error: Option<String>,
    pub video_url: Option<String>,
    pub cost: Option<f64>,
}

fn b64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let a = chunk[0];
        let b = *chunk.get(1).unwrap_or(&0);
        let c = *chunk.get(2).unwrap_or(&0);
        out.push(TABLE[(a >> 2) as usize] as char);
        out.push(TABLE[(((a & 3) << 4) | (b >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(((b & 15) << 2) | (c >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(c & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn basic_auth(password: &str) -> String {
    format!("Basic {}", b64(format!("opencode:{password}").as_bytes()))
}

fn agent() -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(90)))
        .timeout_per_read(Some(Duration::from_secs(90)))
        .user_agent(concat!("Lutin/", env!("CARGO_PKG_VERSION")))
        .build();
    ureq::Agent::new_with_config(config)
}

fn openrouter_error(error: ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(402) => "OpenRouter (HTTP 402) : la génération a été refusée, probablement faute de crédits ou de solde suffisant. Vérifie le coût du modèle et ton solde OpenRouter avant de réessayer.".to_owned(),
        ureq::Error::StatusCode(401) => "OpenRouter (HTTP 401) : la clé enregistrée dans OpenCode est invalide ou expirée. Reconnecte OpenRouter dans les réglages des fournisseurs.".to_owned(),
        ureq::Error::StatusCode(403) => "OpenRouter (HTTP 403) : cette clé ou ce compte n’a pas accès à ce modèle.".to_owned(),
        ureq::Error::StatusCode(429) => "OpenRouter (HTTP 429) : limite de requêtes atteinte. Attends un peu avant de réessayer.".to_owned(),
        ureq::Error::StatusCode(status) => format!("OpenRouter (HTTP {status}) : la requête a échoué."),
        other => format!("OpenRouter : {other}"),
    }
}

fn openrouter_key(connection: &ServerConnection) -> Result<String, String> {
    let response = agent()
        .get(format!("{}/api/credential", connection.url))
        .header("Authorization", &basic_auth(connection.password.expose()))
        .call()
        .map_err(|error| {
            format!("Impossible de lire la connexion OpenRouter d’OpenCode : {error}")
        })?;
    let data = read_json(response.into_body(), "identifiants OpenCode")?;
    data.get("data").and_then(Value::as_array).and_then(|entries| entries.iter().find(|entry| {
        entry.get("active").and_then(Value::as_bool) == Some(true)
            && entry.get("integrationID").and_then(Value::as_str).is_some_and(|id| id.eq_ignore_ascii_case("openrouter"))
    })).and_then(|entry| entry.get("value")).and_then(|value| value.get("key"))
        .and_then(Value::as_str).filter(|key| !key.trim().is_empty())
        .map(str::to_owned).ok_or_else(|| "Aucune clé OpenRouter active n’est enregistrée dans OpenCode. Connecte OpenRouter dans les réglages des fournisseurs.".to_owned())
}

fn api_json(key: &str, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    let agent = agent();
    let response = match (method, body) {
        ("GET", _) => agent
            .get(format!("{API}{path}"))
            .header("Authorization", &format!("Bearer {key}"))
            .call(),
        (_, Some(body)) => agent
            .post(format!("{API}{path}"))
            .header("Authorization", &format!("Bearer {key}"))
            .header("Content-Type", "application/json")
            .send(
                serde_json::to_vec(&body)
                    .map_err(|error| format!("Préparation de la requête impossible : {error}"))?,
            ),
        _ => return Err("Opération multimédia invalide.".to_owned()),
    }
    .map_err(openrouter_error)?;
    read_json(response.into_body(), "OpenRouter")
}

fn read_json(body: ureq::Body, source: &str) -> Result<Value, String> {
    let mut bytes = Vec::new();
    body.into_with_config()
        .limit(MAX_JSON_BYTES)
        .reader()
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Lecture de la réponse {source} impossible : {error}"))?;
    serde_json::from_slice(&bytes).map_err(|error| format!("Réponse {source} invalide : {error}"))
}

fn model_catalog(key: &str, kind: &str) -> Result<Vec<MediaModel>, String> {
    let path = match kind {
        "image" => "/images/models".to_owned(),
        "video" => "/videos/models".to_owned(),
        "voice" => "/models?output_modalities=audio".to_owned(),
        _ => return Err("Type de média inconnu.".to_owned()),
    };
    let response = api_json(key, "GET", &path, None)?;
    let items = response
        .get("data")
        .and_then(Value::as_array)
        .ok_or("Catalogue OpenRouter vide ou invalide.")?;
    Ok(items
        .iter()
        .filter_map(|item| {
            let id = item.get("id")?.as_str()?.to_owned();
            let voices = item
                .get("supported_voices")
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            Some(MediaModel {
                name: item
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or(&id)
                    .to_owned(),
                id,
                description: item
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                price: item.get("pricing").map(|pricing| pricing.to_string()),
                voices,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn media_models(
    kind: String,
    manager: State<'_, ServerManager>,
) -> Result<Vec<MediaModel>, String> {
    let connection = manager
        .active_connection()
        .ok_or_else(|| "Le serveur OpenCode local n’est pas connecté.".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        model_catalog(&openrouter_key(&connection)?, &kind)
    })
    .await
    .map_err(|error| format!("Chargement du catalogue interrompu : {error}"))?
}

#[tauri::command]
pub async fn media_generate_image(
    model: String,
    prompt: String,
    manager: State<'_, ServerManager>,
) -> Result<MediaImage, String> {
    if prompt.trim().is_empty() || prompt.len() > 8_000 {
        return Err("Le prompt doit contenir de 1 à 8 000 caractères.".into());
    }
    let connection = manager
        .active_connection()
        .ok_or_else(|| "Le serveur OpenCode local n’est pas connecté.".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = openrouter_key(&connection)?;
        let response = api_json(
            &key,
            "POST",
            "/images",
            Some(json!({"model": model, "prompt": prompt, "response_format": "b64_json"})),
        )?;
        let item = response
            .get("data")
            .and_then(Value::as_array)
            .and_then(|data| data.first())
            .ok_or("OpenRouter n’a retourné aucune image.")?;
        let encoded = item
            .get("b64_json")
            .and_then(Value::as_str)
            .ok_or("Image sans contenu intégré. Réessaie avec un autre modèle.")?;
        if encoded.len() as u64 > MAX_IMAGE_BYTES * 4 / 3 {
            return Err("Image générée trop volumineuse (limite 32 Mio).".into());
        }
        let mime = item
            .get("media_type")
            .and_then(Value::as_str)
            .unwrap_or("image/png");
        if !["image/png", "image/jpeg", "image/webp"].contains(&mime) {
            return Err("Format d’image non pris en charge.".into());
        }
        Ok(MediaImage {
            data_url: format!("data:{mime};base64,{encoded}"),
            cost: response.pointer("/usage/cost").and_then(Value::as_f64),
        })
    })
    .await
    .map_err(|error| format!("Génération d’image interrompue : {error}"))?
}

#[tauri::command]
pub async fn media_generate_voice(
    model: String,
    input: String,
    voice: String,
    manager: State<'_, ServerManager>,
) -> Result<MediaAudio, String> {
    if input.trim().is_empty() || input.len() > 12_000 {
        return Err("Le texte doit contenir de 1 à 12 000 caractères.".into());
    }
    let connection = manager
        .active_connection()
        .ok_or_else(|| "Le serveur OpenCode local n’est pas connecté.".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = openrouter_key(&connection)?;
        let response = agent()
            .post(format!("{API}/audio/speech"))
            .header("Authorization", &format!("Bearer {key}"))
            .header("Content-Type", "application/json")
            .send(serde_json::to_vec(&json!({"model": model, "input": input, "voice": voice, "response_format": "mp3"}))
                .map_err(|error| format!("Préparation de la requête vocale impossible : {error}"))?)
            .map_err(|error| format!("Synthèse vocale : {}", openrouter_error(error)))?;
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("audio/mpeg")
            .split(';')
            .next()
            .unwrap_or("audio/mpeg")
            .to_owned();
        let mut bytes = Vec::new();
        response
            .into_body()
            .into_with_config()
            .limit(MAX_AUDIO_BYTES)
            .reader()
            .read_to_end(&mut bytes)
            .map_err(|error| format!("Lecture audio impossible : {error}"))?;
        if bytes.is_empty() || bytes.len() as u64 >= MAX_AUDIO_BYTES {
            return Err("Audio vide ou supérieur à 32 Mio.".into());
        }
        if !mime.starts_with("audio/") {
            return Err("OpenRouter n’a pas retourné un fichier audio.".into());
        }
        Ok(MediaAudio {
            data_url: format!("data:{mime};base64,{}", b64(&bytes)),
            mime,
        })
    })
    .await
    .map_err(|error| format!("Synthèse vocale interrompue : {error}"))?
}

#[tauri::command]
pub async fn media_start_video(
    model: String,
    prompt: String,
    duration: Option<u32>,
    aspect_ratio: Option<String>,
    manager: State<'_, ServerManager>,
) -> Result<VideoJob, String> {
    if prompt.trim().is_empty() || prompt.len() > 8_000 {
        return Err("Le prompt doit contenir de 1 à 8 000 caractères.".into());
    }
    let connection = manager
        .active_connection()
        .ok_or_else(|| "Le serveur OpenCode local n’est pas connecté.".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = openrouter_key(&connection)?;
        let mut payload = json!({"model": model, "prompt": prompt});
        if let Some(duration) = duration {
            payload["duration"] = json!(duration);
        }
        if let Some(aspect_ratio) = aspect_ratio {
            payload["aspect_ratio"] = json!(aspect_ratio);
        }
        let response = api_json(&key, "POST", "/videos", Some(payload))?;
        video_job(&response, None)
    })
    .await
    .map_err(|error| format!("Lancement de vidéo interrompu : {error}"))?
}

#[tauri::command]
pub async fn media_poll_video(
    job_id: String,
    manager: State<'_, ServerManager>,
) -> Result<VideoJob, String> {
    validate_job_id(&job_id)?;
    let connection = manager
        .active_connection()
        .ok_or_else(|| "Le serveur OpenCode local n’est pas connecté.".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = openrouter_key(&connection)?;
        let response = api_json(&key, "GET", &format!("/videos/{}", job_id), None)?;
        video_job(&response, Some(&job_id))
    })
    .await
    .map_err(|error| format!("Vérification de la vidéo interrompue : {error}"))?
}

fn validate_job_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 200
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        return Err("Identifiant vidéo invalide.".into());
    }
    Ok(())
}

fn video_job(response: &Value, fallback: Option<&str>) -> Result<VideoJob, String> {
    let id = response["id"]
        .as_str()
        .or(fallback)
        .ok_or("Identifiant vidéo absent.")?;
    validate_job_id(id)?;
    if fallback.is_some_and(|expected| id != expected) {
        return Err("Réponse associée à une autre vidéo.".into());
    }
    Ok(VideoJob {
        id: id.into(),
        status: response["status"]
            .as_str()
            .unwrap_or("pending")
            .to_ascii_lowercase(),
        error: response["error"]
            .as_str()
            .or_else(|| response["error"]["message"].as_str())
            .map(str::to_owned),
        video_url: response["unsigned_urls"][0].as_str().map(str::to_owned),
        cost: response["usage"]["cost"].as_f64(),
    })
}

#[tauri::command]
pub async fn media_video_content(
    job_id: String,
    manager: State<'_, ServerManager>,
) -> Result<tauri::ipc::Response, String> {
    validate_job_id(&job_id)?;
    let connection = manager.active_connection().ok_or("OpenCode déconnecté.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let key = openrouter_key(&connection)?;
        // L’autorisation ne doit partir que vers le point de téléchargement OpenRouter.
        let response = agent()
            .get(format!("{API}/videos/{job_id}/content"))
            .header("Authorization", format!("Bearer {key}"))
            .call()
            .map_err(openrouter_error)?;
        let mut bytes = Vec::new();
        response
            .into_body()
            .into_with_config()
            .limit(128 * 1024 * 1024)
            .reader()
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Lecture vidéo impossible (limite 128 Mio) : {e}"))?;
        if bytes.is_empty() {
            return Err("Vidéo vide.".to_owned());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| format!("Téléchargement interrompu : {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn video_response_and_path() {
        let job = video_job(
            &json!({"status":"completed","id":"job-1","usage":{"cost":0.1}}),
            None,
        )
        .unwrap();
        assert_eq!(job.cost, Some(0.1));
        assert_eq!(job.status, "completed");
        assert!(validate_job_id("../credential").is_err());
        assert!(video_job(&json!({"id":"job-2"}), Some("job-1")).is_err());
    }

    #[test]
    fn encodes_base64_for_basic_auth_without_newlines() {
        assert_eq!(b64(b"f"), "Zg==");
        assert_eq!(b64(b"fo"), "Zm8=");
        assert_eq!(b64(b"foo"), "Zm9v");
        assert_eq!(basic_auth("abc"), "Basic b3BlbmNvZGU6YWJj");
    }

    #[test]
    fn explique_les_refus_openrouter_402_sans_masquer_la_cause() {
        let error = openrouter_error(ureq::Error::StatusCode(402));
        assert!(error.contains("HTTP 402"));
        assert!(error.contains("crédits"));
    }
}
