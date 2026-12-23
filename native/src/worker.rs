use crate::engine::{Result, Server, s};
use serde_json::{Value as V, json};
use std::sync::mpsc::{self, Receiver, Sender};
pub enum Job {
    Settings(usize, Option<crate::settings::Change>),
    Child(String),
    Diff(bool),
    Stats(u64, bool),
    Load,
    GoKey(String),
    Open(String),
    Poll(Option<V>),
    Send(String, String, String, Option<std::path::PathBuf>),
    Action(String, V),
}
pub enum Event {
    Settings(usize, V),
    Child(String, V),
    Diff(V),
    Stats(V),
    Catalog(V),
    Sessions(V),
    Selected(String),
    Snapshot(V),
    Sent,
    Done(Result<()>),
}
pub struct Link {
    pub tx: Sender<Job>,
    join: Option<std::thread::JoinHandle<()>>,
    pub rx: Receiver<Event>,
}
fn run(server: &Server, dir: &str, id: &mut String, job: Job, tx: &Sender<Event>) -> Result<()> {
    let emit = |v| tx.send(v).map_err(|_| "Fenêtre fermée".to_string());
    match job {
        Job::Child(child) => {
            if !crate::engine::valid_id(&child) {
                return Err("Session invalide".into());
            }
            let mut m = server.get(&format!("/session/{child}/message?limit=20&order=desc"))?;
            if let Some(list) = m.as_array_mut() {
                list.reverse()
            }
            return emit(Event::Child(child, m));
        }
        Job::Settings(index, change) => {
            if let Some(change) = change {
                change.execute(server)?;
                if index == 4 {
                    emit(Event::Catalog(server.catalog()?))?
                }
            }
            return emit(Event::Settings(
                index,
                crate::settings::fetch(server, index)?,
            ));
        }
        Job::Diff(session) => {
            let data = if session && !id.is_empty() {
                server.get(&format!("/session/{id}/diff"))?
            } else {
                server.get("/vcs/diff?mode=working&untracked=files")?
            };
            return emit(Event::Diff(data));
        }
        Job::Stats(days, scope) => {
            return emit(Event::Stats(crate::dashboard::load(
                server, dir, days, scope,
            )?));
        }
        Job::GoKey(key) => {
            if key.trim().is_empty() {
                return Err("Clé vide".into());
            }
            server.post(
                "/integration/opencode-go/connect/key",
                json!({"key":key.trim(),"answer":null}),
            )?;
            emit(Event::Catalog(server.catalog()?))?;
        }
        Job::Load => {
            emit(Event::Catalog(server.catalog()?))?;
            emit(Event::Sessions(server.sessions(dir)?))?;
        }
        Job::Open(sid) => {
            *id = sid;
            emit(Event::Selected(id.clone()))?;
        }
        Job::Send(text, name, variant, file) => {
            let mut payload = json!({"text":text,"delivery":null});
            if let Some(path) = file {
                if !path.is_file() {
                    return Err("Fichier inaccessible".into());
                }
                let uri = url::Url::from_file_path(&path).map_err(|_| "Chemin invalide")?;
                payload["files"] = json!([{"uri":uri.as_str(),"name":path.file_name().unwrap_or_default().to_string_lossy()}]);
            }
            let (provider, model) = name.split_once('/').ok_or("Choisissez un modèle")?;
            let mut m = json!({"id":model,"providerID":provider});
            if !variant.is_empty() {
                m["variant"] = json!(variant)
            }
            if id.is_empty() {
                let info = server.post(
                    "/session",
                    json!({"location":{"directory":dir},"title":null,"model":m,"agent":null}),
                )?;
                *id = s(&info, "id").to_owned();
                if id.is_empty() {
                    return Err("Création impossible".into());
                }
                emit(Event::Selected(id.clone()))?;
            } else {
                server.post(&format!("/session/{id}/model"), json!({"model":m}))?;
            }
            if provider == "opencode-go" {
                let info = server.get(&format!("/session/{id}"))?;
                if info["model"]["providerID"] != provider || info["model"]["id"] != model {
                    return Err("Modèle Go non confirmé par OpenCode. Envoi annulé.".into());
                }
            }
            server.post(&format!("/session/{id}/prompt"), payload)?;
            emit(Event::Sent)?;
            emit(Event::Sessions(server.sessions(dir)?))?;
        }
        Job::Action(path, body) => {
            if !id.is_empty() {
                server.post(&format!("/session/{id}/{path}"), body)?;
            }
        }
        Job::Poll(previous) => {
            if let Some(prev) = previous
                && !id.is_empty()
                && server.get(&format!("/session/{id}"))? == prev
            {
                return Ok(());
            }
        }
    }
    if !id.is_empty() {
        emit(Event::Snapshot(server.snapshot(id)?))?
    }
    Ok(())
}
pub fn start(dir: String) -> Link {
    let (tx, rx) = mpsc::channel();
    let (out, events) = mpsc::channel();
    let join = std::thread::spawn(move || {
        let mut id = String::new();
        let server = match Server::start(&dir) {
            Ok(v) => v,
            Err(e) => {
                let _ = out.send(Event::Done(Err(e)));
                return;
            }
        };
        for job in rx {
            let result = run(&server, &dir, &mut id, job, &out);
            if out.send(Event::Done(result)).is_err() {
                break;
            }
        }
    });
    Link {
        tx,
        rx: events,
        join: Some(join),
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        let (dummy, _) = mpsc::channel();
        drop(std::mem::replace(&mut self.tx, dummy));
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}
#[test]
fn go_roundtrip() {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let server = crate::engine::mock(format!("http://{}/api", listener.local_addr().unwrap()));
    let fixture = std::thread::spawn(move || {
        for (path, data) in [
            ("/integration/opencode-go/connect/key", json!(null)),
            (
                "/integration",
                json!([{"id":"opencode-go","name":"Go","connections":[{}]}]),
            ),
            (
                "/model",
                json!([{"enabled":true,"providerID":"opencode-go","id":"demo","variants":[{"id":"low"}]}]),
            ),
            ("/session", json!({"id":"ses_1"})),
            (
                "/session/ses_1",
                json!({"model":{"providerID":"opencode-go","id":"demo"}}),
            ),
            ("/session/ses_1/prompt", json!({})),
            ("/session", json!([])),
            ("/session/ses_1", json!({"id":"ses_1"})),
            (
                "/session/ses_1/message",
                json!([{"type":"assistant","content":[{"type":"text","text":"bonjour"}]}]),
            ),
            ("/session/ses_1/permission", json!([])),
            ("/session/ses_1/form", json!([])),
            ("/session", json!([])),
        ] {
            let (mut socket, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&socket);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert_eq!(
                line.split_whitespace()
                    .nth(1)
                    .unwrap()
                    .split('?')
                    .next()
                    .unwrap(),
                format!("/api{path}")
            );
            let mut len = 0;
            loop {
                let mut header = String::new();
                reader.read_line(&mut header).unwrap();
                if header.trim().is_empty() {
                    break;
                }
                if let Some(size) = header.to_lowercase().strip_prefix("content-length: ") {
                    len = size.trim().parse().unwrap()
                }
            }
            let mut buf = vec![0; len];
            reader.read_exact(&mut buf).unwrap();
            if line.starts_with("POST") {
                let b: V = serde_json::from_slice(&buf).unwrap();
                if path.ends_with("key") {
                    assert_eq!(b["key"], "dummy")
                } else if path.ends_with("prompt") {
                    assert_eq!(b["text"], "salut")
                } else {
                    assert_eq!(b["model"]["providerID"], "opencode-go");
                    assert_eq!(b["model"]["id"], "demo");
                    assert_eq!(b["model"]["variant"], "low")
                }
            }
            let body = json!({"data":data}).to_string();
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        }
    });
    let (tx, rx) = mpsc::channel();
    let mut id = String::new();
    run(&server, "test", &mut id, Job::GoKey("dummy".into()), &tx).unwrap();
    let Event::Catalog(c) = rx.recv().unwrap() else {
        panic!()
    };
    assert_eq!(c["providers"][0]["connected"], true);
    run(
        &server,
        "test",
        &mut id,
        Job::Send(
            "salut".into(),
            c["models"][0].as_str().unwrap().into(),
            c["variants"]["opencode-go/demo"][0]
                .as_str()
                .unwrap()
                .into(),
            None,
        ),
        &tx,
    )
    .unwrap();
    assert!(rx.try_iter().any(
        |e| matches!(e,Event::Snapshot(v) if v["messages"][0]["content"][0]["text"]=="bonjour")
    ));
    fixture.join().unwrap();
}
