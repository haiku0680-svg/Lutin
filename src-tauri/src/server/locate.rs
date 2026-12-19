//! Recherche du CLI OpenCode sur la machine.
//!
//! Tout part de l'environnement du processus (variables, dossiers connus, PATH) : aucun
//! chemin ne vient du frontend.

use std::collections::HashSet;
use std::env;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::error::{ServerError, ServerErrorKind};
use super::version::{CliVersion, MIN_SUPPORTED_MAJOR};

/// Permet de désigner un binaire précis, pour développer ou dépanner.
pub const OVERRIDE_ENV_VAR: &str = "LUTIN_OPENCODE_BIN";

/// Dossier de données de l'app de bureau officielle, qui y range son CLI dans
/// `cli/<version>-<arch>/`.
const OFFICIAL_APP_DIR: &str = "ai.opencode.desktop";

/// Noms cherchés dans le PATH, par ordre de préférence. `opencode` peut être un vieux CLI
/// v1 : c'est sa version, pas son nom, qui décide.
const PATH_COMMAND_NAMES: [&str; 2] = ["opencode-cli", "opencode"];

/// Les endroits où chercher, relevés une fois pour toutes.
#[derive(Debug, Default)]
pub struct SearchEnv {
    /// Valeur de `LUTIN_OPENCODE_BIN`, si elle est définie.
    pub override_bin: Option<PathBuf>,
    /// Dossier `cli` de l'app officielle, qu'il existe ou non.
    pub official_cli_root: Option<PathBuf>,
    /// Dossiers du PATH, dans l'ordre.
    pub path_dirs: Vec<PathBuf>,
}

#[cfg(any(feature = "bundled-engine", test))]
fn bundled_cli(executable: &Path) -> Option<PathBuf> {
    let path = executable.parent()?.join("engine").join("opencode-cli.exe");
    path.is_file().then_some(path)
}

impl SearchEnv {
    pub fn from_process_env() -> Self {
        let override_bin = non_empty_var(OVERRIDE_ENV_VAR).map(PathBuf::from);
        #[cfg(feature = "bundled-engine")]
        let override_bin = override_bin.or_else(|| bundled_cli(&env::current_exe().ok()?));
        Self {
            override_bin,
            official_cli_root: electron_user_data_root()
                .map(|root| root.join(OFFICIAL_APP_DIR).join("cli")),
            path_dirs: env::var_os("PATH")
                .map(|path| env::split_paths(&path).collect())
                .unwrap_or_default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    EnvOverride,
    OfficialApp,
    SearchPath,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub path: PathBuf,
    pub origin: Origin,
}

#[derive(Debug)]
pub struct ResolvedCli {
    pub path: PathBuf,
    pub version: CliVersion,
}

/// Les binaires à essayer, par ordre de préférence et sans doublon : la variable
/// d'environnement, puis l'app officielle (version la plus haute d'abord), puis le PATH.
pub fn list_candidates(search: &SearchEnv) -> Vec<Candidate> {
    let mut found = Vec::new();
    if let Some(path) = &search.override_bin {
        found.push((path.clone(), Origin::EnvOverride));
    }
    if let Some(root) = &search.official_cli_root {
        found.extend(
            official_app_binaries(root)
                .into_iter()
                .map(|path| (path, Origin::OfficialApp)),
        );
    }
    found.extend(
        search_path_binaries(&search.path_dirs)
            .into_iter()
            .map(|path| (path, Origin::SearchPath)),
    );

    let mut seen = HashSet::new();
    found
        .into_iter()
        .map(|(path, origin)| Candidate {
            // Le frontend reçoit ce chemin (`cliPath`) : autant qu'il soit absolu. En cas
            // d'échec on garde le chemin tel quel, le lancement dira s'il est utilisable.
            path: std::path::absolute(&path).unwrap_or(path),
            origin,
        })
        // Sur une machine où le CLI de l'app officielle est aussi dans le PATH, le même
        // fichier se présente deux fois : inutile de l'interroger deux fois.
        .filter(|candidate| {
            seen.insert(
                fs::canonicalize(&candidate.path).unwrap_or_else(|_| candidate.path.clone()),
            )
        })
        .collect()
}

/// Retient le premier candidat dont `probe` annonce une version acceptée. Un candidat trop
/// vieux ou inutilisable est écarté et la recherche continue.
pub fn select_cli(
    candidates: &[Candidate],
    mut probe: impl FnMut(&Path) -> Result<CliVersion, String>,
) -> Result<ResolvedCli, ServerError> {
    let mut too_old = Vec::new();
    let mut unusable = Vec::new();
    for candidate in candidates {
        let rejection = match probe(&candidate.path) {
            Ok(version) if version.is_supported() => {
                return Ok(ResolvedCli {
                    path: candidate.path.clone(),
                    version,
                });
            }
            Ok(version) => {
                let reason = format!("version {version}");
                too_old.push(format!("{} : {reason}", candidate.path.display()));
                reason
            }
            Err(reason) => {
                unusable.push(format!("{} : {reason}", candidate.path.display()));
                reason
            }
        };
        if candidate.origin == Origin::EnvOverride {
            // Un choix explicite qu'on n'honore pas mérite d'être signalé, même si un autre
            // binaire prend le relais. (Sans le chemin : il peut contenir un nom d'utilisateur.)
            eprintln!("[lutin] {OVERRIDE_ENV_VAR} ignoré : {rejection}");
        }
    }

    if too_old.is_empty() {
        return Err(ServerError::new(
            ServerErrorKind::CliNotFound,
            "OpenCode est introuvable sur cet ordinateur. Installez l'application OpenCode \
             (version 2 ou plus récente), puis réessayez.",
        )
        .with_detail(format!("Binaires écartés : {}.", unusable.join(" ; "))));
    }

    too_old.extend(unusable);
    Err(ServerError::new(
        ServerErrorKind::CliTooOld,
        format!(
            "La version d'OpenCode installée est trop ancienne : Lutin a besoin de la version \
             {MIN_SUPPORTED_MAJOR} ou d'une version plus récente. Mettez OpenCode à jour, puis réessayez."
        ),
    )
    .with_detail(format!("Binaires écartés : {}.", too_old.join(" ; "))))
}

/// Cherche puis interroge : le CLI à lancer, ou l'erreur à montrer à l'utilisateur.
pub fn resolve_cli(
    search: &SearchEnv,
    probe: impl FnMut(&Path) -> Result<CliVersion, String>,
) -> Result<ResolvedCli, ServerError> {
    let candidates = list_candidates(search);
    if candidates.is_empty() {
        return Err(ServerError::new(
            ServerErrorKind::CliNotFound,
            "OpenCode est introuvable sur cet ordinateur. Installez l'application OpenCode \
             (version 2 ou plus récente), puis réessayez.",
        )
        .with_detail(describe_empty_search(search)));
    }
    select_cli(&candidates, probe)
}

fn describe_empty_search(search: &SearchEnv) -> String {
    let official = match &search.official_cli_root {
        Some(root) => format!("aucun CLI dans {}", root.display()),
        None => "dossier de l'application OpenCode indéterminé".to_owned(),
    };
    format!(
        "Aucun binaire trouvé : {OVERRIDE_ENV_VAR} n'est pas définie ; {official} ; ni `{}` ni `{}` dans le PATH.",
        PATH_COMMAND_NAMES[0], PATH_COMMAND_NAMES[1]
    )
}

/// Les CLI installés par l'app officielle, du plus récent au plus ancien.
fn official_app_binaries(cli_root: &Path) -> Vec<PathBuf> {
    let entries = match fs::read_dir(cli_root) {
        Ok(entries) => entries,
        // L'app officielle n'est simplement pas installée : la recherche continue ailleurs.
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Vec::new(),
        Err(error) => {
            eprintln!("[lutin] dossier du CLI de l'application OpenCode illisible : {error}");
            return Vec::new();
        }
    };

    let mut names = Vec::new();
    for entry in entries {
        match entry {
            // Un nom qui n'est pas de l'Unicode ne peut pas être `<version>-<arch>`.
            Ok(entry) => names.extend(entry.file_name().into_string().ok()),
            Err(error) => {
                eprintln!("[lutin] entrée illisible dans le dossier du CLI OpenCode : {error}")
            }
        }
    }

    rank_install_dirs(names)
        .into_iter()
        .map(|name| {
            cli_root
                .join(name)
                .join(executable_name("opencode-cli", EXECUTABLE_EXTENSIONS[0]))
        })
        // Un dossier de version sans binaire (mise à jour en cours, par exemple) ne compte pas.
        .filter(|path| is_executable_file(path))
        .collect()
}

/// Classe des noms de dossiers `<version>-<arch>` (`2.4.2-x64`) de la version la plus haute
/// à la plus basse, au sens de semver : `2.10.0` passe devant `2.9.9`. Les noms qui ne
/// commencent pas par une version sont laissés de côté.
pub fn rank_install_dirs(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let native_arch = native_arch_tag();
    let mut dirs: Vec<(CliVersion, bool, String)> = names
        .into_iter()
        .filter_map(|name| {
            let (version, arch) = split_install_dir_name(&name)?;
            let is_native = arch.is_some() && arch == native_arch;
            Some((version, is_native, name))
        })
        .collect();
    // À version égale : l'architecture de la machine d'abord, puis l'ordre alphabétique
    // pour que le résultat ne dépende pas de l'ordre de lecture du dossier.
    dirs.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then(b.1.cmp(&a.1))
            .then_with(|| a.2.cmp(&b.2))
    });
    dirs.into_iter().map(|(_, _, name)| name).collect()
}

/// `2.4.2-x64` → (2.4.2, x64). L'architecture suit le dernier tiret, si bien qu'une
/// pré-version (`2.5.0-beta.1-x64`) reste entière dans la version.
fn split_install_dir_name(name: &str) -> Option<(CliVersion, Option<&str>)> {
    if let Some((version, arch)) = name.rsplit_once('-')
        && let Some(version) = CliVersion::parse(version)
    {
        return Some((version, Some(arch)));
    }
    CliVersion::parse(name).map(|version| (version, None))
}

/// L'architecture de cette machine telle que l'app officielle (Electron) l'écrit dans ses
/// noms de dossiers.
fn native_arch_tag() -> Option<&'static str> {
    match env::consts::ARCH {
        "x86_64" => Some("x64"),
        "aarch64" => Some("arm64"),
        "x86" => Some("ia32"),
        _ => None,
    }
}

/// `opencode-cli` puis `opencode`, chacun dans l'ordre du PATH.
fn search_path_binaries(dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for name in PATH_COMMAND_NAMES {
        // Une entrée vide ou relative du PATH désigne le dossier courant : y chercher un
        // exécutable reviendrait à lancer ce qu'un tiers a pu y déposer.
        for dir in dirs.iter().filter(|dir| dir.is_absolute()) {
            for extension in EXECUTABLE_EXTENSIONS {
                let path = dir.join(executable_name(name, extension));
                if is_executable_file(&path) {
                    found.push(path);
                }
            }
        }
    }
    found
}

/// Extensions essayées, dans l'ordre : le vrai binaire avant le lanceur `.cmd` de npm.
#[cfg(windows)]
const EXECUTABLE_EXTENSIONS: [&str; 2] = [".exe", ".cmd"];
#[cfg(not(windows))]
const EXECUTABLE_EXTENSIONS: [&str; 1] = [""];

fn executable_name(stem: &str, extension: &str) -> String {
    format!("{stem}{extension}")
}

#[cfg(windows)]
fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

#[cfg(unix)]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    fs::metadata(path)
        .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
}

/// Racine des dossiers `userData` d'Electron, sous laquelle l'app officielle range ses
/// données. Vérifié sous Windows ; pour macOS et Linux, ce sont les emplacements habituels
/// d'Electron, supposés et non vérifiés.
#[cfg(windows)]
fn electron_user_data_root() -> Option<PathBuf> {
    non_empty_var("APPDATA").map(PathBuf::from)
}

#[cfg(target_os = "macos")]
fn electron_user_data_root() -> Option<PathBuf> {
    env::home_dir().map(|home| home.join("Library").join("Application Support"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn electron_user_data_root() -> Option<PathBuf> {
    non_empty_var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|home| home.join(".config")))
}

fn non_empty_var(name: &str) -> Option<OsString> {
    env::var_os(name).filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_engine_relative_to_installed_app() {
        let scratch = ScratchDir::new("bundled");
        let app = scratch.0.join("Lutin Public/lutin.exe");
        assert_eq!(bundled_cli(&app), None);
        let engine = scratch.executable("Lutin Public/engine/opencode-cli.exe");
        assert_eq!(bundled_cli(&app), Some(engine));
    }

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| (*name).to_owned()).collect()
    }

    fn version(text: &str) -> CliVersion {
        CliVersion::parse(text).unwrap()
    }

    fn candidate(path: &str, origin: Origin) -> Candidate {
        Candidate {
            path: PathBuf::from(path),
            origin,
        }
    }

    /// Dossier temporaire propre à un test, supprimé à la fin.
    struct ScratchDir(PathBuf);

    impl ScratchDir {
        fn new(label: &str) -> Self {
            let path = env::temp_dir().join(format!("lutin-locate-{label}-{}", std::process::id()));
            if path.exists() {
                fs::remove_dir_all(&path).unwrap();
            }
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        /// Crée un faux exécutable et renvoie son chemin.
        fn executable(&self, relative: &str) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, b"").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            }
            path
        }
    }

    impl Drop for ScratchDir {
        fn drop(&mut self) {
            if let Err(error) = fs::remove_dir_all(&self.0) {
                eprintln!("dossier de test non supprimé : {error}");
            }
        }
    }

    fn cli_file() -> String {
        executable_name("opencode-cli", EXECUTABLE_EXTENSIONS[0])
    }

    #[test]
    fn ranks_install_dirs_by_semver_not_by_text() {
        let ranked = rank_install_dirs(names(&["2.4.2-x64", "2.10.0-x64", "2.9.9-arm64"]));
        assert_eq!(ranked, ["2.10.0-x64", "2.9.9-arm64", "2.4.2-x64"]);
    }

    #[test]
    fn ranks_across_major_versions_and_ignores_reading_order() {
        let ranked = rank_install_dirs(names(&[
            "9.0.0-x64",
            "10.0.0-x64",
            "1.19.6-x64",
            "2.0.0-x64",
        ]));
        assert_eq!(
            ranked,
            ["10.0.0-x64", "9.0.0-x64", "2.0.0-x64", "1.19.6-x64"]
        );
    }

    #[test]
    fn skips_names_that_are_not_versions() {
        let ranked = rank_install_dirs(names(&[
            "latest",
            "",
            "tmp-download",
            "2.4.2-x64",
            ".DS_Store",
            "x64",
            "2.4-x64",
        ]));
        assert_eq!(ranked, ["2.4.2-x64"]);
    }

    #[test]
    fn a_release_outranks_its_own_pre_releases() {
        let ranked = rank_install_dirs(names(&[
            "2.5.0-beta.1-x64",
            "2.5.0-x64",
            "2.5.0-beta.2-x64",
            "2.4.9-x64",
        ]));
        assert_eq!(
            ranked,
            [
                "2.5.0-x64",
                "2.5.0-beta.2-x64",
                "2.5.0-beta.1-x64",
                "2.4.9-x64"
            ]
        );
    }

    #[test]
    fn accepts_a_dir_name_without_architecture() {
        assert_eq!(
            rank_install_dirs(names(&["2.4.2", "2.5.0"])),
            ["2.5.0", "2.4.2"]
        );
    }

    #[test]
    fn at_equal_version_prefers_the_native_architecture() {
        let Some(native) = native_arch_tag() else {
            return;
        };
        let other = if native == "x64" { "arm64" } else { "x64" };
        let ranked = rank_install_dirs(vec![format!("2.4.2-{other}"), format!("2.4.2-{native}")]);
        assert_eq!(
            ranked,
            [format!("2.4.2-{native}"), format!("2.4.2-{other}")]
        );
    }

    #[test]
    fn lists_override_then_official_app_then_path() {
        let scratch = ScratchDir::new("order");
        let override_bin = scratch.executable(&format!("custom/{}", cli_file()));
        let official_old = scratch.executable(&format!("official/cli/2.4.2-x64/{}", cli_file()));
        let official_new = scratch.executable(&format!("official/cli/2.10.0-x64/{}", cli_file()));
        fs::create_dir_all(scratch.0.join("official/cli/2.11.0-x64")).unwrap(); // dossier sans binaire
        let first_cli = scratch.executable(&format!("bin-a/{}", cli_file()));
        let first_plain = scratch.executable(&format!(
            "bin-a/{}",
            executable_name("opencode", EXECUTABLE_EXTENSIONS[0])
        ));
        let second_cli = scratch.executable(&format!("bin-b/{}", cli_file()));

        let search = SearchEnv {
            override_bin: Some(override_bin.clone()),
            official_cli_root: Some(scratch.0.join("official/cli")),
            path_dirs: vec![
                scratch.0.join("bin-a"),
                scratch.0.join("absent"),
                scratch.0.join("bin-b"),
            ],
        };

        let found = list_candidates(&search);
        let expected = [
            (override_bin, Origin::EnvOverride),
            (official_new, Origin::OfficialApp),
            (official_old, Origin::OfficialApp),
            (first_cli, Origin::SearchPath),
            (second_cli, Origin::SearchPath),
            (first_plain, Origin::SearchPath),
        ];
        assert_eq!(found.len(), expected.len(), "{found:?}");
        for (candidate, (path, origin)) in found.iter().zip(expected) {
            assert_eq!(candidate.origin, origin);
            assert_eq!(
                fs::canonicalize(&candidate.path).unwrap(),
                fs::canonicalize(path).unwrap()
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn in_one_path_dir_the_exe_comes_before_the_cmd_launcher() {
        let scratch = ScratchDir::new("extensions");
        scratch.executable("bin/opencode.cmd");
        scratch.executable("bin/opencode.exe");
        scratch.executable("bin/opencode.ps1");
        scratch.executable("bin/opencode");

        let search = SearchEnv {
            path_dirs: vec![scratch.0.join("bin")],
            ..SearchEnv::default()
        };

        let found: Vec<String> = list_candidates(&search)
            .iter()
            .map(|candidate| {
                candidate
                    .path
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(found, ["opencode.exe", "opencode.cmd"]);
    }

    #[test]
    fn lists_a_binary_reachable_twice_only_once() {
        let scratch = ScratchDir::new("dedupe");
        let official = scratch.executable(&format!("cli/2.4.2-x64/{}", cli_file()));

        let search = SearchEnv {
            override_bin: None,
            official_cli_root: Some(scratch.0.join("cli")),
            // Comme sur une machine où l'app officielle ajoute son CLI au PATH.
            path_dirs: vec![scratch.0.join("cli/2.4.2-x64")],
        };

        let found = list_candidates(&search);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].origin, Origin::OfficialApp);
        assert_eq!(
            fs::canonicalize(&found[0].path).unwrap(),
            fs::canonicalize(official).unwrap()
        );
    }

    #[test]
    fn ignores_empty_and_relative_path_entries() {
        let search = SearchEnv {
            path_dirs: vec![PathBuf::new(), PathBuf::from("."), PathBuf::from("bin")],
            ..SearchEnv::default()
        };
        let found = list_candidates(&search);
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn a_missing_official_app_is_not_an_error() {
        let scratch = ScratchDir::new("no-official");
        let search = SearchEnv {
            official_cli_root: Some(scratch.0.join("jamais-installe/cli")),
            ..SearchEnv::default()
        };
        let found = list_candidates(&search);
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn selects_the_first_supported_candidate_and_skips_the_others() {
        let candidates = [
            candidate("/a/opencode", Origin::EnvOverride),
            candidate("/b/opencode-cli", Origin::OfficialApp),
            candidate("/c/opencode-cli", Origin::SearchPath),
        ];
        let mut probed = Vec::new();
        let resolved = select_cli(&candidates, |path| {
            probed.push(path.to_path_buf());
            match path.to_str().unwrap() {
                "/a/opencode" => Ok(version("1.19.6")),
                "/b/opencode-cli" => Ok(version("2.4.2")),
                other => panic!("{other} n'aurait pas dû être interrogé"),
            }
        })
        .unwrap();

        assert_eq!(resolved.path, PathBuf::from("/b/opencode-cli"));
        assert_eq!(resolved.version, version("2.4.2"));
        assert_eq!(
            probed,
            [
                PathBuf::from("/a/opencode"),
                PathBuf::from("/b/opencode-cli")
            ]
        );
    }

    #[test]
    fn skips_unusable_candidates_and_keeps_searching() {
        let candidates = [
            candidate("/a/opencode-cli", Origin::OfficialApp),
            candidate("/b/opencode", Origin::SearchPath),
        ];
        let resolved = select_cli(&candidates, |path| match path.to_str().unwrap() {
            "/a/opencode-cli" => Err("lancement impossible".to_owned()),
            _ => Ok(version("2.0.0")),
        })
        .unwrap();
        assert_eq!(resolved.path, PathBuf::from("/b/opencode"));
    }

    #[test]
    fn reports_cli_too_old_with_the_versions_found() {
        let candidates = [
            candidate("/a/opencode-cli", Origin::OfficialApp),
            candidate("/b/opencode", Origin::SearchPath),
        ];
        let error = select_cli(&candidates, |path| match path.to_str().unwrap() {
            "/a/opencode-cli" => Err("lancement impossible".to_owned()),
            _ => Ok(version("1.19.6")),
        })
        .unwrap_err();

        assert_eq!(error.kind, ServerErrorKind::CliTooOld);
        let detail = error.detail.unwrap();
        assert!(detail.contains("1.19.6"), "{detail}");
        assert!(detail.contains("lancement impossible"), "{detail}");
    }

    #[test]
    fn reports_cli_not_found_when_no_candidate_answers() {
        let candidates = [candidate("/a/opencode-cli", Origin::OfficialApp)];
        let error =
            select_cli(&candidates, |_| Err("lancement impossible".to_owned())).unwrap_err();
        assert_eq!(error.kind, ServerErrorKind::CliNotFound);
        assert!(error.detail.unwrap().contains("lancement impossible"));
    }

    #[test]
    fn reports_cli_not_found_when_there_is_nothing_to_try() {
        let error = resolve_cli(&SearchEnv::default(), |path| {
            panic!("{} interrogé", path.display())
        })
        .unwrap_err();
        assert_eq!(error.kind, ServerErrorKind::CliNotFound);
        assert!(error.detail.unwrap().contains(OVERRIDE_ENV_VAR));
    }
}
