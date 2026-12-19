//! Cycle de vie du processus `opencode serve` : lancement, attente du signal « prêt »,
//! surveillance, arrêt.

use std::env;
use std::io::{self, BufRead, BufReader, Read};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::process::{ChildStderr, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::child::OwnedChild;
use super::error::{ServerError, ServerErrorKind};
use super::launch::cli_command;
use super::lock;
use super::output::{LOOPBACK_HOST, ServerLine, parse_server_line};
use super::secret::Secret;

/// Origine de la webview en développement : le serveur Vite (`devUrl` de `tauri.conf.json`).
pub(super) const DEV_ORIGIN: &str = "http://localhost:1420";

/// Origine de la webview en production : Tauri sert l'app sur `http://tauri.localhost`
/// sous Windows et sur `tauri://localhost` sous macOS et Linux.
#[cfg(windows)]
pub(super) const APP_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
pub(super) const APP_ORIGIN: &str = "tauri://localhost";

/// `--port 0` : le serveur prend un port libre et l'annonce sur sa sortie standard.
/// `--cors` : il n'accepte que les origines citées, donc celles de Lutin et aucune autre.
const SERVE_ARGS: [&str; 9] = [
    "serve",
    "--hostname",
    LOOPBACK_HOST,
    "--port",
    "0",
    "--cors",
    DEV_ORIGIN,
    "--cors",
    APP_ORIGIN,
];

/// Avec ces variables, le serveur adopte notre mot de passe au lieu d'en tirer un. La v2 lit
/// la première et ne se rabat sur la seconde qu'en son absence : on impose le nôtre sur les
/// deux, sinon une `OPENCODE_PASSWORD` héritée de l'environnement de l'utilisateur primerait
/// en silence sur celui que reçoit le frontend.
const PASSWORD_ENV_VARS: [&str; 2] = ["OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD"];
const OPENROUTER_MAX_OUTPUT_TOKENS: u64 = 8_192;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);

/// Pas de l'attente du démarrage : c'est aussi le délai de réaction à une fermeture de l'app.
const STARTUP_POLL: Duration = Duration::from_millis(50);

/// Quand il tire lui-même un mot de passe, le serveur l'écrit juste après la ligne
/// « listening » (constaté sur la v2.4.2) : on laisse à cette ligne le temps d'arriver.
const PASSWORD_GRACE: Duration = Duration::from_millis(150);

/// Fréquence à laquelle on vérifie que le serveur tourne toujours.
const WATCH_INTERVAL: Duration = Duration::from_millis(250);

/// Une ligne plus longue est lue par morceaux : la mémoire reste bornée même si le serveur
/// écrit longtemps sans retour à la ligne.
const MAX_LINE_BYTES: u64 = 8 * 1024;

/// Ce qu'on garde de la sortie d'erreur pour expliquer un démarrage raté.
const STDERR_TAIL_BYTES: usize = 4 * 1024;

/// Après la mort du serveur, délai laissé au fil de lecture pour finir de vider stderr.
const STDERR_FLUSH_WAIT: Duration = Duration::from_millis(500);

/// Serveur lancé et prêt à répondre.
pub struct StartedServer {
    pub process: Arc<ServerProcess>,
    /// `http://127.0.0.1:<port>`, sans slash final.
    pub url: String,
    pub password: Secret,
}

/// Reçoit le code de sortie d'un serveur mort sans que Lutin l'ait demandé.
type ExitCallback = Box<dyn FnOnce(Option<i32>) + Send>;

pub struct ServerProcess {
    /// Partagé entre le fil de surveillance, qui guette la fin, et celui qui demande l'arrêt.
    child: Mutex<OwnedChild>,
    pid: u32,
    /// Vrai dès que Lutin demande l'arrêt : la fin du processus n'est alors pas un accident.
    stopping: AtomicBool,
    /// Retiré par le premier qui constate une mort spontanée — le fil de surveillance ou
    /// [`ServerProcess::stop`] — : elle est signalée une fois, quel que soit ce premier.
    on_unexpected_exit: Mutex<Option<ExitCallback>>,
}

impl ServerProcess {
    /// Lance `cli serve` et attend qu'il annonce son adresse.
    ///
    /// `cancel` passe à vrai quand l'app se ferme : l'attente s'interrompt alors aussitôt.
    /// `on_unexpected_exit` reçoit le code de sortie si, une fois prêt, le serveur meurt
    /// sans que [`ServerProcess::stop`] ait été appelé.
    pub fn start(
        cli: &Path,
        cancel: &AtomicBool,
        on_unexpected_exit: impl FnOnce(Option<i32>) + Send + 'static,
    ) -> Result<StartedServer, ServerError> {
        let home = env::home_dir()
            .ok_or_else(|| spawn_failed("Dossier personnel de l'utilisateur introuvable."))?;
        let password = Secret::generate().map_err(|error| {
            spawn_failed(format!(
                "Générateur aléatoire du système indisponible : {error}."
            ))
        })?;

        let mut command = serve_command(cli, &home, &password)?;
        let mut child = OwnedChild::spawn(&mut command)
            .map_err(|error| spawn_failed(format!("{} : {error}.", cli.display())))?;
        let pid = child.id();

        let (stdout, stderr) = match (child.take_stdout(), child.take_stderr()) {
            (Some(stdout), Some(stderr)) => (stdout, stderr),
            _ => return Err(spawn_failed("Sorties du serveur non redirigées.")),
        };
        let (line_sender, lines) = mpsc::channel();
        drain_stdout(stdout, line_sender);
        let stderr = StderrTail::drain(stderr);

        match wait_until_ready(&mut child, &lines, cancel) {
            Ok((url, announced_password)) => {
                let process = Arc::new(Self {
                    child: Mutex::new(child),
                    pid,
                    stopping: AtomicBool::new(false),
                    on_unexpected_exit: Mutex::new(Some(Box::new(on_unexpected_exit))),
                });
                watch(Arc::downgrade(&process));
                Ok(StartedServer {
                    process,
                    url,
                    // Un mot de passe annoncé par le serveur signifie qu'il a ignoré le nôtre.
                    password: announced_password.unwrap_or(password),
                })
            }
            Err(failure) => {
                // Tuer d'abord : les tubes se ferment et la fin de stderr devient lisible.
                if let Err(error) = child.kill() {
                    eprintln!(
                        "[lutin] arrêt du serveur après un démarrage raté impossible : {error}"
                    );
                }
                Err(failure.into_error(&password.redact(&stderr.finish())))
            }
        }
    }

    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn is_alive(&self) -> bool {
        !self.stopping.load(Ordering::SeqCst) && matches!(lock(&self.child).try_wait(), Ok(None))
    }

    /// Tue le serveur (et ses descendants) et attend sa fin. S'il était déjà mort de lui-même
    /// sans que personne l'ait encore signalé, c'est ici que cette mort est signalée.
    pub fn stop(&self) {
        let mut child = lock(&self.child);
        // Avant de lever `stopping` : le fil de surveillance ne sonde que par intervalles, et
        // un `connect` qui suit de près une mort spontanée arrive ici avant lui. Lever le
        // drapeau d'abord ferait passer cet accident pour un arrêt demandé, jamais signalé.
        let unexpected_exit = match child.try_wait() {
            Ok(Some(status)) => self
                .claim_unexpected_exit()
                .map(|report| (report, status.code())),
            Ok(None) => None,
            Err(error) => {
                eprintln!("[lutin] état du serveur OpenCode illisible avant son arrêt : {error}");
                None
            }
        };
        self.stopping.store(true, Ordering::SeqCst);
        if let Err(error) = child.kill() {
            eprintln!("[lutin] arrêt du serveur OpenCode impossible : {error}");
        }
        // Verrou rendu avant d'appeler du code qui n'est pas le nôtre.
        drop(child);
        if let Some((report, code)) = unexpected_exit {
            report(code);
        }
    }

    /// Rend le rappel si la fin que l'appelant vient de constater est un accident pas encore
    /// signalé. À appeler en tenant le verrou de `child` : le fil de surveillance et `stop`
    /// ne peuvent alors pas constater la même fin chacun de son côté.
    fn claim_unexpected_exit(&self) -> Option<ExitCallback> {
        if self.stopping.load(Ordering::SeqCst) {
            return None;
        }
        lock(&self.on_unexpected_exit).take()
    }
}

fn spawn_failed(detail: impl Into<String>) -> ServerError {
    ServerError::new(
        ServerErrorKind::SpawnFailed,
        "Impossible de lancer le serveur OpenCode.",
    )
    .with_detail(detail)
}

/// Prépare `cli serve …` : dossier de travail, mot de passe et sorties redirigées.
fn serve_command(cli: &Path, home: &Path, password: &Secret) -> Result<Command, ServerError> {
    let mut command = cli_command(cli, &SERVE_ARGS)
        .map_err(|reason| spawn_failed(format!("{} : {reason}.", cli.display())))?;
    command
        // Sans cela le serveur hériterait du dossier courant de Lutin, c'est-à-dire,
        // une fois l'app installée, de son dossier d'installation.
        .current_dir(home)
        .envs(PASSWORD_ENV_VARS.map(|variable| (variable, password.expose())))
        .env(
            "OPENCODE_CONFIG_CONTENT",
            config_content_with_openrouter_output_cap(),
        )
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // openhop intégré : si WARP écoute sur son proxy local, le serveur OpenCode sort par
    // là (`HTTP_PROXY`/`HTTPS_PROXY`, lus par son runtime comme chez openhop). Le reste du
    // PC n'est pas touché. Sans réponse du proxy, connexion normale plutôt qu'un serveur
    // muet derrière un tunnel en panne.
    if crate::openhop::proxy_enabled() && warp_proxy_reachable() {
        let existing = env::var("NO_PROXY")
            .or_else(|_| env::var("no_proxy"))
            .unwrap_or_default();
        apply_proxy_env(&mut command, &existing);
    }
    Ok(command)
}

/// Pose le proxy WARP sur la commande et garde le loopback hors proxy, comme openhop.
fn apply_proxy_env(command: &mut Command, existing_no_proxy: &str) {
    let url = format!("http://127.0.0.1:{}", crate::openhop::WARP_PROXY_PORT);
    for variable in ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"] {
        command.env(variable, &url);
    }
    let merged = merge_no_proxy(existing_no_proxy);
    command.env("NO_PROXY", &merged);
    command.env("no_proxy", &merged);
}

/// Loopback toujours hors proxy, entrées existantes conservées sans doublon.
fn merge_no_proxy(existing: &str) -> String {
    let mut hosts = ["127.0.0.1", "localhost", "::1"]
        .into_iter()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    for host in existing
        .split(',')
        .map(str::trim)
        .filter(|host| !host.is_empty())
    {
        if !hosts.iter().any(|known| known.eq_ignore_ascii_case(host)) {
            hosts.push(host.to_owned());
        }
    }
    hosts.join(",")
}

fn warp_proxy_reachable() -> bool {
    let address: SocketAddr = match format!("127.0.0.1:{}", crate::openhop::WARP_PROXY_PORT).parse()
    {
        Ok(address) => address,
        Err(_) => return false,
    };
    TcpStream::connect_timeout(&address, Duration::from_millis(250)).is_ok()
}

/// OpenCode 2.x can reserve 256k output tokens for OpenRouter even when Auto selected a
/// small free model. Merge a bounded request body without dropping the user's other inline
/// OpenCode settings.
fn config_content_with_openrouter_output_cap() -> String {
    let config = env::var("OPENCODE_CONFIG_CONTENT")
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    serde_json::to_string(&merge_openrouter_output_cap(config)).expect("configuration serializes")
}

fn merge_openrouter_output_cap(mut config: Value) -> Value {
    let root = config.as_object_mut().expect("configuration object");
    let providers = root.entry("providers").or_insert_with(|| json!({}));
    if !providers.is_object() {
        *providers = json!({});
    }
    let provider = providers
        .as_object_mut()
        .expect("providers object")
        .entry("openrouter")
        .or_insert_with(|| json!({}));
    if !provider.is_object() {
        *provider = json!({});
    }
    let body = provider
        .as_object_mut()
        .expect("OpenRouter provider object")
        .entry("body")
        .or_insert_with(|| json!({}));
    if !body.is_object() {
        *body = json!({});
    }
    body.as_object_mut()
        .expect("OpenRouter request body")
        .insert("max_tokens".into(), json!(OPENROUTER_MAX_OUTPUT_TOKENS));
    config
}

enum StartupFailure {
    Exited(ExitStatus),
    TimedOut,
    Cancelled,
    Unobservable(io::Error),
}

impl StartupFailure {
    /// `stderr_tail` : fin de la sortie d'erreur du serveur, mot de passe déjà masqué.
    fn into_error(self, stderr_tail: &str) -> ServerError {
        let stderr = if stderr_tail.is_empty() {
            "Sortie d'erreur vide.".to_owned()
        } else {
            format!("Fin de la sortie d'erreur : {stderr_tail}")
        };
        match self {
            Self::Exited(status) => {
                let exit = match status.code() {
                    Some(code) => format!("Code de sortie : {code}."),
                    None => "Processus interrompu par un signal.".to_owned(),
                };
                ServerError::new(
                    ServerErrorKind::ExitedEarly,
                    "Le serveur OpenCode s'est arrêté pendant son démarrage.",
                )
                .with_detail(format!("{exit} {stderr}"))
            }
            Self::TimedOut => ServerError::new(
                ServerErrorKind::StartupTimeout,
                format!(
                    "Le serveur OpenCode n'a pas démarré au bout de {} secondes.",
                    STARTUP_TIMEOUT.as_secs()
                ),
            )
            .with_detail(format!(
                "Le serveur n'a jamais annoncé son adresse. {stderr}"
            )),
            Self::Cancelled => ServerError::new(
                ServerErrorKind::SpawnFailed,
                "Démarrage du serveur OpenCode interrompu : Lutin se ferme.",
            ),
            Self::Unobservable(error) => {
                spawn_failed(format!("État du processus illisible : {error}."))
            }
        }
    }
}

/// Attend la ligne « server listening on … ». Renvoie l'URL et, s'il en a annoncé un, le
/// mot de passe que le serveur a tiré lui-même.
fn wait_until_ready(
    child: &mut OwnedChild,
    lines: &Receiver<ServerLine>,
    cancel: &AtomicBool,
) -> Result<(String, Option<Secret>), StartupFailure> {
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    let mut announced_password = None;
    let mut stdout_open = true;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(StartupFailure::Cancelled);
        }

        let step = deadline
            .saturating_duration_since(Instant::now())
            .min(STARTUP_POLL);
        let line = if stdout_open {
            lines.recv_timeout(step)
        } else {
            thread::sleep(step);
            Err(RecvTimeoutError::Timeout)
        };
        match line {
            Ok(ServerLine::Listening(url)) => {
                if announced_password.is_none()
                    && let Ok(ServerLine::Password(password)) = lines.recv_timeout(PASSWORD_GRACE)
                {
                    announced_password = Some(password);
                }
                return Ok((url, announced_password));
            }
            Ok(ServerLine::Password(password)) => announced_password = Some(password),
            Ok(ServerLine::Other) | Err(RecvTimeoutError::Timeout) => {}
            // La sortie standard est fermée : plus rien ne viendra par là, mais seul l'état
            // du processus dit s'il est mort.
            Err(RecvTimeoutError::Disconnected) => stdout_open = false,
        }

        if let Some(status) = child.try_wait().map_err(StartupFailure::Unobservable)? {
            return Err(StartupFailure::Exited(status));
        }
        if Instant::now() >= deadline {
            return Err(StartupFailure::TimedOut);
        }
    }
}

/// Vide la sortie standard tant que le serveur vit — un tube plein le bloquerait — et
/// signale les lignes utiles au démarrage. Rien n'est journalisé : ces lignes peuvent
/// contenir un mot de passe.
fn drain_stdout(stdout: ChildStdout, lines: Sender<ServerLine>) {
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut chunk = Vec::new();
        let mut at_line_start = true;
        let mut listening = true;
        loop {
            chunk.clear();
            match reader
                .by_ref()
                .take(MAX_LINE_BYTES)
                .read_until(b'\n', &mut chunk)
            {
                Ok(0) => return,
                Ok(_) => {
                    // La suite d'une ligne trop longue n'est pas un message du serveur.
                    if listening && at_line_start {
                        match parse_server_line(&String::from_utf8_lossy(&chunk)) {
                            ServerLine::Other => {}
                            // Une fois le démarrage terminé plus personne n'écoute : on se
                            // contente alors de vider le tube.
                            line => listening = lines.send(line).is_ok(),
                        }
                    }
                    at_line_start = chunk.ends_with(b"\n");
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => {
                    eprintln!("[lutin] lecture de la sortie du serveur interrompue : {error}");
                    return;
                }
            }
        }
    });
}

/// Fin de la sortie d'erreur du serveur, vidée en continu par un fil dédié.
struct StderrTail {
    bytes: Arc<Mutex<Vec<u8>>>,
    /// Se déconnecte quand le fil de lecture a tout lu.
    drained: Receiver<()>,
}

impl StderrTail {
    /// L'enregistrement continue après le démarrage : il est borné, et le fil de lecture
    /// n'a ainsi pas à savoir où en est le serveur.
    fn drain(mut stderr: ChildStderr) -> Self {
        let bytes = Arc::new(Mutex::new(Vec::new()));
        let (reading, drained) = mpsc::channel::<()>();
        let tail = Arc::clone(&bytes);
        thread::spawn(move || {
            // Gardé jusqu'à la fin du fil : c'est sa disparition qui signale la fin de la lecture.
            let _reading = reading;
            let mut buffer = [0u8; 4096];
            loop {
                match stderr.read(&mut buffer) {
                    Ok(0) => return,
                    Ok(read) => {
                        let mut tail = lock(&tail);
                        tail.extend_from_slice(&buffer[..read]);
                        let excess = tail.len().saturating_sub(STDERR_TAIL_BYTES);
                        tail.drain(..excess);
                    }
                    Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                    Err(error) => {
                        eprintln!(
                            "[lutin] lecture de la sortie d'erreur du serveur interrompue : {error}"
                        );
                        return;
                    }
                }
            }
        });
        Self { bytes, drained }
    }

    /// Texte de la fin de stderr, une fois le serveur mort.
    fn finish(self) -> String {
        // Le fil de lecture s'arrête quand le tube se ferme. Si un descendant du serveur le
        // garde ouvert, on n'attend pas indéfiniment : ce qui est déjà lu suffira.
        if matches!(
            self.drained.recv_timeout(STDERR_FLUSH_WAIT),
            Err(RecvTimeoutError::Timeout)
        ) {
            eprintln!(
                "[lutin] sortie d'erreur du serveur encore ouverte : détail peut-être incomplet"
            );
        }
        tail_text(&lock(&self.bytes))
    }
}

/// Les octets gardés peuvent commencer au milieu d'un caractère ou d'une ligne.
fn tail_text(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim_start_matches(char::REPLACEMENT_CHARACTER).trim();
    if bytes.len() >= STDERR_TAIL_BYTES {
        format!("…{text}")
    } else {
        text.to_owned()
    }
}

/// Surveille le serveur jusqu'à sa fin et prévient s'il meurt sans qu'on l'ait demandé.
fn watch(process: Weak<ServerProcess>) {
    thread::spawn(move || {
        loop {
            thread::sleep(WATCH_INTERVAL);
            // Plus de propriétaire : le serveur a été arrêté puis abandonné.
            let Some(process) = process.upgrade() else {
                return;
            };
            let mut child = lock(&process.child);
            let status = match child.try_wait() {
                Ok(None) => continue,
                Ok(Some(status)) => status,
                Err(error) => {
                    eprintln!("[lutin] surveillance du serveur OpenCode impossible : {error}");
                    return;
                }
            };
            // Arrêt demandé, ou mort déjà signalée par `stop` : plus rien à dire.
            let Some(report) = process.claim_unexpected_exit() else {
                return;
            };
            // Le serveur est mort de lui-même : ses descendants éventuels ne doivent pas lui
            // survivre, et leur fin libère les fils qui lisent ses sorties.
            if let Err(error) = child.kill() {
                eprintln!(
                    "[lutin] nettoyage après la fin du serveur OpenCode impossible : {error}"
                );
            }
            // Verrou rendu avant d'appeler du code qui n'est pas le nôtre.
            drop(child);
            report(status.code());
            return;
        }
    });
}

#[cfg(test)]
mod tests {
    use std::ffi::OsStr;

    use super::*;

    #[test]
    fn our_password_fills_every_variable_the_server_reads() {
        // Une `OPENCODE_PASSWORD` de l'utilisateur, héritée telle quelle, primerait sur
        // `OPENCODE_SERVER_PASSWORD` : le serveur refuserait le mot de passe remis au frontend.
        let password = Secret::new("tire-par-lutin");
        let command = serve_command(Path::new("opencode-cli"), Path::new("."), &password)
            .expect("commande valide");

        let variables: Vec<_> = command.get_envs().collect();
        for name in ["OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD"] {
            assert!(
                variables.contains(&(OsStr::new(name), Some(OsStr::new("tire-par-lutin")))),
                "{name} devrait porter notre mot de passe"
            );
        }
        assert!(variables.iter().any(|(name, value)| {
            *name == OsStr::new("OPENCODE_CONFIG_CONTENT")
                && value
                    .and_then(|value| value.to_str())
                    .and_then(|value| serde_json::from_str::<Value>(value).ok())
                    .is_some_and(|config| {
                        config["providers"]["openrouter"]["body"]["max_tokens"]
                            == OPENROUTER_MAX_OUTPUT_TOKENS
                    })
        }));
    }

    #[test]
    fn openhop_proxy_env_points_http_and_https_at_warp_and_spares_loopback() {
        let mut command = Command::new("opencode-cli");
        apply_proxy_env(&mut command, "example.com,LOCALHOST");

        let variables: Vec<_> = command.get_envs().collect();
        assert!(
            variables.contains(&(
                OsStr::new("HTTPS_PROXY"),
                Some(OsStr::new("http://127.0.0.1:40000"))
            )),
            "HTTPS_PROXY devrait pointer sur le proxy WARP : {variables:?}"
        );
        // Sous Windows, `http_proxy` et `HTTP_PROXY` sont la même variable : l'itérateur
        // ne rapporte que la forme majuscule.
        assert!(
            variables.contains(&(
                OsStr::new("HTTP_PROXY"),
                Some(OsStr::new("http://127.0.0.1:40000"))
            )),
            "HTTP_PROXY devrait pointer sur le proxy WARP : {variables:?}"
        );
        assert!(
            variables.contains(&(
                OsStr::new("NO_PROXY"),
                Some(OsStr::new("127.0.0.1,localhost,::1,example.com"))
            )),
            "le loopback devrait rester hors proxy : {variables:?}"
        );
        assert_eq!(merge_no_proxy(""), "127.0.0.1,localhost,::1");
    }

    #[test]
    fn openrouter_output_cap_preserves_other_inline_provider_settings() {
        let config = merge_openrouter_output_cap(json!({
            "model": "anthropic/claude",
            "providers": {
                "openrouter": {
                    "name": "OpenRouter",
                    "body": { "temperature": 0.2, "max_tokens": 256_000 }
                },
                "anthropic": { "body": { "max_tokens": 20_000 } }
            }
        }));
        assert_eq!(config["model"], "anthropic/claude");
        assert_eq!(config["providers"]["openrouter"]["name"], "OpenRouter");
        assert_eq!(
            config["providers"]["openrouter"]["body"]["temperature"],
            0.2
        );
        assert_eq!(
            config["providers"]["openrouter"]["body"]["max_tokens"],
            OPENROUTER_MAX_OUTPUT_TOKENS
        );
        assert_eq!(
            config["providers"]["anthropic"]["body"]["max_tokens"],
            20_000
        );
    }

    #[test]
    fn serve_arguments_match_the_documented_command_line() {
        #[cfg(windows)]
        let expected = "serve --hostname 127.0.0.1 --port 0 --cors http://localhost:1420 --cors http://tauri.localhost";
        #[cfg(not(windows))]
        let expected = "serve --hostname 127.0.0.1 --port 0 --cors http://localhost:1420 --cors tauri://localhost";
        assert_eq!(SERVE_ARGS.join(" "), expected);
    }

    #[cfg(windows)]
    #[test]
    fn serve_arguments_survive_a_cmd_launcher() {
        // Un CLI v2 installé par npm se présente comme un `.cmd` : nos arguments doivent
        // rester de ceux que `launch` accepte de confier à cmd.
        assert!(cli_command(r"C:\outils\opencode.cmd".as_ref(), &SERVE_ARGS).is_ok());
    }

    #[test]
    fn startup_errors_carry_the_kind_the_frontend_expects() {
        let timeout = StartupFailure::TimedOut.into_error("");
        assert_eq!(timeout.kind, ServerErrorKind::StartupTimeout);
        assert!(
            timeout.message.contains("30 secondes"),
            "{}",
            timeout.message
        );
        assert!(timeout.detail.unwrap().contains("Sortie d'erreur vide"));

        let cancelled = StartupFailure::Cancelled.into_error("ignoré");
        assert_eq!(cancelled.kind, ServerErrorKind::SpawnFailed);
        assert_eq!(cancelled.detail, None);
    }

    #[test]
    fn tail_text_marks_truncation_and_drops_a_cut_character() {
        assert_eq!(tail_text(b"  erreur fatale\n"), "erreur fatale");

        // Un « é » coupé en deux en tête de tampon, comme après une troncature.
        let mut bytes = vec![0xA9];
        bytes.extend_from_slice("chec du démarrage".as_bytes());
        bytes.resize(STDERR_TAIL_BYTES, b' ');
        assert_eq!(tail_text(&bytes), "…chec du démarrage");
    }

    /// Démarrages face à un faux CLI : un script `.cmd` qui joue le rôle de `opencode serve`.
    /// Réservé à Windows, seul système où `cli_command` sait lancer un script.
    #[cfg(windows)]
    mod with_a_fake_cli {
        use std::fs;
        use std::path::PathBuf;

        use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;

        use super::super::*;
        use crate::server::tests::wait_until;

        const ANNOUNCE_ADDRESS: &str = "echo server listening on http://127.0.0.1:4096";

        /// Garde le script en vie une minute par un `ping` dont la sortie va dans `alive.txt` :
        /// tant que ce fichier est verrouillé, le script ou son descendant tourne encore.
        const STAY_ALIVE: &str =
            r#""%SystemRoot%\System32\ping.exe" -n 60 127.0.0.1 > "%~dp0alive.txt""#;

        /// Dossier temporaire du faux CLI, supprimé à la fin du test.
        struct FakeCli(PathBuf);

        impl FakeCli {
            /// `script` : les commandes que le faux serveur exécute, quels que soient ses arguments.
            fn new(label: &str, script: &[&str]) -> Self {
                let cli = Self(
                    env::temp_dir().join(format!("lutin-test-{label}-{}", std::process::id())),
                );
                fs::create_dir_all(&cli.0).unwrap();
                let mut text = String::from("@echo off\r\n");
                for line in script {
                    text.push_str(line);
                    text.push_str("\r\n");
                }
                fs::write(cli.path(), text).unwrap();
                cli
            }

            fn path(&self) -> PathBuf {
                self.0.join("opencode.cmd")
            }

            fn is_running(&self) -> bool {
                let witness = fs::OpenOptions::new()
                    .write(true)
                    .open(self.0.join("alive.txt"));
                matches!(witness, Err(error) if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32))
            }
        }

        impl Drop for FakeCli {
            fn drop(&mut self) {
                // Un processus tué ne libère ses fichiers qu'un instant plus tard : supprimer
                // le dossier trop tôt échouerait sur `alive.txt`.
                wait_until(Duration::from_secs(5), || !self.is_running());
                if let Err(error) = fs::remove_dir_all(&self.0) {
                    eprintln!("dossier de test non supprimé : {error}");
                }
            }
        }

        #[test]
        fn an_early_exit_is_reported_with_its_code_and_a_stderr_free_of_the_password() {
            let cli = FakeCli::new(
                "early-exit",
                &[
                    "echo recu %OPENCODE_PASSWORD% %OPENCODE_SERVER_PASSWORD% 1>&2",
                    "echo port deja pris 1>&2",
                    "exit /b 3",
                ],
            );

            let error = ServerProcess::start(&cli.path(), &AtomicBool::new(false), |_| {})
                .err()
                .expect("le démarrage aurait dû échouer");

            assert_eq!(error.kind, ServerErrorKind::ExitedEarly);
            let detail = error.detail.expect("détail attendu");
            assert!(detail.contains("Code de sortie : 3."), "{detail}");
            assert!(detail.contains("port deja pris"), "{detail}");
            // Le faux serveur a recopié sur sa sortie d'erreur les deux variables où il lit son
            // mot de passe : chacune portait le nôtre, masqué ici.
            assert!(detail.contains("recu *** ***"), "{detail}");
        }

        #[test]
        fn a_ready_server_keeps_our_password_and_dies_with_its_descendants_on_stop() {
            let cli = FakeCli::new("stop", &[ANNOUNCE_ADDRESS, STAY_ALIVE]);
            let (exits, exited) = mpsc::channel();

            let started = ServerProcess::start(&cli.path(), &AtomicBool::new(false), move |code| {
                exits.send(code).expect("le test attend ce signalement");
            })
            .expect("démarrage du faux serveur");

            assert_eq!(started.url, "http://127.0.0.1:4096");
            assert_eq!(
                started.password.expose().len(),
                64,
                "sans annonce du serveur, c'est notre mot de passe"
            );
            assert!(started.process.is_alive());
            assert!(
                wait_until(Duration::from_secs(10), || cli.is_running()),
                "le faux serveur devrait tourner"
            );

            started.process.stop();
            assert!(!started.process.is_alive());
            assert!(
                wait_until(Duration::from_secs(10), || !cli.is_running()),
                "le descendant du serveur a survécu à l'arrêt"
            );
            // Un arrêt demandé n'est pas un accident : aucun signalement.
            assert!(exited.recv_timeout(WATCH_INTERVAL * 3).is_err());
        }

        #[test]
        fn a_password_announced_by_the_server_replaces_ours() {
            let announce_password = "echo server password tire-par-le-serveur";
            // La v2.4.2 l'annonce après son adresse ; l'ordre inverse est accepté aussi.
            let scripts = [
                (
                    "password-after",
                    [ANNOUNCE_ADDRESS, announce_password, STAY_ALIVE],
                ),
                (
                    "password-before",
                    [announce_password, ANNOUNCE_ADDRESS, STAY_ALIVE],
                ),
            ];
            for (label, script) in scripts {
                let cli = FakeCli::new(label, &script);
                let started = ServerProcess::start(&cli.path(), &AtomicBool::new(false), |_| {})
                    .expect("démarrage du faux serveur");

                assert_eq!(started.password.expose(), "tire-par-le-serveur", "{label}");
                started.process.stop();
            }
        }

        #[test]
        fn an_unexpected_exit_is_reported_with_its_code() {
            let cli = FakeCli::new(
                "unexpected-exit",
                &[
                    ANNOUNCE_ADDRESS,
                    r#""%SystemRoot%\System32\ping.exe" -n 2 127.0.0.1 > nul"#,
                    "exit /b 7",
                ],
            );
            let (exits, exited) = mpsc::channel();

            let started = ServerProcess::start(&cli.path(), &AtomicBool::new(false), move |code| {
                exits.send(code).expect("le test attend ce signalement");
            })
            .expect("démarrage du faux serveur");

            assert_eq!(exited.recv_timeout(Duration::from_secs(20)), Ok(Some(7)));
            assert!(!started.process.is_alive());

            // `stop` constate la même fin après le fil de surveillance : pas de second signalement.
            started.process.stop();
            assert!(exited.try_recv().is_err());
        }

        #[test]
        fn stopping_a_server_found_dead_reports_the_exit_the_watcher_has_not_seen() {
            let cli = FakeCli::new("found-dead", &["exit /b 7"]);
            let (exits, exited) = mpsc::channel();
            let mut command = cli_command(&cli.path(), &SERVE_ARGS).expect("commande valide");
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let child = OwnedChild::spawn(&mut command).expect("lancement du faux serveur");
            // Monté à la main, sans fil de surveillance : c'est la situation d'un `connect`
            // qui suit une mort spontanée de moins de `WATCH_INTERVAL`, où `stop` la voit le premier.
            let process = ServerProcess {
                pid: child.id(),
                child: Mutex::new(child),
                stopping: AtomicBool::new(false),
                on_unexpected_exit: Mutex::new(Some(Box::new(move |code| {
                    exits.send(code).expect("le test attend ce signalement");
                }))),
            };
            assert!(
                wait_until(Duration::from_secs(10), || !process.is_alive()),
                "le faux serveur aurait dû sortir de lui-même"
            );

            process.stop();
            assert_eq!(exited.try_recv(), Ok(Some(7)));

            // Un second arrêt ne signale pas deux fois la même mort.
            process.stop();
            assert!(exited.try_recv().is_err());
        }

        #[test]
        fn closing_the_app_interrupts_the_startup_and_kills_the_server() {
            let cli = FakeCli::new("closing", &[STAY_ALIVE]);
            let closing = AtomicBool::new(false);

            let error = thread::scope(|scope| {
                scope.spawn(|| {
                    // Le serveur tourne sans avoir rien annoncé : c'est le moment de fermer l'app.
                    let running = wait_until(Duration::from_secs(10), || cli.is_running());
                    closing.store(true, Ordering::SeqCst);
                    assert!(running, "le faux serveur devrait tourner");
                });
                ServerProcess::start(&cli.path(), &closing, |_| {})
                    .err()
                    .expect("le démarrage aurait dû être interrompu")
            });

            assert_eq!(error.kind, ServerErrorKind::SpawnFailed);
            assert!(
                error.message.contains("Lutin se ferme"),
                "{}",
                error.message
            );
            assert!(
                wait_until(Duration::from_secs(10), || !cli.is_running()),
                "le serveur a survécu à l'interruption de son démarrage"
            );
        }

        #[test]
        #[ignore = "attend les 30 secondes du délai de démarrage"]
        fn a_server_that_never_announces_its_address_is_killed_after_the_timeout() {
            let cli = FakeCli::new("timeout", &["echo demarrage interminable 1>&2", STAY_ALIVE]);
            let begun = Instant::now();

            let error = ServerProcess::start(&cli.path(), &AtomicBool::new(false), |_| {})
                .err()
                .expect("le démarrage aurait dû échouer");

            assert_eq!(error.kind, ServerErrorKind::StartupTimeout);
            assert!(
                begun.elapsed() >= STARTUP_TIMEOUT,
                "abandon après {:?}",
                begun.elapsed()
            );
            let detail = error.detail.expect("détail attendu");
            assert!(detail.contains("demarrage interminable"), "{detail}");
            assert!(
                wait_until(Duration::from_secs(10), || !cli.is_running()),
                "le serveur a survécu au dépassement du délai"
            );
        }
    }
}
