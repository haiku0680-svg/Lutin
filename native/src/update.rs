//! Automatic updates for the per-user Windows installation only.
use crate::voice::download::hex;
use eframe::egui;
use ring::signature;
use semver::Version;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::mpsc::{self, Receiver, Sender},
    time::{Duration, Instant},
};

const API: &str = "https://api.github.com/repos/haiku0680-svg/Lutin/releases/latest";
const DOWNLOAD: &str = "https://github.com/haiku0680-svg/Lutin/releases/download";
const KEY: &[u8] = include_bytes!("../update-public.der");
const MAX: u64 = 512 * 1024 * 1024;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
struct Release {
    name: String,
    tag: String,
    hash: String,
    size: u64,
}
impl Release {
    fn parse(data: &Value, current: &str) -> Result<Option<Self>> {
        if data["draft"] != false || data["prerelease"] != false {
            return Err("Version non stable".into());
        }
        let tag = data["tag_name"].as_str().ok_or("Tag absent")?;
        let version = Version::parse(tag.strip_prefix('v').ok_or("Tag invalide")?)?;
        if !version.pre.is_empty() || !version.build.is_empty() {
            return Err("Version non stable".into());
        }
        if version <= Version::parse(current)? {
            return Ok(None);
        }
        let name = format!("Lutin-Studio-{version}-x64-setup.exe");
        let asset = data["assets"]
            .as_array()
            .and_then(|a| {
                a.iter()
                    .find(|f| f["name"] == name && f["state"] == "uploaded")
            })
            .ok_or("Installeur indisponible")?;
        let hash = asset["digest"]
            .as_str()
            .and_then(|s| s.strip_prefix("sha256:"))
            .filter(|h| h.len() == 64 && h.bytes().all(|c| c.is_ascii_hexdigit()))
            .ok_or("Empreinte invalide")?;
        let size = asset["size"]
            .as_u64()
            .filter(|n| (1..=MAX).contains(n))
            .ok_or("Taille invalide")?;
        Ok(Some(Self {
            name,
            tag: tag.to_owned(),
            hash: hash.to_owned(),
            size,
        }))
    }
    fn verify(&self, sig: &[u8]) -> Result<()> {
        signature::UnparsedPublicKey::new(&signature::RSA_PKCS1_2048_8192_SHA256, KEY)
            .verify(format!("{} {}", self.name, self.hash).as_bytes(), sig)
            .map_err(|_| "Signature de la mise à jour invalide".into())
    }
    fn url(&self) -> String {
        format!("{DOWNLOAD}/{}/{}", self.tag, self.name)
    }
    fn locked(&self, path: &Path) -> Result<File> {
        let mut file = OpenOptions::new().read(true).share_mode(1).open(path)?;
        if file.metadata()?.len() != self.size {
            return Err("Taille du fichier incorrecte".into());
        }
        let mut hash = Sha256::new();
        let mut buffer = vec![0; 128 * 1024];
        loop {
            let n = file.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            hash.update(&buffer[..n]);
        }
        if hex(&hash.finalize()) != self.hash {
            return Err("Empreinte du fichier incorrecte".into());
        }
        Ok(file)
    }
}
struct Ready {
    release: Release,
    path: PathBuf,
}
enum Event {
    Status(String),
    Ready(Ready),
}
fn check(tx: &Sender<Event>, folder: Option<PathBuf>, current: &str) -> Result<()> {
    let config = ureq::Agent::config_builder()
        .https_only(true)
        .user_agent(concat!("Lutin-Studio/", env!("CARGO_PKG_VERSION")))
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_per_read(Some(Duration::from_secs(30)))
        .timeout_global(Some(Duration::from_secs(900)))
        .build();
    let http = ureq::Agent::new_with_config(config);
    let data: Value = http
        .get(API)
        .call()?
        .body_mut()
        .with_config()
        .limit(1024 * 1024)
        .read_json()?;
    let Some(release) = Release::parse(&data, current)? else {
        tx.send(Event::Status("Vous utilisez la dernière version.".into()))?;
        return Ok(());
    };
    let Some(folder) = folder else {
        tx.send(Event::Status(format!(
            "{} disponible sur GitHub.",
            release.tag
        )))?;
        return Ok(());
    };
    let sig = http
        .get(format!("{}.sig", release.url()))
        .call()?
        .body_mut()
        .with_config()
        .limit(1024)
        .read_to_vec()?;
    release.verify(&sig)?;
    fs::create_dir_all(&folder)?;
    let path = folder.join(&release.name);
    if release.locked(&path).is_err() {
        tx.send(Event::Status(format!("Téléchargement de {}…", release.tag)))?;
        let mut response = http.get(release.url()).call()?;
        let mut input = response.body_mut().as_reader().take(release.size + 1);
        let temp = folder.join(format!(
            "Lutin-{}-{}.part",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_nanos()
        ));
        let result = (|| -> Result<()> {
            let mut output = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&temp)?;
            let mut buf = vec![0; 128 * 1024];
            let mut got = 0;
            let mut prev = 0;
            loop {
                let n = input.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                output.write_all(&buf[..n])?;
                got += n as u64;
                let percent = 100 * got / release.size;
                if percent != prev {
                    tx.send(Event::Status(format!(
                        "Téléchargement de {} · {percent} %",
                        release.tag
                    )))?;
                    prev = percent;
                }
            }
            output.sync_all()?;
            drop(output);
            release.locked(&temp)?;
            fs::rename(&temp, &path)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result?;
    }
    tx.send(Event::Ready(Ready { release, path }))?;
    Ok(())
}
pub struct Updates {
    pub enabled: bool,
    folder: Option<PathBuf>,
    rx: Option<Receiver<Event>>,
    ready: Option<Ready>,
    next: Instant,
    status: String,
}
impl Updates {
    pub fn new(root: &Path) -> Self {
        let installed = dirs::data_local_dir().is_some_and(|dir| {
            std::env::current_exe().ok().as_ref()
                == Some(&dir.join(r"Programs\Lutin Studio\Lutin-Studio.exe"))
        });
        let folder = installed.then(|| root.join("updates"));
        if let Some(dir) = &folder
            && let Ok(entries) = fs::read_dir(dir)
        {
            for file in entries.flatten() {
                let name = file.file_name();
                let name = name.to_string_lossy();
                let old_setup = name
                    .strip_prefix("Lutin-Studio-")
                    .and_then(|v| v.strip_suffix("-x64-setup.exe"))
                    .and_then(|v| Version::parse(v).ok())
                    .is_some_and(|v| v <= Version::parse(env!("CARGO_PKG_VERSION")).unwrap());
                let stale = name.starts_with("Lutin-")
                    && name.ends_with(".part")
                    && file
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.elapsed().ok())
                        .is_some_and(|d| d.as_secs() > 86400);
                if old_setup || stale {
                    let _ = fs::remove_file(file.path());
                }
            }
        }
        Self {
            enabled: true,
            folder,
            rx: None,
            ready: None,
            next: Instant::now() + Duration::from_secs(10),
            status: String::new(),
        }
    }
    fn start(&mut self) {
        if self.rx.is_some() || self.ready.is_some() {
            return;
        }
        self.next = Instant::now() + Duration::from_secs(6 * 3600);
        self.status = "Recherche d’une nouvelle version…".into();
        let (tx, rx) = mpsc::channel();
        self.rx = Some(rx);
        let dir = self.folder.clone().filter(|_| self.enabled);
        std::thread::spawn(move || {
            if let Err(e) = check(&tx, dir, env!("CARGO_PKG_VERSION")) {
                let _ = tx.send(Event::Status(format!("Vérification impossible · {e}")));
            }
        });
    }
    pub fn tick(&mut self) {
        if self.enabled && self.folder.is_some() && self.next <= Instant::now() {
            self.start()
        }
        while let Some(rx) = &self.rx {
            match rx.try_recv() {
                Ok(Event::Status(s)) => self.status = s,
                Ok(Event::Ready(r)) => {
                    self.status =
                        format!("{} vérifiée · installation à la fermeture", r.release.tag);
                    self.ready = Some(r)
                }
                Err(mpsc::TryRecvError::Disconnected) => self.rx = None,
                Err(mpsc::TryRecvError::Empty) => break,
            }
        }
    }
    pub fn banner(&self) -> Option<&str> {
        self.ready.as_ref().map(|_| self.status.as_str())
    }
    pub fn ui(&mut self, ui: &mut egui::Ui) {
        ui.separator();
        ui.heading("Mises à jour");
        let installed = self.folder.is_some();
        if installed {
            if ui
                .checkbox(
                    &mut self.enabled,
                    "Télécharger en arrière-plan et installer à la fermeture",
                )
                .changed()
            {
                self.next = Instant::now();
                if !self.enabled {
                    self.ready = None;
                    self.rx = None;
                    self.status.clear()
                }
            }
            ui.small("Recherche sur GitHub après le démarrage puis toutes les 6 heures. La mise à jour prend effet au prochain lancement.");
        } else {
            ui.small("Copie autonome · installez Lutin Studio avec l’installeur pour activer les mises à jour automatiques.");
        }
        if ui
            .add_enabled(
                self.rx.is_none() && self.ready.is_none(),
                egui::Button::new("Vérifier maintenant"),
            )
            .clicked()
        {
            self.start()
        }
        if !self.status.is_empty() {
            ui.label(&self.status);
        }
    }
    pub fn install_on_exit(&self) {
        if self.enabled
            && let Some(r) = &self.ready
            && let Ok(_lock) = r.release.locked(&r.path)
        {
            let _ = std::process::Command::new(&r.path)
                .arg("/S")
                .arg(format!("/WAITPID={}", std::process::id()))
                .spawn();
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn sample(tag: &str) -> Value {
        serde_json::json!({"tag_name":tag,"draft":false,"prerelease":false,"assets":[{"name":"Lutin-Studio-0.5.0-x64-setup.exe","size":3,"state":"uploaded","digest":format!("sha256:{}",hex(&Sha256::digest(b"abc")))}]})
    }
    #[test]
    fn stable_only() {
        for tag in [
            "v0.5.0-rc.1",
            "v0.5.0+build",
            "../evil",
            "v0.5.0/evil",
            "v0.5.0",
        ] {
            let mut data = sample(tag);
            data["draft"] = Value::Bool(tag == "v0.5.0");
            assert!(Release::parse(&data, "0.4.0").is_err())
        }
        for v in ["0.5.0", "0.6.1"] {
            assert!(Release::parse(&sample("v0.5.0"), v).unwrap().is_none())
        }
    }
    #[test]
    fn rejects_bad_payload() {
        let r = Release::parse(&sample("v0.5.0"), "0.4.0").unwrap().unwrap();
        assert!(r.verify(&[0; 384]).is_err());
        let path = std::env::temp_dir().join(format!("lutin-test-{}.bin", std::process::id()));
        fs::write(&path, b"abc").unwrap();
        assert!(r.locked(&path).is_ok());
        fs::write(&path, b"xyz").unwrap();
        assert!(r.locked(&path).is_err());
        fs::remove_file(path).unwrap()
    }
    #[test]
    #[ignore = "Set LUTIN_TEST_SETUP to a signed release installer"]
    fn release_signature() {
        let path = PathBuf::from(std::env::var_os("LUTIN_TEST_SETUP").unwrap());
        let r = Release {
            name: path.file_name().unwrap().to_str().unwrap().into(),
            size: fs::metadata(&path).unwrap().len(),
            tag: String::new(),
            hash: hex(&Sha256::digest(fs::read(&path).unwrap())),
        };
        r.verify(&fs::read(path.with_extension("exe.sig")).unwrap())
            .unwrap();
        r.locked(&path).unwrap();
    }
    #[test]
    #[ignore = "Downloads the latest signed installer into a temporary directory"]
    fn live_download() {
        let (tx, rx) = mpsc::channel();
        let root = std::env::temp_dir().join(format!("lutin-download-test-{}", std::process::id()));
        check(&tx, Some(root.clone()), "0.4.0").unwrap();
        let Some(Event::Ready(r)) = rx.try_iter().last() else {
            panic!("No signed release")
        };
        r.release.locked(&r.path).unwrap();
        fs::remove_file(r.path).unwrap();
        fs::remove_dir(root).unwrap()
    }
}
