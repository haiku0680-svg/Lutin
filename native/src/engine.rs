use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value as V, json};
use std::os::windows::process::CommandExt;
use std::{
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

pub type Result<T> = std::result::Result<T, String>;
pub fn exe() -> Result<PathBuf> {
    let mut paths = Vec::new();
    if let Some(p) = std::env::var_os("LUTIN_OPENCODE") {
        paths.push(PathBuf::from(p))
    }
    if let Ok(current) = std::env::current_exe()
        && let Some(base) = current.parent()
    {
        paths.push(base.join("engine/opencode-cli.exe"));
    }
    if let Some(p) = dirs::data_local_dir() {
        paths.push(p.join(r"Lutin Public\engine\opencode-cli.exe"))
    }
    if let Some(p) = std::env::var_os("PATH") {
        paths.extend(
            std::env::split_paths(&p)
                .filter(|p| p.is_absolute())
                .map(|p| p.join("opencode.exe")),
        )
    }
    paths
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file())
        .ok_or("Installez OpenCode 2.4.2 ou définissez LUTIN_OPENCODE.".into())
}
pub fn login(id: &str, dir: &str) -> Result<Child> {
    if !valid_id(id) {
        return Err("Identifiant invalide".into());
    }
    let mut cmd = Command::new(exe()?);
    cmd.current_dir(dir).args(["auth", "login"]);
    if matches!(id, "opencode-go" | "opencode") {
        cmd.args(["opencode", "--method", "device"]);
    } else {
        cmd.arg(id);
    }
    cmd.arg("--standalone")
        .creation_flags(0x10)
        .spawn()
        .map_err(|e| e.to_string())
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
        && id != "."
        && id != ".."
}
struct Process(Child, crate::job::KillOnCloseJob);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.1.terminate();
        let _ = self.0.wait();
    }
}
pub struct Server {
    _process: Option<Process>,
    url: String,
    auth: String,
    http: ureq::Agent,
}
pub fn s<'a>(v: &'a V, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub fn items(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
impl Server {
    pub fn start(dir: &str) -> Result<Self> {
        let mut buf = [0; 32];
        getrandom::fill(&mut buf).map_err(|e| e.to_string())?;
        let pw = STANDARD.encode(buf);
        let job = crate::job::KillOnCloseJob::new().map_err(|e| e.to_string())?;
        let mut child = Process(
            job.spawn(
                Command::new(exe()?)
                    .current_dir(dir)
                    .args(["serve", "--hostname", "127.0.0.1", "--port", "0"])
                    .env("OPENCODE_PASSWORD", &pw)
                    .env("OPENCODE_SERVER_PASSWORD", &pw)
                    .creation_flags(0x08000000)
                    .stdin(Stdio::null())
                    .stderr(Stdio::null())
                    .stdout(Stdio::piped()),
            )
            .map_err(|e| e.to_string())?,
            job,
        );
        let out = child.0.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(|x| x.ok()) {
                if let Some(port) = line
                    .strip_prefix("server listening on http://127.0.0.1:")
                    .and_then(|v| v.trim_end_matches('/').parse::<u16>().ok())
                {
                    let _ = tx.send(port);
                }
            }
        });
        let port = rx
            .recv_timeout(Duration::from_secs(30))
            .map_err(|_| "Démarrage OpenCode impossible")?;
        let http = ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .new_agent();
        Ok(Self {
            _process: Some(child),
            url: format!("http://127.0.0.1:{port}/api"),
            auth: format!("Basic {}", STANDARD.encode(format!("opencode:{pw}"))),
            http,
        })
    }
    pub fn request(&self, method: &str, path: &str, body: Option<V>) -> Result<V> {
        let url = format!("{}{path}", self.url);
        let mut res = match (method, body) {
            ("PATCH", Some(b)) => self
                .http
                .patch(url)
                .header("Authorization", &self.auth)
                .send_json(b),
            ("PUT", Some(b)) => self
                .http
                .put(url)
                .header("Authorization", &self.auth)
                .send_json(b),
            ("DELETE", None) => self
                .http
                .delete(url)
                .header("Authorization", &self.auth)
                .call(),
            ("POST", Some(b)) => self
                .http
                .post(url)
                .header("Authorization", &self.auth)
                .send_json(b),
            ("GET", None) => self
                .http
                .get(url)
                .header("Authorization", &self.auth)
                .call(),
            _ => return Err("Requête invalide.".into()),
        }
        .map_err(|e| format!("{path} · {e}"))?;
        let bytes = res
            .body_mut()
            .with_config()
            .limit(32 * 1024 * 1024)
            .read_to_vec()
            .map_err(|e| e.to_string())?;
        if bytes.is_empty() {
            return Ok(V::Null);
        }
        let mut v: V = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        Ok(if v.get("data").is_some() {
            v["data"].take()
        } else {
            v
        })
    }
    pub fn get(&self, path: &str) -> Result<V> {
        self.request("GET", path, None)
    }
    pub fn post(&self, path: &str, b: V) -> Result<V> {
        self.request("POST", path, Some(b))
    }
    pub fn catalog(&self) -> Result<V> {
        let mut models = V::Null;
        let mut providers = V::Null;
        for attempt in 0..24 {
            providers = self.get("/integration")?;
            models = self.get("/model")?;
            // The first catalog can be a provisional list without Console entitlements.
            let has_go = items(&models)
                .iter()
                .any(|m| m["providerID"] == "opencode-go" && m["enabled"] == true);
            if !items(&providers).is_empty()
                && !items(&models).is_empty()
                && (has_go
                    || attempt >= 12
                        && !items(&providers)
                            .iter()
                            .any(|p| p["id"] == "opencode" && !items(&p["connections"]).is_empty()))
            {
                break;
            }
            thread::sleep(Duration::from_millis(350));
        }
        let mut names: Vec<_> = items(&models)
            .iter()
            .filter(|v| v["enabled"] == true && v["type"] != "embedding" && v["type"] != "decision")
            .map(|v| format!("{}/{}", s(v, "providerID"), s(v, "id")))
            .collect();
        names.sort();
        names.dedup();
        let mut variants = json!({});
        for model in items(&models) {
            let name = format!("{}/{}", s(model, "providerID"), s(model, "id"));
            let ids = items(&model["variants"])
                .iter()
                .filter_map(|v| v["id"].as_str())
                .filter(|id| !id.is_empty() && *id != "default")
                .collect::<Vec<_>>();
            if !ids.is_empty() {
                variants[name] = json!(ids)
            }
        }
        let mut list:Vec<_>=items(&providers).iter().map(|p|json!({"id":p["id"],"name":p["name"],"connected":!items(&p["connections"]).is_empty()})).collect();
        list.sort_by_key(|v| (v["connected"] != true, s(v, "name").to_lowercase()));
        Ok(json!({"models":names,"providers":list,"variants":variants}))
    }
    pub fn sessions(&self, dir: &str) -> Result<V> {
        let encoded = dir.bytes().map(|b| format!("%{b:02X}")).collect::<String>();
        let mut rows = self.get(&format!(
            "/session?order=desc&limit=100&parentID=null&archived=false&directory={encoded}"
        ))?;
        if let Some(r) = rows.as_array_mut() {
            r.retain(|v| s(&v["location"], "directory").eq_ignore_ascii_case(dir))
        }
        Ok(rows)
    }
    pub fn snapshot(&self, id: &str) -> Result<V> {
        if !valid_id(id) {
            return Err("Session invalide".into());
        }
        let base = format!("/session/{id}");
        let info = self.get(&base)?;
        let mut msgs = self.get(&format!("{base}/message?limit=80&order=desc"))?;
        if let Some(a) = msgs.as_array_mut() {
            a.reverse()
        }
        Ok(
            json!({"info":info,"messages":msgs,"permissions":self.get(&format!("{base}/permission"))?,"forms":self.get(&format!("{base}/form"))?,"children":self.get(&format!("/session?parentID={id}&limit=50"))?}),
        )
    }
}
#[test]
fn ids() {
    assert!(valid_id("opencode-go"));
    assert!(!valid_id("--help"));
    assert!(!valid_id("../foo"))
}

#[test]
#[ignore = "Requires OpenCode 2.4.2 with at least one enabled model"]
fn live_catalog_and_empty_session() -> Result<()> {
    let dir = std::env::current_dir().unwrap().display().to_string();
    let server = Server::start(&dir)?;
    let cat = server.catalog()?;
    assert!(
        items(&cat["providers"])
            .iter()
            .any(|p| p["id"] == "opencode-go")
    );
    let name = cat["models"][0].as_str().ok_or("no model")?;
    let (provider, model) = name.split_once('/').unwrap();
    let m = json!({"id":model,"providerID":provider});
    let info = server.post(
        "/session",
        json!({"location":{"directory":dir},"title":"Lutin smoke test","model":m,"agent":null}),
    )?;
    let id = s(&info, "id");
    assert!(valid_id(id));
    let result = (|| -> Result<()> {
        server.post(&format!("/session/{id}/model"), json!({"model":m}))?;
        assert!(items(&server.sessions(&dir)?).iter().any(|r| r["id"] == id));
        assert!(server.get(&format!("/session/{id}/diff"))?.is_array());
        assert!(
            server
                .get("/vcs/diff?mode=working&untracked=files")?
                .is_array()
        );
        let snap = server.snapshot(id)?;
        assert_eq!(snap["info"]["id"], id);
        let mut verified = 0;
        for model in items(&cat["models"])
            .iter()
            .filter_map(V::as_str)
            .filter_map(|s| s.strip_prefix("opencode-go/"))
        {
            server.post(
                &format!("/session/{id}/model"),
                json!({"model":{"providerID":"opencode-go","id":model}}),
            )?;
            let info = server.get(&format!("/session/{id}"))?;
            if info["model"]["providerID"] != "opencode-go" || info["model"]["id"] != model {
                return Err(format!("Mismatch {model}"));
            }
            println!("GO_OK {model}");
            verified += 1;
        }
        println!("Go sessions verified {verified}");
        Ok(())
    })();
    server
        .http
        .delete(format!("{}/session/{id}", server.url))
        .header("Authorization", &server.auth)
        .call()
        .map_err(|e| e.to_string())?;
    result
}
#[cfg(test)]
pub fn mock(url: String) -> Server {
    Server {
        url,
        _process: None,
        auth: "Basic test".into(),
        http: ureq::Agent::config_builder()
            .proxy(None)
            .timeout_global(Some(Duration::from_secs(2)))
            .build()
            .new_agent(),
    }
}
