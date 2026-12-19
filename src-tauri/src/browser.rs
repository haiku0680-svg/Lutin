use std::time::Duration;

use serde::Deserialize;
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, Url, Webview,
    WebviewUrl,
};
use tokio::sync::oneshot;

const LABEL: &str = "lutin-browser";
const NAVIGATED: &str = "lutin://browser-navigated";
const MAX_PAGE_TEXT_CHARS: usize = 12_000;

fn decode_page_text(serialized: &str) -> Result<String, String> {
    let text = serde_json::from_str::<String>(serialized)
        .map_err(|error| format!("Invalid serialized browser text: {error}"))?;
    Ok(text.chars().take(MAX_PAGE_TEXT_CHARS).collect())
}
#[derive(Deserialize)]
pub struct BrowserBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl BrowserBounds {
    fn valid(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite() && *value >= 0.0 && *value <= 32768.0)
            && self.width > 0.0
            && self.height > 0.0
    }

    fn position(&self) -> LogicalPosition<f64> {
        LogicalPosition::new(self.x, self.y)
    }

    fn size(&self) -> LogicalSize<f64> {
        LogicalSize::new(self.width, self.height)
    }
}

fn allowed(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url
            .host_str()
            .is_some_and(|host| !matches!(host, "tauri.localhost" | "ipc.localhost"))
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BrowserAction {
    Open {
        address: String,
        bounds: BrowserBounds,
    },
    Layout {
        bounds: BrowserBounds,
    },
    Hide,
    Back,
    Forward,
    Reload,
    Close,
}

#[tauri::command]
pub async fn browser_action(caller: Webview, action: BrowserAction) -> Result<(), String> {
    if caller.label() != "main" {
        return Err("Commande réservée à l’interface de Lutin.".to_owned());
    }
    let app = caller.app_handle();
    let current = app.get_webview(LABEL);
    let convert = |error: tauri::Error| error.to_string();
    match action {
        BrowserAction::Open { address, bounds } => {
            let url = Url::parse(&address).map_err(|error| error.to_string())?;
            if !allowed(&url) || !bounds.valid() {
                return Err("Adresse web ou dimensions invalides.".to_owned());
            }
            if let Some(view) = current {
                view.set_position(bounds.position()).map_err(convert)?;
                view.set_size(bounds.size()).map_err(convert)?;
                view.navigate(url).map_err(convert)?;
                view.show().map_err(convert)?;
                return Ok(());
            }
            let browser_data = app
                .path()
                .app_local_data_dir()
                .map_err(convert)?
                .join("browser");
            let popup_app = app.clone();
            let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
                .data_directory(browser_data)
                .disable_drag_drop_handler()
                .devtools(false)
                .on_navigation(allowed)
                .on_new_window(move |url, _| {
                    if allowed(&url) {
                        let app = popup_app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some(view) = app.get_webview(LABEL) {
                                if let Err(error) = view.navigate(url) {
                                    eprintln!(
                                        "[lutin] navigation du navigateur impossible : {error}"
                                    );
                                }
                            }
                        });
                    }
                    NewWindowResponse::Deny
                })
                .on_page_load(|view, payload| {
                    let _ = view.emit_to(
                        EventTarget::webview("main"),
                        NAVIGATED,
                        payload.url().as_str(),
                    );
                });
            caller
                .window()
                .add_child(builder, bounds.position(), bounds.size())
                .map_err(convert)?;
            Ok(())
        }
        BrowserAction::Layout { bounds } => {
            if let Some(view) = current {
                if !bounds.valid() {
                    return Err("Dimensions du navigateur invalides.".to_owned());
                }
                view.set_position(bounds.position()).map_err(convert)?;
                view.set_size(bounds.size()).map_err(convert)?;
                view.show().map_err(convert)?;
            }
            Ok(())
        }
        BrowserAction::Hide => current.map_or(Ok(()), |view| view.hide().map_err(convert)),
        BrowserAction::Close => current.map_or(Ok(()), |view| view.close().map_err(convert)),
        BrowserAction::Back => {
            current.map_or(Ok(()), |view| view.eval("history.back()").map_err(convert))
        }
        BrowserAction::Forward => current.map_or(Ok(()), |view| {
            view.eval("history.forward()").map_err(convert)
        }),
        BrowserAction::Reload => current.map_or(Ok(()), |view| view.reload().map_err(convert)),
    }
}

#[tauri::command]
pub async fn browser_read_text(app: AppHandle) -> Result<String, String> {
    let Some(view) = app.get_webview(LABEL) else {
        return Err("Aucune page ouverte dans le navigateur.".to_owned());
    };
    let (tx, rx) = oneshot::channel();
    let callback_sender = std::sync::Mutex::new(Some(tx));
    view.eval_with_callback(
        format!(
            "Array.from(document.body?.innerText ?? '').slice(0, {MAX_PAGE_TEXT_CHARS}).join('')"
        ),
        move |serialized| {
            if let Ok(mut sender) = callback_sender.lock() {
                if let Some(sender) = sender.take() {
                    let _ = sender.send(serialized);
                }
            }
        },
    )
    .map_err(|error| error.to_string())?;
    let serialized = tokio::time::timeout(Duration::from_secs(5), rx)
        .await
        .map_err(|_| "The browser page did not respond to the text read.".to_owned())?
        .map_err(|_| "The browser text read was interrupted.".to_owned())?;
    decode_page_text(&serialized)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricts_the_browser_to_web_addresses() {
        for address in ["https://www.youtube.com/", "http://localhost:3000/"] {
            assert!(allowed(&Url::parse(address).unwrap()));
        }
        for address in [
            "file:///C:/Windows",
            "javascript:void(0)",
            "http://tauri.localhost/",
            "https://name:password@example.org/",
        ] {
            assert!(!allowed(&Url::parse(address).unwrap()));
        }
    }

    #[test]
    fn rejects_bounds_outside_the_layout_budget() {
        assert!(
            !BrowserBounds {
                x: 0.0,
                y: 0.0,
                width: f64::NAN,
                height: 200.0
            }
            .valid()
        );
        assert!(
            BrowserBounds {
                x: 200.0,
                y: 100.0,
                width: 400.0,
                height: 500.0
            }
            .valid()
        );
    }

    #[test]
    fn decodes_page_text_returned_by_the_webview_callback() {
        let serialized = serde_json::to_string("Read from page\nsecond line").unwrap();
        assert_eq!(
            decode_page_text(&serialized).unwrap(),
            "Read from page\nsecond line"
        );
    }

    #[test]
    fn reports_an_invalid_webview_result() {
        assert!(decode_page_text("undefined").is_err());
    }
}
