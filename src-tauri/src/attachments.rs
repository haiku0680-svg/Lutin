//! Pièces jointes du compositeur. Les fichiers glissés ou choisis arrivent dans la webview
//! sous forme de chemins absolus : c'est le serveur OpenCode qui les lira à l'envoi. La
//! webview n'a pas accès au disque, d'où ces deux commandes, limitées au strict nécessaire
//! pour l'aperçu : la taille (et la nature) d'un chemin, et les octets d'une image.

use std::fs;
use std::path::Path;

use serde::Serialize;
use tauri::ipc::Response;

/// Taille maximale d'une image dont on renvoie les octets pour la vignette. Au-delà, le
/// serveur la refuserait de toute façon (20 Mo par pièce jointe).
const PREVIEW_MAX_BYTES: u64 = 20 * 1024 * 1024;

/// Seules ces extensions ont droit à une vignette : la commande ne sert pas à lire des
/// fichiers quelconques depuis la webview.
const PREVIEW_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"];

/// Ce que l'aperçu a besoin de savoir d'un chemin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    pub path: String,
    /// Taille en octets d'un fichier ; `null` pour un dossier ou un chemin introuvable.
    pub size: Option<u64>,
    pub directory: bool,
    /// Le chemin n'existe pas (ou n'est pas lisible) : le frontend le refuse avec un message.
    pub missing: bool,
}

/// Lit les métadonnées d'un chemin sans jamais échouer : un chemin illisible est « manquant ».
pub fn inspect_path(path: &str) -> PathInfo {
    match fs::metadata(path) {
        Ok(meta) if meta.is_dir() => PathInfo {
            path: path.to_owned(),
            size: None,
            directory: true,
            missing: false,
        },
        Ok(meta) => PathInfo {
            path: path.to_owned(),
            size: Some(meta.len()),
            directory: false,
            missing: false,
        },
        Err(_) => PathInfo {
            path: path.to_owned(),
            size: None,
            directory: false,
            missing: true,
        },
    }
}

/// L'extension de `path` autorise-t-elle une vignette ?
pub fn is_previewable(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            PREVIEW_EXTENSIONS
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        })
}

/// Octets d'une image pour sa vignette, ou un message d'erreur en français.
pub fn read_preview(path: &Path) -> Result<Vec<u8>, String> {
    if !is_previewable(path) {
        return Err("Ce fichier n’est pas une image.".to_owned());
    }
    let meta = fs::metadata(path).map_err(|error| format!("Fichier illisible : {error}"))?;
    if !meta.is_file() {
        return Err("Ce chemin n’est pas un fichier.".to_owned());
    }
    if meta.len() > PREVIEW_MAX_BYTES {
        return Err("Image trop lourde pour un aperçu.".to_owned());
    }
    fs::read(path).map_err(|error| format!("Fichier illisible : {error}"))
}

/// Taille et nature de chaque chemin, dans l'ordre reçu.
#[tauri::command]
pub fn attachment_inspect(paths: Vec<String>) -> Vec<PathInfo> {
    paths.iter().map(|path| inspect_path(path)).collect()
}

/// Octets bruts d'une image (sans passer par du JSON). `async` : la lecture d'un gros
/// fichier ne doit pas bloquer le fil principal.
#[tauri::command(async)]
pub fn attachment_preview(path: String) -> Result<Response, String> {
    read_preview(Path::new(&path)).map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// Dossier de test propre à chaque test, effacé à la fin.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("lutin-attachments-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn inspects_files_directories_and_missing_paths() {
        let dir = TempDir::new("inspect");
        let file = dir.0.join("note.txt");
        fs::write(&file, b"bonjour").unwrap();

        let info = inspect_path(file.to_str().unwrap());
        assert_eq!(info.size, Some(7));
        assert!(!info.directory && !info.missing);

        let folder = inspect_path(dir.0.to_str().unwrap());
        assert!(folder.directory && !folder.missing);
        assert_eq!(folder.size, None);

        let missing = inspect_path(dir.0.join("absent.bin").to_str().unwrap());
        assert!(missing.missing);
    }

    #[test]
    fn serializes_in_camel_case() {
        let info = PathInfo {
            path: "C:/a".into(),
            size: Some(3),
            directory: false,
            missing: false,
        };
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "path": "C:/a", "size": 3, "directory": false, "missing": false })
        );
    }

    #[test]
    fn previews_only_images() {
        assert!(is_previewable(Path::new("C:/a/capture.PNG")));
        assert!(is_previewable(Path::new("photo.jpeg")));
        assert!(!is_previewable(Path::new("secret.env")));
        assert!(!is_previewable(Path::new("sans-extension")));

        let dir = TempDir::new("preview");
        let image = dir.0.join("pixel.png");
        fs::write(&image, [1u8, 2, 3]).unwrap();
        assert_eq!(read_preview(&image).unwrap(), vec![1, 2, 3]);

        let text = dir.0.join("notes.txt");
        fs::write(&text, b"x").unwrap();
        assert!(read_preview(&text).is_err());

        // Un dossier nommé comme une image n'est pas lu.
        let fake = dir.0.join("dossier.png");
        fs::create_dir_all(&fake).unwrap();
        assert!(read_preview(&fake).is_err());
    }
}
