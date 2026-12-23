#![windows_subsystem = "windows"]
mod dashboard;
mod eco;
mod effects;
mod engine;
mod files;
mod job;
mod memory;
mod settings;
mod speech;
mod terminal;
mod update;
mod voice;
mod worker;
use eframe::egui::{self, Color32, RichText, ScrollArea, TextEdit, Ui};
use engine::{items, s};
use memory::{Memory, context, count};
use serde_json::{Value as V, json};
use std::{
    path::PathBuf,
    process::Child,
    time::{Duration, Instant},
};
use worker::{Event, Job};
mod shell;
mod skin;
fn main() -> eframe::Result {
    let opts = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_icon(
                eframe::icon_data::from_png_bytes(include_bytes!("../assets/icon.png"))
                    .expect("icône intégrée"),
            )
            .with_inner_size([1320., 820.])
            .with_min_inner_size([970., 600.]),
        ..Default::default()
    };
    eframe::run_native(
        "Lutin  /  Studio",
        opts,
        Box::new(|cc| {
            skin::fonts(&cc.egui_ctx);
            let root = dirs::data_local_dir()
                .ok_or("AppData introuvable")?
                .join("LutinStudio");
            std::fs::create_dir_all(&root)?;
            let blank = root.join("Atelier");
            std::fs::create_dir_all(&blank)?;
            let dir = std::env::args_os()
                .nth(1)
                .map(PathBuf::from)
                .filter(|p| p.is_absolute() && p.is_dir())
                .or_else(|| {
                    std::fs::read_to_string(root.join("project"))
                        .ok()
                        .map(PathBuf::from)
                        .filter(|p| p.is_dir())
                })
                .unwrap_or(blank);
            let db = Memory::new(rusqlite::Connection::open(root.join("memory.db"))?)?;
            let app = App::new(dir.display().to_string(), db, root);
            skin::THEMES[app.theme].apply(&cc.egui_ctx);
            Ok(Box::new(app))
        }),
    )
}
struct App {
    updates: update::Updates,
    settings: settings::Settings,
    speaker: speech::Speaker,
    spoken: String,
    files: files::Files,
    eco: eco::Eco,
    dash: dashboard::Dashboard,
    terminal: terminal::Terminal,
    voice: voice::Voice,
    theme: usize,
    hello: Option<Instant>,
    motion: bool,
    asleep: bool,
    inspector: bool,
    root: PathBuf,
    dir: String,
    db: Memory,
    notes: Vec<(i64, String)>,
    note: String,
    budget: usize,
    recall: bool,
    link: worker::Link,
    cat: V,
    rows: V,
    snap: V,
    id: String,
    model: String,
    variant: String,
    draft: String,
    search: String,
    filter: String,
    tab: usize,
    error: String,
    waiting: bool,
    pending: bool,
    jump: bool,
    last: Instant,
    login: Option<Child>,
    answers: V,
    select_model: bool,
    go: bool,
    go_only: Option<bool>,
    key: Option<String>,
    brief: bool,
    file: Option<PathBuf>,
}
impl App {
    fn new(dir: String, db: Memory, root: PathBuf) -> Self {
        let link = worker::start(dir.clone());
        let mut app = Self {
            updates: update::Updates::new(&root),
            settings: settings::Settings::default(),
            speaker: speech::Speaker::new(),
            spoken: String::new(),
            files: files::Files::default(),
            eco: eco::Eco::default(),
            dash: dashboard::Dashboard::default(),
            terminal: terminal::Terminal::default(),
            voice: voice::Voice::new(root.join("whisper")),
            theme: std::fs::read_to_string(root.join("theme"))
                .ok()
                .and_then(|v| v.parse().ok())
                .filter(|&n| n < 6)
                .unwrap_or(0),
            hello: None,
            motion: true,
            asleep: false,
            inspector: true,
            dir,
            link,
            root,
            db,
            notes: vec![],
            note: String::new(),
            budget: 160,
            recall: false,
            cat: V::Null,
            rows: V::Null,
            snap: V::Null,
            id: String::new(),
            model: String::new(),
            variant: String::new(),
            draft: String::new(),
            search: String::new(),
            filter: String::new(),
            tab: 0,
            error: String::new(),
            waiting: false,
            pending: false,
            jump: false,
            last: Instant::now(),
            login: None,
            answers: json!({}),
            select_model: false,
            go: false,
            go_only: None,
            key: None,
            brief: true,
            file: None,
        };
        app.load_prefs();
        app.reload();
        app.send(Job::Load);
        if std::env::args_os()
            .nth(2)
            .is_some_and(|s| s == "--connect-go")
        {
            app.connect("opencode-go");
        }
        app
    }
    fn reload(&mut self) {
        self.eco.invalidate();
        match self.db.list(&self.dir) {
            Ok(n) => self.notes = n,
            Err(e) => self.error = e.to_string(),
        }
    }
    fn send(&mut self, j: Job) {
        if self.voice.busy() && matches!(j, Job::Open(_) | Job::Send(..)) {
            return;
        }
        if self.waiting {
            return;
        }
        if matches!(j, Job::Send(..) | Job::Open(_)) {
            self.speaker.stop()
        }
        self.pending = matches!(j, Job::Send(..));
        if !matches!(j, Job::Poll(_)) {
            self.error.clear()
        }
        if self.link.tx.send(j).is_ok() {
            self.waiting = true
        } else {
            self.error = "Moteur hors ligne. Cliquez sur Relancer.".into()
        }
    }
    fn restart(&mut self) {
        self.settings.data = V::Null;
        self.settings.refresh = (3..=8).contains(&self.settings.page);
        self.key = None;
        self.file = None;
        self.eco.attach(None);
        self.link = worker::start(self.dir.clone());
        self.waiting = false;
        self.files.diff = V::Null;
        self.speaker.stop();
        self.spoken.clear();
        self.settings.child_queue.clear();
        self.id.clear();
        self.snap = V::Null;
        self.cat = V::Null;
        self.rows = V::Null;
        self.variant.clear();
        self.model.clear();
        self.answers = json!({});
        self.send(Job::Load)
    }
    fn connect(&mut self, id: &str) {
        match engine::login(id, &self.dir) {
            Ok(c) => {
                self.login = Some(c);
                self.go = id == "opencode-go";
                self.error.clear()
            }
            Err(e) => self.error = e,
        }
    }
    fn receive(&mut self) {
        while let Ok(event) = self.link.rx.try_recv() {
            match event {
                Event::Settings(page, data) => {
                    if self.settings.page == page {
                        self.settings.data = data
                    }
                }
                Event::Child(id, messages) => {
                    if self.speaker.opts.auto
                        && self.speaker.opts.children
                        && !self.voice.busy()
                        && let Some((key, body)) = speech::answer(&messages)
                    {
                        self.speaker.add(&format!("{id}-{key}"), body)
                    }
                }
                Event::Diff(v) => self.files.diff = v,
                Event::Stats(v) => {
                    self.dash.stats = v;
                    self.dash.updated = Some(Instant::now());
                }
                Event::Catalog(v) => {
                    self.cat = v;
                    if !items(&self.cat["models"])
                        .iter()
                        .any(|m| m.as_str() == Some(&self.model))
                    {
                        self.variant.clear();
                        self.model.clear()
                    }
                    if self.go && self.login.is_none() {
                        self.variant.clear();
                        self.model.clear();
                        self.go_only = Some(true);
                        self.filter.clear();
                        self.tab = 0;
                        self.go = false;
                    }
                }
                Event::Sessions(v) => self.rows = v,
                Event::Selected(id) => {
                    self.files.diff = V::Null;
                    self.eco.invalidate();
                    self.spoken.clear();
                    self.jump = false;
                    self.hello = None;
                    self.settings.child_queue.clear();
                    self.id = id;
                    self.snap = V::Null;
                    self.select_model = true;
                    self.answers = json!({})
                }
                Event::Snapshot(v) => {
                    if items(&v["messages"]).last().map(|m| s(m, "id"))
                        != items(&self.snap["messages"]).last().map(|m| s(m, "id"))
                    {
                        self.eco.invalidate()
                    }
                    if !self.select_model && self.speaker.opts.auto && self.speaker.opts.children {
                        for child in items(&v["children"]) {
                            let idle = child["time"]["idle"].as_u64().unwrap_or_default();
                            let busy = child["time"]["busy"].as_u64().unwrap_or_default();
                            let name = s(child, "id");
                            let previous = items(&self.snap["children"])
                                .iter()
                                .find(|r| s(r, "id") == name)
                                .and_then(|r| r["time"]["idle"].as_u64())
                                .unwrap_or_default();
                            if idle > previous && idle >= busy && !name.is_empty() {
                                self.settings.child_queue.push_back(name.into())
                            }
                        }
                    }
                    let was_active = self.active();
                    self.snap = v;
                    if !self.active()
                        && let Some((key, body)) = speech::answer(&self.snap["messages"])
                        && key != self.spoken
                    {
                        if self.speaker.opts.auto
                            && (!self.select_model || self.pending)
                            && !self.voice.busy()
                        {
                            self.speaker.add(&key, body)
                        }
                        self.spoken = key;
                    }
                    if (was_active || self.pending) && !self.active() {
                        self.hello = Some(Instant::now())
                    }
                    if self.select_model {
                        let m = &self.snap["info"]["model"];
                        if !s(m, "id").is_empty() {
                            self.model = format!("{}/{}", s(m, "providerID"), s(m, "id"));
                            self.variant = s(m, "variant").into()
                        }
                        self.select_model = false
                    }
                }
                Event::Sent => {
                    self.draft.clear();
                    self.file = None;
                    self.eco.attach(None);
                }
                Event::Done(r) => {
                    self.pending = false;
                    self.waiting = false;
                    self.last = Instant::now();
                    if let Err(e) = r {
                        self.go = false;
                        self.error = e
                    }
                }
            }
        }
        if !self.waiting
            && let Some(c) = &mut self.login
            && let Ok(Some(status)) = c.try_wait()
        {
            self.login = None;
            if status.success() {
                self.restart()
            } else {
                self.go = false;
                self.error = "Connexion annulée ou refusée par OpenCode.".into()
            }
        }
        if !self.waiting
            && !self.dash.visible
            && !self.id.is_empty()
            && self.error.is_empty()
            && self.last.elapsed() > Duration::from_millis(if self.active() { 700 } else { 8000 })
        {
            self.send(Job::Poll(if self.active() {
                None
            } else {
                Some(self.snap["info"].clone())
            }))
        }
    }
    fn go_count(&self) -> usize {
        items(&self.cat["models"])
            .iter()
            .filter(|v| v.as_str().is_some_and(|s| s.starts_with("opencode-go/")))
            .count()
    }
    fn go_locked(&self) -> bool {
        self.go_only.unwrap_or_else(|| self.go_count() > 0)
    }
    fn active(&self) -> bool {
        let t = &self.snap["info"]["time"];
        t["busy"].as_u64().unwrap_or(0) > t["idle"].as_u64().unwrap_or(0)
    }
    fn pick(&mut self) {
        if self.voice.busy() {
            self.error = "Terminez la dictée avant de changer de projet.".into();
            return;
        }
        if let Some(dir) = rfd::FileDialog::new().pick_folder() {
            self.terminal.visible = false;
            self.settings.data = V::Null;
            self.settings.open = false;
            self.files = files::Files::default();
            self.dash = dashboard::Dashboard::default();
            self.dir = dir.display().to_string();
            let _ = std::fs::write(self.root.join("project"), &self.dir);
            self.draft.clear();
            self.note.clear();
            self.notes.clear();
            self.reload();
            self.recall = false;
            self.restart()
        }
    }
    fn left(&mut self, ui: &mut Ui) {
        ui.add_space(6.);
        ui.label(
            RichText::new("CONVERSATIONS")
                .size(11.)
                .monospace()
                .color(skin::THEMES[self.theme].c[10]),
        );
        ui.separator();
        if ui
            .add_enabled(
                !self.waiting,
                egui::Button::new("+   Nouvelle session")
                    .min_size(egui::vec2(ui.available_width(), 34.)),
            )
            .clicked()
        {
            self.send(Job::Open(String::new()))
        }
        ui.add(TextEdit::singleline(&mut self.search).hint_text("Rechercher une session"));
        ui.small(format!("SESSIONS   /   {}", items(&self.rows).len()));
        let mut open = None;
        ScrollArea::vertical().id_salt("sessions").show(ui, |ui| {
            for r in items(&self.rows) {
                let t = s(r, "title");
                if !t.to_lowercase().contains(&self.search.to_lowercase()) {
                    continue;
                }
                if ui
                    .selectable_label(
                        self.id == s(r, "id"),
                        if t.is_empty() { "Sans titre" } else { t },
                    )
                    .clicked()
                {
                    open = Some(s(r, "id").to_owned())
                }
            }
        });
        if let Some(id) = open {
            self.send(Job::Open(id))
        }
    }
    fn right(&mut self, ui: &mut Ui) {
        ui.add_space(12.);
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().button_padding.x = 5.;
            ui.spacing_mut().item_spacing.x = 3.;
            for (i, label) in ["Modèles", "Mémoire", "Agents", "Fichiers"]
                .iter()
                .enumerate()
            {
                if ui.selectable_value(&mut self.tab, i, *label).clicked() {
                    self.filter.clear()
                }
            }
        });
        ui.separator();
        match self.tab {
            0 => {
                let can_connect =
                    self.login.is_none() && !self.pending && !self.active() && !self.voice.busy();
                let go = items(&self.cat["models"])
                    .iter()
                    .any(|m| m.as_str().is_some_and(|id| id.starts_with("opencode-go/")));
                ui.colored_label(
                    if go {
                        skin::THEMES[self.theme].c[13]
                    } else {
                        skin::THEMES[self.theme].c[11]
                    },
                    format!("OpenCode Go  ·  {} modèles actifs", self.go_count()),
                );
                ui.horizontal_wrapped(|ui| {
                    if ui
                        .add_enabled(
                            can_connect,
                            egui::Button::new(if go {
                                "Changer de compte Go"
                            } else {
                                "Connexion Go par navigateur"
                            }),
                        )
                        .clicked()
                    {
                        self.key = None;
                        self.connect("opencode-go")
                    }
                    if ui
                        .add_enabled(can_connect, egui::Button::new("Clé API"))
                        .on_hover_text("Saisir la clé directement dans Lutin")
                        .clicked()
                    {
                        self.key = Some(String::new())
                    }
                    if ui.button("Voir les modèles").clicked() {
                        self.variant.clear();
                        self.model.clear();
                        self.go_only = Some(true);
                        self.filter.clear()
                    }
                });
                let mut locked = self.go_locked();
                if ui.checkbox(&mut locked,"Go uniquement").on_hover_text("Bloque les envois hors opencode-go/. Vérifiez aussi Use balance dans la console Go.").changed(){
                  self.go_only=Some(locked);self.filter.clear();
                  if locked&&!self.model.starts_with("opencode-go/"){self.model.clear();self.variant.clear();}
                }
                if locked {
                    ui.small("Go · vérifiez « Use balance » dans la console pour éviter le hors forfait.");
                    if ui
                        .add_enabled(
                            !self.waiting && !self.active(),
                            egui::Button::new("Actualiser les modèles"),
                        )
                        .clicked()
                    {
                        self.send(Job::Load)
                    }
                }
                if let Some(key) = self.key.as_mut() {
                    ui.small("Clé du workspace abonné à Go. Elle sera enregistrée par OpenCode.");
                    ui.add(
                        TextEdit::singleline(key)
                            .password(true)
                            .hint_text("Clé API OpenCode Go"),
                    );
                    let ok = !key.trim().is_empty() && !self.waiting;
                    ui.horizontal(|ui| {
                        if ui
                            .add_enabled(ok, egui::Button::new("Enregistrer"))
                            .clicked()
                        {
                            let value = self.key.take().unwrap();
                            self.go = true;
                            self.send(Job::GoKey(value));
                        }
                        if ui.button("Annuler").clicked() {
                            self.key = None
                        }
                    });
                }
                if self.login.is_some() {
                    ui.label("Suivez les instructions OpenCode. Dans le navigateur, choisissez l’espace abonné à Go. Le catalogue se rechargera.");
                }
                ui.hyperlink_to("Console OpenCode", "https://opencode.ai/auth");
                ui.separator();
                ui.add(
                    TextEdit::singleline(&mut self.filter)
                        .hint_text("Modèle ou fournisseur…")
                        .desired_width(f32::INFINITY),
                );
                let q = self.filter.to_lowercase();
                let mut auth = None;
                if locked
                    && !self.waiting
                    && !items(&self.cat["models"])
                        .iter()
                        .any(|m| m.as_str().unwrap_or("").starts_with("opencode-go/"))
                {
                    ui.small("Aucun modèle Go détecté. Vérifiez l’espace choisi et son abonnement. Les modèles opencode/ peuvent être facturés séparément.");
                }
                ScrollArea::vertical()
                    .id_salt("models")
                    .max_height(ui.available_height() * 0.49)
                    .show(ui, |ui| {
                        ui.small(format!(
                            "MODÈLES   /   {}",
                            if locked {
                                self.go_count()
                            } else {
                                items(&self.cat["models"]).len()
                            }
                        ));
                        for m in items(&self.cat["models"])
                            .iter()
                            .filter_map(V::as_str)
                            .filter(|m| {
                                (!locked || m.starts_with("opencode-go/"))
                                    && m.to_lowercase().contains(&q)
                            })
                        {
                            if ui.selectable_label(self.model == m, m).clicked() {
                                self.model = m.into();
                                self.variant = if self.settings.concise_variants {
                                    eco::economical(&self.cat["variants"][m]).into()
                                } else {
                                    String::new()
                                }
                            }
                        }
                    });
                ui.separator();
                ui.small(format!(
                    "FOURNISSEURS   /   {}",
                    items(&self.cat["providers"]).len()
                ));
                ScrollArea::vertical()
                    .id_salt("connections")
                    .show(ui, |ui| {
                        for p in items(&self.cat["providers"]) {
                            let id = s(p, "id");
                            let name = s(p, "name");
                            if !(name.to_lowercase().contains(q.trim_end_matches('/'))
                                || id.contains(q.trim_end_matches('/')))
                            {
                                continue;
                            }
                            ui.horizontal(|ui| {
                                if ui
                                    .add_enabled(
                                        can_connect,
                                        egui::Button::new(if p["connected"] == true {
                                            "Gérer"
                                        } else {
                                            "+  Lier"
                                        }),
                                    )
                                    .clicked()
                                {
                                    auth = Some(id.to_string())
                                }
                                if ui.selectable_label(false, name).on_hover_text(id).clicked() {
                                    self.filter = format!("{id}/")
                                }
                            });
                        }
                    });
                if let Some(id) = auth {
                    self.connect(&id)
                }
            }
            1 => {
                ui.heading("Second cerveau");
                ui.small("Notes locales du projet. Les extraits retenus seront envoyés au modèle choisi.");
                ui.checkbox(&mut self.recall, "Joindre les notes pertinentes");
                ui.add(egui::Slider::new(&mut self.budget, 32..=1024).text("jetons max."));
                ui.add(
                    TextEdit::multiline(&mut self.note)
                        .hint_text("Décision, convention, préférence…")
                        .desired_rows(4)
                        .char_limit(4096),
                );
                if ui.button("Enregistrer la note").clicked() {
                    match self.db.add(&self.dir, &self.note) {
                        Ok(()) => {
                            self.note.clear();
                            self.reload()
                        }
                        Err(e) => self.error = e.to_string(),
                    }
                }
                ui.separator();
                let mut del = None;
                ScrollArea::vertical().id_salt("notes").show(ui, |ui| {
                    for (id, body) in &self.notes {
                        ui.label(body);
                        if ui.small_button("Oublier").clicked() {
                            del = Some(*id)
                        }
                        ui.separator();
                    }
                });
                if let Some(id) = del {
                    if let Err(e) = self.db.remove(&self.dir, id) {
                        self.error = e.to_string()
                    }
                    self.reload()
                }
            }
            3 => self.files_ui(ui),
            _ => {
                ui.heading("Sous-agents");
                ScrollArea::vertical().show(ui, |ui| {
                    let children = items(&self.snap["children"]);
                    if children.is_empty() {
                        ui.small("Aucun sous-agent dans cette session.");
                    }
                    for child in children {
                        ui.label(s(child, "title"));
                        ui.small(s(child, "agent"));
                        ui.separator();
                    }
                });
            }
        }
    }
}

impl App {
    fn composer(&mut self, ui: &mut Ui) {
        if !self.voice.notice.is_empty() {
            ui.horizontal_wrapped(|ui| {
                ui.label(&self.voice.notice);
                if ui.small_button("Fermer").clicked() {
                    self.voice.notice.clear()
                }
            });
        }
        ui.horizontal_wrapped(|ui| {
            if ui
                .add_enabled(!self.pending, egui::Button::new("+ Fichier"))
                .clicked()
                && let Some(p) = rfd::FileDialog::new().pick_file()
            {
                self.eco.attach(Some(&p));
                self.file = Some(p)
            }
            if let Some(path) = &self.file {
                ui.scope(|ui| {
                    effects::entrance(ui, "file-chip", self.motion, 2);
                    ui.small(path.display().to_string());
                });
                if ui.small_button("Retirer").clicked() {
                    self.file = None;
                    self.eco.attach(None);
                }
            }
            ui.add_enabled_ui(!self.pending, |ui| {
                self.voice
                    .ui(ui, skin::THEMES[self.theme].c[11], self.motion)
            });
            if ui
                .small_button("Aperçu")
                .on_hover_text("Voir le texte avant envoi")
                .clicked()
            {
                self.eco.preview = true
            }
            ui.checkbox(&mut self.brief, "Réponse courte")
                .on_hover_text("Demander une réponse concise. Le modèle décide de sa longueur.");
        });
        let resp = ui.add_enabled(
            !self.pending,
            TextEdit::multiline(&mut self.draft)
                .id(egui::Id::new("compose-draft"))
                .frame(false)
                .desired_rows(if self.terminal.visible { 2 } else { 3 })
                .desired_width(f32::INFINITY)
                .hint_text("Écrire à Lutin…    Ctrl + Entrée pour envoyer"),
        );
        if self.settings.focus {
            resp.request_focus();
            self.settings.focus = false
        }
        self.options(ui);
        let (tokens, allowed) = self.prepared();
        let blocked = self.go_locked() && !self.model.starts_with("opencode-go/");
        if blocked && !self.model.is_empty() {
            ui.small("Envoi bloqué · sélectionnez un modèle Go ou décochez Go uniquement.");
        }
        let can = !blocked
            && allowed
            && !self.active()
            && !self.voice.busy()
            && !self.waiting
            && self.login.is_none()
            && !self.draft.trim().is_empty()
            && items(&self.cat["models"])
                .iter()
                .any(|m| m.as_str() == Some(&self.model));
        let mut submit = can
            && resp.has_focus()
            && ui.input(|i| i.modifiers.ctrl && i.key_pressed(egui::Key::Enter));
        ui.horizontal_wrapped(|ui| {
            if ui
                .add_enabled(
                    can,
                    egui::Button::new(
                        RichText::new("Envoyer")
                            .color(skin::THEMES[self.theme].c[12])
                            .strong(),
                    )
                    .fill(skin::THEMES[self.theme].c[11]),
                )
                .clicked()
            {
                submit = true
            }
            if ui
                .button(if self.model.is_empty() {
                    "Choisir un modèle"
                } else {
                    &self.model
                })
                .clicked()
            {
                self.tab = 0;
                self.inspector = true;
                self.filter.clear()
            }
            let variants=items(&self.cat["variants"][&self.model]);
            if !variants.is_empty(){
                egui::ComboBox::from_id_salt("reasoning").width(80.).selected_text(if self.variant.is_empty(){"Défaut"}else{&self.variant}).show_ui(ui,|ui|{
                  ui.selectable_value(&mut self.variant,String::new(),"Défaut");
                  for v in variants.iter().filter_map(V::as_str){ui.selectable_value(&mut self.variant,v.into(),v);}
                }).response.on_hover_text("Variante du modèle. Un effort réduit peut diminuer les jetons de réflexion.");
            }
            ui.small(format!("~{tokens} jetons · hors historique")).on_hover_text("Estimation o200k_base du texte, des notes et du fichier texte indexé. Hors outils et instructions du moteur.");
            if !self.id.is_empty() {
                if ui
                    .add_enabled(!self.waiting, egui::Button::new("Arrêter"))
                    .clicked()
                {
                    self.send(Job::Action("interrupt".into(), json!({})))
                }
                if ui
                    .add_enabled(
                        !self.waiting && !self.active(),
                        egui::Button::new("Compacter"),
                    )
                    .on_hover_text("Résumer le contexte avec OpenCode. Peut consommer des jetons.")
                    .clicked()
                {
                    self.send(Job::Action("compact".into(), json!({})))
                }
            }
        });
        if submit && !self.waiting && (!self.go_locked() || self.model.starts_with("opencode-go/"))
        {
            self.send_prepared()
        }
    }
    fn thread(&mut self, ui: &mut Ui) {
        let mut job = None;
        let scroll = ScrollArea::vertical()
            .id_salt(("chat", &self.id))
            .stick_to_bottom(true)
            .auto_shrink([false, false])
            .show(ui, |ui| {
                self.draw_messages(ui, &mut job);
                if std::mem::take(&mut self.jump) {
                    ui.scroll_to_cursor(Some(egui::Align::BOTTOM));
                }
            });
        if scroll.content_size.y - scroll.inner_rect.height() - scroll.state.offset.y > 48. {
            egui::Area::new(egui::Id::new("thread-jump"))
                .pivot(egui::Align2::CENTER_BOTTOM)
                .fixed_pos(scroll.inner_rect.center_bottom() - egui::vec2(0., 12.))
                .movable(false)
                .show(ui.ctx(), |ui| {
                    effects::entrance(ui, "rise", self.motion, 3);
                    if ui
                        .button(if self.active() {
                            "↓   Suivre la réponse"
                        } else {
                            "↓   Dernier message"
                        })
                        .clicked()
                    {
                        self.jump = true;
                    }
                });
        }
        if let Some(j) = job {
            self.send(j)
        }
    }
    fn draw_messages(&mut self, ui: &mut Ui, job: &mut Option<Job>) {
        for msg in items(&self.snap["messages"]) {
            ui.push_id(s(msg, "id"), |ui| {
                effects::entrance(ui, "message", self.motion, 3);
                ui.add_space(7.);
                match s(msg, "type") {
                    "user" => {
                        egui::Frame::group(ui.style())
                            .fill(skin::THEMES[self.theme].c[2])
                            .show(ui, |ui| {
                                ui.colored_label(skin::THEMES[self.theme].c[13], "Vous");
                                ui.label(s(msg, "text"));
                                for f in items(&msg["files"]) {
                                    ui.small(s(f, "name"));
                                }
                            });
                    }
                    "assistant" => {
                        ui.horizontal(|ui| {
                            let key = s(msg, "id");
                            let playing = self.speaker.current == key;
                            skin::THEMES[self.theme].draw_sprite(
                                ui,
                                if playing { 2 } else { 0 },
                                1.5,
                                playing && self.motion,
                                playing,
                            );
                            if playing {
                                effects::voice(ui, skin::THEMES[self.theme].c[11], self.motion)
                            }
                            if items(&msg["content"]).iter().any(|v| v["type"] == "text")
                                && ui
                                    .add_enabled(
                                        !self.voice.busy(),
                                        egui::Button::new(if playing {
                                            "Arrêter"
                                        } else {
                                            "Lire"
                                        }),
                                    )
                                    .clicked()
                            {
                                self.speaker.toggle(key, speech::text(msg));
                            }
                            ui.colored_label(
                                skin::THEMES[self.theme].c[11],
                                s(&msg["model"], "id"),
                            );
                        });
                        for p in items(&msg["content"]) {
                            match s(p, "type") {
                                "text" => {
                                    ui.label(s(p, "text"));
                                }
                                "tool" => {
                                    ui.push_id(s(p, "id"), |ui| {
                                        ui.collapsing(
                                            format!(
                                                "{}    ·    {}",
                                                s(p, "name"),
                                                s(&p["state"], "status")
                                            ),
                                            |ui| {
                                                ui.monospace(
                                                    serde_json::to_string_pretty(&p["state"])
                                                        .unwrap_or_default()
                                                        .chars()
                                                        .take(5000)
                                                        .collect::<String>(),
                                                );
                                            },
                                        );
                                    });
                                }
                                _ => {}
                            }
                        }
                        if !msg["error"].is_null() {
                            ui.colored_label(Color32::LIGHT_RED, s(&msg["error"], "message"));
                        }
                    }
                    "compaction" => {
                        ui.small("Contexte compacté");
                    }
                    _ => {}
                }
            });
        }
        for p in items(&self.snap["permissions"]) {
            ui.separator();
            ui.colored_label(
                skin::THEMES[self.theme].c[11],
                format!("Autorisation · {}", s(p, "action")),
            );
            ui.label(s(p, "message"));
            for resource in items(&p["resources"]) {
                ui.monospace(resource.as_str().unwrap_or_default());
            }
            ui.horizontal(|ui| {
                for (label, decision) in [("Autoriser une fois", "once"), ("Refuser", "reject")] {
                    if ui
                        .add_enabled(!self.waiting, egui::Button::new(label))
                        .clicked()
                    {
                        *job = Some(Job::Action(
                            format!("permission/{}/reply", s(p, "id")),
                            json!({"decision":decision,"message":null}),
                        ))
                    }
                }
            });
        }
        for f in items(&self.snap["forms"]) {
            ui.separator();
            ui.heading(s(f, "title"));
            let id = s(f, "id");
            let a = &mut self.answers[id];
            if a.is_null() {
                *a = json!({})
            }
            for field in items(&f["fields"]) {
                let key = s(field, "key");
                ui.label(s(field, "title"));
                ui.small(s(field, "description"));
                let value = &mut a[key];
                if value.is_null() {
                    *value = field["default"].clone()
                }
                match s(field, "type") {
                    "boolean" => {
                        let mut b = value.as_bool().unwrap_or(false);
                        ui.checkbox(&mut b, "Oui");
                        *value = json!(b)
                    }
                    "multiselect" => {
                        let mut selected = items(value).to_vec();
                        for opt in items(&field["options"]) {
                            let v = &opt["value"];
                            let mut b = selected.contains(v);
                            if ui.checkbox(&mut b, s(opt, "label")).changed() {
                                selected.retain(|x| x != v);
                                if b {
                                    selected.push(v.clone())
                                }
                            }
                        }
                        *value = json!(selected)
                    }
                    "number" | "integer" => {
                        let mut n = value.as_f64().unwrap_or(0.);
                        ui.add(egui::DragValue::new(&mut n));
                        *value = if field["type"] == "integer" {
                            json!(n as i64)
                        } else {
                            json!(n)
                        }
                    }
                    "external" => {
                        ui.label(s(field, "url"));
                    }
                    _ => {
                        let mut text = value.as_str().unwrap_or_default().to_owned();
                        for opt in items(&field["options"]) {
                            ui.selectable_value(
                                &mut text,
                                s(opt, "value").to_string(),
                                s(opt, "label"),
                            );
                        }
                        if items(&field["options"]).is_empty() || field["custom"] == true {
                            ui.text_edit_singleline(&mut text);
                        }
                        *value = json!(text)
                    }
                }
            }
            if ui
                .add_enabled(!self.waiting, egui::Button::new("Répondre"))
                .clicked()
            {
                *job = Some(Job::Action(format!("form/{id}/reply"), json!({"answer":a})))
            }
        }
    }
}
impl eframe::App for App {
    fn on_exit(&mut self, _: Option<&eframe::glow::Context>) {
        self.updates.install_on_exit()
    }
    fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        self.updates.tick();
        self.render(ctx);
        self.save_prefs();
    }
}
