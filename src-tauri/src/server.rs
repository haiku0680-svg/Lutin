//! Serveur HTTP local d'OpenCode : Lutin le lance, le surveille et l'arrête. Le frontend
//! lui parle ensuite directement (HTTP, SSE, WebSocket) ; rien d'autre ne passe par Rust.

mod child;
mod error;
// Partagé avec la dictée : whisper meurt lui aussi avec Lutin.
#[cfg(windows)]
pub(crate) mod job;
mod launch;
mod locate;
mod output;
mod probe;
mod process;
mod secret;
mod version;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::Serialize;

pub use error::{ServerError, ServerErrorKind};
use locate::SearchEnv;
use process::ServerProcess;
use secret::Secret;

/// De quoi joindre le serveur depuis la webview (`ServerConnection` côté TypeScript).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConnection {
    /// `http://127.0.0.1:<port>`, sans slash final.
    pub url: String,
    /// Mot de passe HTTP Basic ; l'utilisateur est toujours `opencode`.
    pub password: Secret,
    pub version: String,
    /// Chemin absolu du binaire lancé.
    pub cli_path: String,
    pub pid: u32,
}

/// Prévenu, avec le code de sortie, quand le serveur meurt sans que Lutin l'ait demandé.
pub type ExitListener = Arc<dyn Fn(Option<i32>) + Send + Sync>;

struct RunningServer {
    connection: ServerConnection,
    process: Arc<ServerProcess>,
}

/// Unique propriétaire du serveur pendant toute la vie de l'app.
#[derive(Default)]
pub struct ServerManager {
    /// Un seul verrou pour tout le cycle de vie : deux `connect` quasi simultanés (React
    /// StrictMode monte chaque composant deux fois) attendent leur tour au lieu de lancer
    /// deux serveurs.
    current: Mutex<Option<RunningServer>>,
    /// Levé à la fermeture de l'app : interrompt un démarrage en cours et en interdit tout autre.
    closing: AtomicBool,
}

impl ServerManager {
    /// Connexion active pour les commandes locales qui doivent utiliser le serveur OpenCode.
    pub fn active_connection(&self) -> Option<ServerConnection> {
        lock(&self.current)
            .as_ref()
            .filter(|running| running.process.is_alive())
            .map(|running| running.connection.clone())
    }

    /// Renvoie la connexion au serveur en cours s'il est vivant ; sinon en lance un.
    pub fn connect(&self, on_exit: ExitListener) -> Result<ServerConnection, ServerError> {
        let mut current = lock(&self.current);
        if let Some(running) = current.as_ref()
            && running.process.is_alive()
        {
            return Ok(running.connection.clone());
        }
        self.launch(&mut current, on_exit)
    }

    /// Tue le serveur en cours puis en lance un neuf.
    pub fn restart(&self, on_exit: ExitListener) -> Result<ServerConnection, ServerError> {
        self.launch(&mut lock(&self.current), on_exit)
    }

    /// Arrêt définitif, à la fermeture de l'app.
    pub fn shutdown(&self) {
        // Avant de prendre le verrou : un démarrage en cours le détient, voit ce drapeau,
        // tue son serveur et rend la main.
        self.closing.store(true, Ordering::SeqCst);
        if let Some(running) = lock(&self.current).take() {
            running.process.stop();
        }
    }

    fn launch(
        &self,
        current: &mut Option<RunningServer>,
        on_exit: ExitListener,
    ) -> Result<ServerConnection, ServerError> {
        // L'ancien serveur d'abord, vivant (redémarrage) ou mort : jamais deux à la fois.
        if let Some(previous) = current.take() {
            previous.process.stop();
        }
        if self.closing.load(Ordering::SeqCst) {
            return Err(ServerError::new(
                ServerErrorKind::SpawnFailed,
                "Lutin se ferme : le serveur OpenCode n'est pas relancé.",
            ));
        }

        let cli = locate::resolve_cli(&SearchEnv::from_process_env(), |path| {
            probe::probe_version(path, &self.closing)
        })?;
        let started = ServerProcess::start(&cli.path, &self.closing, move |code| on_exit(code))?;

        let connection = ServerConnection {
            url: started.url,
            password: started.password,
            version: cli.version.to_string(),
            cli_path: cli.path.display().to_string(),
            pid: started.process.pid(),
        };
        *current = Some(RunningServer {
            connection: connection.clone(),
            process: started.process,
        });
        Ok(connection)
    }
}

/// Verrouille même si un autre fil a paniqué en tenant le verrou : les états protégés ici
/// restent utilisables, et il faut de toute façon pouvoir arrêter le serveur.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::sync::Barrier;
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;
    #[cfg(windows)]
    use std::time::Instant;

    use super::process::{APP_ORIGIN, DEV_ORIGIN};
    use super::version::CliVersion;
    use super::*;

    #[test]
    fn connection_serializes_with_the_field_names_of_the_frontend_contract() {
        let connection = ServerConnection {
            url: "http://127.0.0.1:54163".to_owned(),
            password: Secret::new("s3cr3t"),
            version: "2.4.2".to_owned(),
            cli_path: r"C:\cli\opencode-cli.exe".to_owned(),
            pid: 4242,
        };

        assert_eq!(
            serde_json::to_value(&connection).unwrap(),
            serde_json::json!({
                "url": "http://127.0.0.1:54163",
                "password": "s3cr3t",
                "version": "2.4.2",
                "cliPath": r"C:\cli\opencode-cli.exe",
                "pid": 4242,
            })
        );
        assert!(
            !format!("{connection:?}").contains("s3cr3t"),
            "Debug ne doit pas montrer le mot de passe"
        );
    }

    #[test]
    fn a_closing_manager_refuses_to_start_a_server() {
        let manager = ServerManager::default();
        manager.shutdown();

        let error = manager.connect(Arc::new(|_| {})).unwrap_err();
        assert_eq!(error.kind, ServerErrorKind::SpawnFailed);
        assert!(
            error.message.contains("Lutin se ferme"),
            "{}",
            error.message
        );
    }

    // ── Tests d'intégration : ils lancent le vrai serveur OpenCode de la machine. ──────────
    //
    //     cargo test -- --ignored --test-threads=1
    //
    // Un serveur par test, tué à la fin : par `shutdown`, par l'abandon du gestionnaire si
    // une assertion échoue, et par le Job Object si le test lui-même est tué.

    struct HttpResponse {
        status: u16,
        /// Ligne de statut et en-têtes, en minuscules.
        head: String,
    }

    /// Client HTTP minimal : de quoi lire un statut et des en-têtes sans ajouter de dépendance.
    fn http_get(base_url: &str, path: &str, headers: &[(&str, &str)]) -> HttpResponse {
        let address = base_url.strip_prefix("http://").expect("URL en http://");
        let mut stream = TcpStream::connect(address).expect("connexion au serveur");
        stream
            .set_read_timeout(Some(Duration::from_secs(15)))
            .unwrap();

        let mut request =
            format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n");
        for (name, value) in headers {
            request.push_str(&format!("{name}: {value}\r\n"));
        }
        request.push_str("\r\n");
        stream.write_all(request.as_bytes()).unwrap();

        let mut response = Vec::new();
        let mut buffer = [0u8; 4096];
        while !response.windows(4).any(|window| window == b"\r\n\r\n") {
            match stream.read(&mut buffer).expect("lecture de la réponse") {
                0 => break,
                read => response.extend_from_slice(&buffer[..read]),
            }
        }
        let text = String::from_utf8_lossy(&response).to_lowercase();
        let head = text.split("\r\n\r\n").next().unwrap_or_default().to_owned();
        let status = head
            .split_whitespace()
            .nth(1)
            .and_then(|code| code.parse().ok())
            .unwrap_or_else(|| panic!("réponse HTTP illisible : {head}"));
        HttpResponse { status, head }
    }

    fn basic_auth(password: &str) -> String {
        format!(
            "Basic {}",
            base64(format!("opencode:{password}").as_bytes())
        )
    }

    fn base64(bytes: &[u8]) -> String {
        const ALPHABET: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut encoded = String::new();
        for chunk in bytes.chunks(3) {
            let group = (u32::from(chunk[0]) << 16)
                | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
                | u32::from(*chunk.get(2).unwrap_or(&0));
            for index in 0..4 {
                if index <= chunk.len() {
                    encoded.push(ALPHABET[(group >> (18 - 6 * index)) as usize & 0x3f] as char);
                } else {
                    encoded.push('=');
                }
            }
        }
        encoded
    }

    #[test]
    fn base64_matches_the_rfc_4648_vectors() {
        let vectors = [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ];
        for (plain, encoded) in vectors {
            assert_eq!(base64(plain.as_bytes()), encoded);
        }
    }

    /// Suit un processus par un handle ouvert de son vivant : un PID réattribué entre-temps
    /// ne peut pas fausser la réponse.
    #[cfg(windows)]
    struct ProcessWatch(windows_sys::Win32::Foundation::HANDLE);

    #[cfg(windows)]
    impl ProcessWatch {
        fn open(pid: u32) -> Self {
            use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE};
            // SAFETY: appel sans pointeur ; un PID inconnu donne un handle nul, vérifié ci-dessous.
            let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
            assert!(!handle.is_null(), "le processus {pid} devrait exister");
            Self(handle)
        }

        fn is_running(&self) -> bool {
            use windows_sys::Win32::Foundation::WAIT_TIMEOUT;
            use windows_sys::Win32::System::Threading::WaitForSingleObject;
            // SAFETY: le handle est valide jusqu'à l'abandon de `self`.
            unsafe { WaitForSingleObject(self.0, 0) == WAIT_TIMEOUT }
        }
    }

    #[cfg(windows)]
    impl Drop for ProcessWatch {
        fn drop(&mut self) {
            // SAFETY: handle ouvert par `open`, fermé une seule fois ici.
            unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
        }
    }

    #[cfg(unix)]
    struct ProcessWatch(u32);

    #[cfg(unix)]
    impl ProcessWatch {
        fn open(pid: u32) -> Self {
            let watch = Self(pid);
            assert!(watch.is_running(), "le processus {pid} devrait exister");
            watch
        }

        fn is_running(&self) -> bool {
            Command::new("kill")
                .args(["-0", &self.0.to_string()])
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|status| status.success())
        }
    }

    /// Tue un processus de l'extérieur, comme le ferait un plantage ou le gestionnaire des tâches.
    fn kill_from_outside(pid: u32) {
        #[cfg(windows)]
        let mut command = Command::new("taskkill");
        #[cfg(windows)]
        command.args(["/F", "/PID", &pid.to_string()]);
        #[cfg(unix)]
        let mut command = Command::new("kill");
        #[cfg(unix)]
        command.args(["-9", &pid.to_string()]);

        let output = command.output().expect("lancement de la commande d'arrêt");
        assert!(
            output.status.success(),
            "arrêt du processus {pid} refusé : {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    /// Réservé à Windows, comme les tests qui s'en servent (ici et dans `process`).
    #[cfg(windows)]
    pub(super) fn wait_until(timeout: Duration, mut condition: impl FnMut() -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            if condition() {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(Duration::from_millis(50));
        }
    }

    fn silent_listener() -> ExitListener {
        Arc::new(|_| {})
    }

    #[test]
    #[ignore = "lance le vrai serveur OpenCode de cette machine"]
    fn real_server_requires_basic_auth_and_dies_on_demand() {
        let manager = ServerManager::default();
        let unexpected_exits = Arc::new(AtomicUsize::new(0));
        let listener: ExitListener = {
            let unexpected_exits = Arc::clone(&unexpected_exits);
            Arc::new(move |_| {
                unexpected_exits.fetch_add(1, Ordering::SeqCst);
            })
        };

        let connection = manager
            .connect(Arc::clone(&listener))
            .expect("démarrage du serveur");
        println!(
            "serveur lancé : {} (v{}), pid {}, {}",
            connection.cli_path, connection.version, connection.pid, connection.url
        );
        assert!(
            connection.url.starts_with("http://127.0.0.1:"),
            "{}",
            connection.url
        );
        assert!(!connection.url.ends_with('/'));
        assert_eq!(
            connection.password.expose().len(),
            64,
            "le serveur doit avoir adopté notre mot de passe"
        );
        assert!(
            CliVersion::parse(&connection.version).is_some_and(|version| version.is_supported())
        );
        assert!(Path::new(&connection.cli_path).is_absolute());
        let first = ProcessWatch::open(connection.pid);
        assert!(first.is_running());

        let authorization = basic_auth(connection.password.expose());
        let wrong_authorization = basic_auth("mauvais");
        assert_eq!(http_get(&connection.url, "/api/info", &[]).status, 401);
        assert_eq!(
            http_get(
                &connection.url,
                "/api/info",
                &[("Authorization", wrong_authorization.as_str())]
            )
            .status,
            401
        );
        assert_eq!(
            http_get(
                &connection.url,
                "/api/info",
                &[("Authorization", authorization.as_str())]
            )
            .status,
            200
        );

        for origin in [DEV_ORIGIN, APP_ORIGIN] {
            let response = http_get(
                &connection.url,
                "/api/info",
                &[
                    ("Authorization", authorization.as_str()),
                    ("Origin", origin),
                ],
            );
            assert!(
                response
                    .head
                    .contains(&format!("access-control-allow-origin: {origin}")),
                "origine {origin} refusée : {}",
                response.head
            );
        }
        let foreign = http_get(
            &connection.url,
            "/api/info",
            &[
                ("Authorization", authorization.as_str()),
                ("Origin", "http://ailleurs.example"),
            ],
        );
        assert!(
            !foreign.head.contains("access-control-allow-origin"),
            "{}",
            foreign.head
        );

        // Idempotence : tant que le serveur vit, c'est la même connexion.
        let again = manager
            .connect(Arc::clone(&listener))
            .expect("seconde connexion");
        assert_eq!(
            (again.pid, &again.url, &again.password),
            (connection.pid, &connection.url, &connection.password)
        );

        let restarted = manager.restart(Arc::clone(&listener)).expect("redémarrage");
        assert_ne!(restarted.pid, connection.pid);
        assert_ne!(restarted.password, connection.password);
        assert!(
            !first.is_running(),
            "l'ancien serveur doit être mort au retour de restart"
        );
        let second = ProcessWatch::open(restarted.pid);
        let new_authorization = basic_auth(restarted.password.expose());
        assert_eq!(
            http_get(
                &restarted.url,
                "/api/info",
                &[("Authorization", new_authorization.as_str())]
            )
            .status,
            200
        );

        manager.shutdown();
        assert!(
            !second.is_running(),
            "le serveur doit être mort au retour de shutdown"
        );
        let address = restarted.url.strip_prefix("http://").unwrap();
        assert!(
            TcpStream::connect(address).is_err(),
            "plus rien ne doit écouter sur {address}"
        );

        // Des arrêts demandés ne sont pas des accidents : aucun signalement.
        thread::sleep(Duration::from_millis(700));
        assert_eq!(unexpected_exits.load(Ordering::SeqCst), 0);
        assert_eq!(
            manager.connect(listener).unwrap_err().kind,
            ServerErrorKind::SpawnFailed
        );
    }

    #[test]
    #[ignore = "lance le vrai serveur OpenCode de cette machine"]
    fn simultaneous_connects_share_one_server() {
        let manager = Arc::new(ServerManager::default());
        let barrier = Arc::new(Barrier::new(2));
        let callers: Vec<_> = (0..2)
            .map(|_| {
                let manager = Arc::clone(&manager);
                let barrier = Arc::clone(&barrier);
                thread::spawn(move || {
                    barrier.wait();
                    manager.connect(silent_listener())
                })
            })
            .collect();
        let connections: Vec<ServerConnection> = callers
            .into_iter()
            .map(|caller| {
                caller
                    .join()
                    .expect("fil appelant")
                    .expect("démarrage du serveur")
            })
            .collect();

        assert_eq!(connections[0].pid, connections[1].pid);
        assert_eq!(connections[0].url, connections[1].url);
        assert_eq!(connections[0].password, connections[1].password);

        let server = ProcessWatch::open(connections[0].pid);
        manager.shutdown();
        assert!(!server.is_running());
    }

    #[test]
    #[ignore = "lance le vrai serveur OpenCode de cette machine"]
    fn an_unexpected_death_is_reported_then_connect_starts_again() {
        let manager = ServerManager::default();
        let (reports, reported) = mpsc::channel();
        let reports = Mutex::new(reports);
        let listener: ExitListener = Arc::new(move |code| {
            lock(&reports)
                .send(code)
                .expect("le test attend ce signalement");
        });

        let connection = manager
            .connect(Arc::clone(&listener))
            .expect("démarrage du serveur");
        kill_from_outside(connection.pid);

        let code = reported
            .recv_timeout(Duration::from_secs(5))
            .expect("la mort du serveur aurait dû être signalée");
        println!("fin inattendue signalée, code {code:?}");
        assert!(code.is_some_and(|code| code != 0), "{code:?}");

        let relaunched = manager
            .connect(listener)
            .expect("relance après la mort du serveur");
        assert_ne!(relaunched.pid, connection.pid);
        let server = ProcessWatch::open(relaunched.pid);
        assert!(server.is_running());

        manager.shutdown();
        assert!(!server.is_running());
        assert!(
            reported.recv_timeout(Duration::from_millis(700)).is_err(),
            "un arrêt demandé ne se signale pas"
        );
    }

    #[cfg(windows)]
    const CRASH_HELPER_ENV: &str = "LUTIN_TEST_CRASH_HELPER";
    #[cfg(windows)]
    const CRASH_HELPER_TEST: &str = "server::tests::crash_helper_holds_a_server";
    #[cfg(windows)]
    const SERVER_PID_MARKER: &str = "LUTIN_SERVER_PID=";

    /// Pas un test à part entière : c'est le « Lutin » que `server_dies_when_its_owner_is_killed`
    /// relance dans un autre processus puis tue. Lancé seul, il ne fait rien.
    #[cfg(windows)]
    #[test]
    #[ignore = "auxiliaire de server_dies_when_its_owner_is_killed"]
    fn crash_helper_holds_a_server() {
        if std::env::var_os(CRASH_HELPER_ENV).is_none() {
            return;
        }
        let manager = ServerManager::default();
        let connection = manager
            .connect(silent_listener())
            .expect("démarrage du serveur");
        println!("{SERVER_PID_MARKER}{}", connection.pid);
        std::io::stdout().flush().expect("écriture du PID");
        loop {
            thread::sleep(Duration::from_secs(60));
        }
    }

    /// La garantie du Job Object : si Lutin meurt sans exécuter le moindre code de nettoyage,
    /// le serveur meurt quand même.
    #[cfg(windows)]
    #[test]
    #[ignore = "lance le vrai serveur OpenCode de cette machine"]
    fn server_dies_when_its_owner_is_killed() {
        use std::io::{BufRead, BufReader};

        let mut owner = Command::new(std::env::current_exe().expect("chemin du binaire de test"))
            .args(["--ignored", "--exact", CRASH_HELPER_TEST, "--nocapture"])
            .env(CRASH_HELPER_ENV, "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("lancement du processus propriétaire");

        let (pids, announced) = mpsc::channel();
        let output = BufReader::new(owner.stdout.take().expect("sortie redirigée"));
        thread::spawn(move || {
            for line in output.lines().map_while(Result::ok) {
                if let Some(pid) = line.trim().strip_prefix(SERVER_PID_MARKER)
                    && pids.send(pid.parse::<u32>()).is_err()
                {
                    return;
                }
            }
        });
        let server_pid = match announced.recv_timeout(Duration::from_secs(60)) {
            Ok(Ok(pid)) => pid,
            other => {
                owner.kill().expect("arrêt du processus propriétaire");
                panic!("le processus propriétaire n'a pas annoncé de serveur : {other:?}");
            }
        };
        let server = ProcessWatch::open(server_pid);
        assert!(server.is_running());

        // `TerminateProcess` : ni destructeur ni gestionnaire de sortie, comme lors d'un plantage.
        owner
            .kill()
            .expect("arrêt brutal du processus propriétaire");
        owner.wait().expect("fin du processus propriétaire");

        let died = wait_until(Duration::from_secs(10), || !server.is_running());
        if !died {
            // Le filet a cédé : on ne laisse pas pour autant un serveur orphelin sur la machine.
            kill_from_outside(server_pid);
        }
        assert!(died, "le serveur {server_pid} a survécu à son propriétaire");
    }
}
