use super::*;
use egui::{Context, Key, Modifiers, vec2};
use engine::{Result, Server};
pub const NAMES: [&str; 12] = [
    "Apparence",
    "Le lutin",
    "Voix",
    "Serveur OpenCode",
    "Modèles et fournisseurs",
    "Agents, commandes, compétences",
    "Serveurs MCP",
    "Autorisations",
    "Configuration OpenCode",
    "Raccourcis clavier",
    "À propos",
    "Économie de jetons",
];
const MOODS: [&str; 8] = [
    "Repos",
    "Réflexion",
    "Écriture",
    "Travail",
    "Attente",
    "Erreur",
    "Joie",
    "Sommeil",
];
const COMMANDS: [(&str, &str, Key, bool); 16] = [
    ("Nouvelle session", "Ctrl + N", Key::N, false),
    ("Écrire un message", "Ctrl + L", Key::L, false),
    ("Dicter ou transcrire", "Ctrl + Maj + M", Key::M, true),
    ("Lire ou arrêter", "Ctrl + Maj + S", Key::S, true),
    ("Palette de commandes", "Ctrl + K", Key::K, false),
    ("Ouvrir un dossier", "Ctrl + O", Key::O, false),
    ("Conversations", "Ctrl + 1", Key::Num1, false),
    ("Tableau de bord", "Ctrl + 2", Key::Num2, false),
    ("Réglages", "Ctrl + ,", Key::Comma, false),
    ("Volet des sessions", "Ctrl + B", Key::B, false),
    ("Thème suivant", "Ctrl + Maj + L", Key::L, true),
    ("Atelier", "Ctrl + J", Key::J, false),
    ("Modifications", "Ctrl + Maj + D", Key::D, true),
    ("Fichiers", "Ctrl + Maj + E", Key::E, true),
    ("Terminal", "Ctrl + Maj + T", Key::T, true),
    ("Mémoire", "Ctrl + Maj + B", Key::B, true),
];
pub enum Change {
    Shell(Option<String>),
    Permission(String, Option<(String, String)>),
    Mcp(String, String, V),
    Forget(String),
    Restart,
    RemoveVoice,
}
fn segment(id: &str) -> Result<String> {
    if id.trim().is_empty() || matches!(id, "." | "..") || id.contains(['\\', '/']) {
        return Err("Nom invalide.".into());
    }
    Ok(url::form_urlencoded::byte_serialize(id.as_bytes())
        .collect::<String>()
        .replace('+', "%20"))
}
impl Change {
    pub fn execute(self, server: &Server) -> Result<()> {
        match self {
            Self::Shell(shell) => {
                server.request(
                    "PATCH",
                    "/experimental/config",
                    Some(json!({"shell":shell})),
                )?;
            }
            Self::Permission(id, pair) => {
                let path = format!("/permission/saved/{}", segment(&id)?);
                if let Some((action, resource)) = pair {
                    server.request(
                        "PATCH",
                        &path,
                        Some(json!({"action":action,"resource":resource})),
                    )?;
                } else {
                    server.request("DELETE", &path, None)?;
                }
            }
            Self::Forget(id) => {
                server.request("DELETE", &format!("/credential/{}", segment(&id)?), None)?;
            }
            Self::Mcp(name, op, config) => {
                let path = format!("/experimental/mcp/{}", segment(&name)?);
                match op.as_str() {
                    "connect" | "disconnect" => {
                        server.post(&format!("{path}/{op}"), json!({}))?;
                    }
                    "remove" => {
                        server.request("DELETE", &path, None)?;
                    }
                    "add" => {
                        server.request("PUT", &path, Some(json!({"config":config})))?;
                    }
                    _ => return Err("Action MCP inconnue.".into()),
                }
            }
            _ => return Err("Action locale.".into()),
        }
        Ok(())
    }
}
fn projection(v: &V, keys: &[&str]) -> V {
    let mut out = json!({});
    for key in keys {
        if let Some(value) = v.get(key) {
            out[*key] = value.clone()
        }
    }
    out
}
pub fn fetch(server: &Server, index: usize) -> Result<V> {
    let result = match index {
        3 => {
            let mut info = projection(
                &server.get("/info")?,
                &["version", "pid", "hostname", "capabilities"],
            );
            info["exe"] = json!(engine::exe()?.display().to_string());
            info
        }
        4 => {
            let mut models = server.get("/model")?;
            for m in models.as_array_mut().into_iter().flatten() {
                *m = projection(
                    m,
                    &["name", "id", "providerID", "enabled", "status", "limit"],
                )
            }
            let mut connections = server.get("/integration")?;
            for p in connections.as_array_mut().into_iter().flatten() {
                *p = projection(p, &["name", "id", "connections"]);
                for c in p["connections"].as_array_mut().into_iter().flatten() {
                    *c = projection(c, &["id", "name", "label", "type", "method"])
                }
            }
            let default = server.get("/model/default")?;
            json!({"models":models,"default":projection(&default,&["id","providerID","name"]),"connections":connections,"providers":server.get("/provider")?.as_array().into_iter().flatten().map(|p|projection(p,&["name","id","activation"])).collect::<Vec<_>>()})
        }
        5 => {
            let mut data = json!({});
            for path in ["agent", "command", "skill"] {
                let entries = server.get(&format!("/{path}"))?;
                data[path] = V::Array(
                    items(&entries)
                        .iter()
                        .map(|e| {
                            projection(
                                e,
                                &[
                                    "name",
                                    "id",
                                    "description",
                                    "mode",
                                    "path",
                                    "hidden",
                                    "builtin",
                                ],
                            )
                        })
                        .collect(),
                );
            }
            data
        }
        6 => server.get("/mcp")?,
        7 => server.get("/permission/saved")?,
        8 => {
            let mut sources = server.get("/config")?;
            for doc in sources.as_array_mut().into_iter().flatten() {
                let info = projection(
                    &doc["info"],
                    &["shell", "default_agent", "model", "permissions"],
                );
                *doc = projection(doc, &["path", "type"]);
                doc["info"] = info;
            }
            json!({"sources":sources,"shells":server.get("/config/shell")?})
        }
        _ => V::Null,
    };
    Ok(result)
}
#[derive(Default)]
pub struct Settings {
    pub open: bool,
    pub page: usize,
    pub data: V,
    pub refresh: bool,
    search: String,
    mood: usize,
    parade: Option<Instant>,
    confirm: Option<(String, Change)>,
    edit: Option<(String, String, String)>,
    name: String,
    config: String,
    palette: bool,
    query: String,
    pub hide_left: bool,
    pub focus: bool,
    pub saved: V,
    pub no_repeat: bool,
    pub concise_variants: bool,
    pub budget: usize,
    pub child_queue: std::collections::VecDeque<String>,
}
impl Settings {
    pub fn page(&mut self, n: usize) {
        self.page = n;
        self.open = true;
        self.search.clear();
        self.edit = None;
        self.confirm = None;
        self.data = V::Null;
        self.refresh = (3..=8).contains(&n);
    }
    fn ask(&mut self, text: String, change: Change) {
        self.confirm = Some((text, change))
    }
}
impl App {
    pub fn load_prefs(&mut self) {
        let v = self.db.prefs().unwrap_or_default();
        let flag = |name: &str, d| v[name].as_bool().unwrap_or(d);
        let number =
            |name: &str, d, min, max| v[name].as_u64().unwrap_or(d).clamp(min, max) as usize;
        self.go_only = v["goOnly"].as_bool();
        self.updates.enabled = flag("autoUpdate", true);
        self.motion = flag("motion", true);
        self.asleep = flag("asleep", false);
        self.brief = flag("brief", true);
        self.voice.auto = flag("dictationAuto", false);
        self.speaker.opts = serde_json::from_value(v["speech"].clone()).unwrap_or_default();
        self.budget = number("memory", 160, 32, 1024);
        self.eco.limit = number("file", 512, 128, 2048);
        self.settings.no_repeat = flag("dedup", true);
        self.settings.concise_variants = flag("low", true);
        self.settings.budget = number("budget", 1024, 256, 8192);
        self.settings.saved = self.prefs();
    }
    fn prefs(&self) -> V {
        json!({"goOnly":self.go_only,"autoUpdate":self.updates.enabled,"motion":self.motion,"asleep":self.asleep,"brief":self.brief,"dictationAuto":self.voice.auto,"speech":self.speaker.opts,"memory":self.budget,"file":self.eco.limit,"dedup":self.settings.no_repeat,"low":self.settings.concise_variants,"budget":self.settings.budget})
    }
    pub fn save_prefs(&mut self) {
        let v = self.prefs();
        if self.settings.saved != v {
            if let Err(e) = self.db.save(&v) {
                self.error = e.to_string()
            } else {
                self.settings.saved = v
            }
        }
    }
    fn theme_switch(&mut self, ctx: &Context, n: usize) {
        self.theme = n;
        skin::THEMES[n].apply(ctx);
        let _ = std::fs::write(self.root.join("theme"), n.to_string());
    }
    pub fn command(&mut self, id: usize, ctx: &Context) {
        if self.voice.busy() && !matches!(id, 2 | 3) {
            return;
        }
        if matches!(id,0..=2|5..=7|11..=15) {
            self.settings.open = false;
            self.dash.visible = false
        }
        match id {
            0 => self.send(Job::Open(String::new())),
            1 => self.settings.focus = true,
            2 => {
                self.speaker.stop();
                if !self.pending {
                    self.voice.toggle()
                }
            }
            3 => {
                if !self.speaker.current.is_empty() {
                    self.speaker.stop()
                } else if !self.voice.busy()
                    && let Some((key, body)) = speech::answer(&self.snap["messages"])
                {
                    self.speaker.toggle(&key, body)
                }
            }
            4 => {
                self.settings.palette = !self.settings.palette;
                self.settings.query.clear()
            }
            5 if !self.active() && !self.waiting && self.login.is_none() => self.pick(),
            7 => self.dash.toggle(),
            8 => {
                if self.settings.open {
                    self.settings.open = false
                } else {
                    self.settings.page(self.settings.page)
                }
            }
            9 => self.settings.hide_left = !self.settings.hide_left,
            10 => self.theme_switch(ctx, (self.theme + 1) % 6),
            11 => self.inspector = !self.inspector,
            12 | 13 => {
                self.tab = 3;
                self.files.changes = id == 12;
                self.inspector = true
            }
            14 => self.terminal.toggle(&self.dir, ctx),
            15 => {
                self.tab = 1;
                self.inspector = true
            }
            _ => {}
        }
    }
    pub fn hotkeys(&mut self, ctx: &Context) {
        self.speaker.update();
        if self.voice.busy() && !self.speaker.current.is_empty() {
            self.speaker.stop()
        }
        if ctx.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Escape)) {
            if !self.speaker.current.is_empty() {
                self.speaker.stop()
            } else if self.settings.palette {
                self.settings.palette = false
            } else if self.settings.confirm.is_some() {
                self.settings.confirm = None
            } else if !self.voice.busy() {
                self.settings.open = false
            }
        }
        for (i, (_, _, key, shift)) in COMMANDS.iter().enumerate() {
            let mods = Modifiers {
                ctrl: true,
                shift: *shift,
                ..Default::default()
            };
            if ctx.input_mut(|s| s.consume_key(mods, *key)) {
                self.command(i, ctx);
                break;
            }
        }
        if self.settings.palette {
            let mut action = None;
            let mut page = None;
            egui::Window::new("Palette de commandes")
                .anchor(egui::Align2::CENTER_TOP, [0., 70.])
                .default_width(480.)
                .collapsible(false)
                .open(&mut self.settings.palette)
                .show(ctx, |ui| {
                    effects::entrance(ui, "palette", self.motion, 0);
                    let resp = ui.add(
                        TextEdit::singleline(&mut self.settings.query)
                            .desired_width(f32::INFINITY)
                            .hint_text("Rechercher une commande ou un réglage…"),
                    );
                    resp.request_focus();
                    let q = self.settings.query.to_lowercase();
                    let enter = ui.input(|i| i.key_pressed(Key::Enter));
                    ScrollArea::vertical().max_height(380.).show(ui, |ui| {
                        for (i, (label, keys, _, _)) in COMMANDS.iter().enumerate() {
                            if i != 4
                                && label.to_lowercase().contains(&q)
                                && (ui
                                    .selectable_label(false, format!("{label}    ·    {keys}"))
                                    .clicked()
                                    || enter && action.is_none())
                            {
                                action = Some(i)
                            }
                        }
                        for (i, label) in NAMES.iter().enumerate() {
                            if label.to_lowercase().contains(&q)
                                && (ui
                                    .selectable_label(false, format!("Réglages   /   {label}"))
                                    .clicked()
                                    || enter && action.is_none() && page.is_none())
                            {
                                page = Some(i)
                            }
                        }
                    });
                });
            if let Some(i) = action {
                self.settings.palette = false;
                self.command(i, ctx)
            } else if let Some(i) = page {
                self.settings.palette = false;
                self.settings.page(i)
            }
        }
        if !self.waiting
            && self.speaker.opts.auto
            && self.speaker.opts.children
            && !self.voice.busy()
            && let Some(id) = self.settings.child_queue.pop_front()
        {
            self.send(Job::Child(id))
        }
    }
    pub fn settings_view(&mut self, ctx: &Context) {
        let theme = skin::THEMES[self.theme];
        let c = theme.c;
        if self.settings.refresh && !self.waiting {
            self.settings.refresh = false;
            self.send(Job::Settings(self.settings.page, None))
        }
        egui::SidePanel::left("settings-list")
            .exact_width(244.)
            .show(ctx, |ui| {
                ui.add_space(16.);
                ui.label(RichText::new("RÉGLAGES").monospace().color(c[11]));
                ui.separator();
                ScrollArea::vertical().show(ui, |ui| {
                    for (i, name) in NAMES.iter().enumerate() {
                        if ui
                            .selectable_label(self.settings.page == i, *name)
                            .clicked()
                        {
                            self.settings.page(i)
                        }
                    }
                    ui.separator();
                    if ui.button("Retour aux conversations").clicked() {
                        self.command(6, ctx)
                    }
                });
            });
        egui::CentralPanel::default().frame(egui::Frame::new().fill(c[0]).inner_margin(24)).show(ctx,|ui|{
 let page=self.settings.page;
 effects::entrance(ui,("settings",page),self.motion,0);
 ui.horizontal(|ui|{
 ui.label(RichText::new(NAMES[page]).font(skin::font("bold",25.)));
 if (3..=8).contains(&page)&&ui.add_enabled(!self.waiting,egui::Button::new("Actualiser")).clicked(){self.settings.refresh=true}
 if self.waiting{theme.scan(ui,self.motion)}
 });
 ui.small(&self.dir);ui.separator();
 if !self.error.is_empty(){ui.colored_label(c[15],&self.error);}
 if matches!(page,4..=7){ui.add(TextEdit::singleline(&mut self.settings.search).hint_text("Filtrer…").desired_width(330.));}
 ScrollArea::vertical().id_salt(("settings-page",page)).show(ui,|ui|{
 ui.set_max_width(920.);
 match page{
 0|1=>self.look(ui,page),
 2=>self.voice_settings(ui),
 3..=8=>self.backend_settings(ui,page),
 9=>{egui::Grid::new("keys").striped(true).spacing(vec2(48.,12.)).show(ui,|ui|{
 for (name,key,_,_)in COMMANDS{ui.label(name);ui.monospace(key);ui.end_row();}
 for (name,key)in [("Envoyer","Ctrl + Entrée"),("Arrêter la lecture","Échap"),("Quitter le clavier du terminal","Maj + Échap")]{ui.label(name);ui.monospace(key);ui.end_row();}
 });}
 10=>{if theme.sprite(ui,self.mood(),7.,self.motion).clicked(){self.hello=Some(Instant::now())}
 ui.label(RichText::new(concat!("Lutin Studio   ",env!("CARGO_PKG_VERSION"))).font(skin::font("pixel",28.)));
 ui.label("Client Windows natif · Rust, egui, OpenCode, Whisper et voix Windows");
 ui.hyperlink_to("Code source et licence MIT","https://github.com/haiku0680-svg/Lutin");
 ui.hyperlink_to("Versions et mises à jour","https://github.com/haiku0680-svg/Lutin/releases");
 ui.label("Bricolage Grotesque   /   Pixelify Sans   /   JetBrains Mono");self.updates.ui(ui);}
 _=>{ui.heading("Préparation locale des messages");ui.checkbox(&mut self.brief,"Demander une réponse courte");
 ui.checkbox(&mut self.settings.concise_variants,"Préférer low ou minimal à la sélection d’un modèle");
 ui.checkbox(&mut self.settings.no_repeat,"Omettre les extraits identiques déjà présents dans le contexte récent");
 ui.add(egui::Slider::new(&mut self.settings.budget,256..=8192).text("Budget des ajouts"));
 ui.add(egui::Slider::new(&mut self.eco.limit,128..=2048).text("Plafond des extraits"));
 ui.add(egui::Slider::new(&mut self.budget,32..=1024).text("Plafond de mémoire"));
 ui.small("Le budget partagé porte sur les extraits et les notes. Votre demande, les fichiers entiers et les appels d’outils ne sont pas tronqués. Les valeurs sont estimées avec o200k_base.");
 ui.separator();ui.label("Le rappel des notes se règle par projet dans Mémoire. Il reste désactivé au démarrage.");
 }
 }
 });
 });
        if let Some((title, _)) = &self.settings.confirm {
            let mut cancel = false;
            let mut apply = false;
            egui::Modal::new(egui::Id::new("apply-setting")).show(ctx, |ui| {
                ui.set_max_width(450.);
                ui.heading("Confirmer cette modification");
                ui.label(title);
                ui.horizontal(|ui| {
                    cancel = ui.button("Annuler").clicked();
                    apply = ui
                        .add_enabled(!self.waiting, egui::Button::new("Confirmer"))
                        .clicked();
                });
            });
            if cancel {
                self.settings.confirm = None
            }
            if apply && let Some((_, change)) = self.settings.confirm.take() {
                match change {
                    Change::Restart => {
                        self.restart();
                        self.settings.refresh = true
                    }
                    Change::RemoveVoice => {
                        if let Err(e) = self.voice.remove() {
                            self.error = e
                        }
                    }
                    _ => {
                        self.send(Job::Settings(self.settings.page, Some(change)));
                        self.settings.edit = None;
                        self.settings.config.clear()
                    }
                }
            }
        }
    }
    fn look(&mut self, ui: &mut Ui, page: usize) {
        let theme = skin::THEMES[self.theme];
        if page == 1 {
            if let Some(start) = self.settings.parade {
                self.settings.mood = (start.elapsed().as_millis() / 2400 % 8) as usize;
                ui.ctx().request_repaint_after(Duration::from_millis(100));
            }
            ui.horizontal(|ui| {
                theme.sprite(ui, self.settings.mood, 8., self.motion);
                ui.vertical(|ui| {
                    ui.heading(MOODS[self.settings.mood]);
                    effects::scanner(ui, theme.c, self.settings.mood, self.motion);
                    if ui
                        .button(if self.settings.parade.is_some() {
                            "Arrêter"
                        } else {
                            "Défilé"
                        })
                        .clicked()
                    {
                        self.settings.parade = if self.settings.parade.is_some() {
                            None
                        } else {
                            Some(Instant::now())
                        }
                    }
                    ui.small("8 humeurs   ·   15 × 15 pixels   ·   8 images par seconde");
                });
            });
            ui.horizontal_wrapped(|ui| {
                for (i, name) in MOODS.iter().enumerate() {
                    if ui
                        .selectable_value(&mut self.settings.mood, i, *name)
                        .clicked()
                    {
                        self.settings.parade = None
                    }
                }
            });
            ui.separator();
            ui.heading("Garde-robe");
        } else {
            ui.checkbox(&mut self.motion, "Animations");
            ui.checkbox(&mut self.asleep, "Lutin endormi au repos");
            ui.heading("Thème");
        }
        egui::Grid::new("themes")
            .spacing(vec2(14., 12.))
            .show(ui, |ui| {
                for (i, t) in skin::THEMES.iter().enumerate() {
                    egui::Frame::new()
                        .fill(t.c[1])
                        .inner_margin(14)
                        .stroke(egui::Stroke::new(
                            1_f32,
                            t.c[if self.theme == i { 11 } else { 7 }],
                        ))
                        .show(ui, |ui| {
                            ui.set_width(152.);
                            ui.vertical_centered(|ui| {
                                let icon = t.sprite(ui, self.settings.mood, 4., self.motion);
                                if ui
                                    .button(
                                        RichText::new(t.name)
                                            .color(t.c[11])
                                            .background_color(t.c[1]),
                                    )
                                    .clicked()
                                    || icon.clicked()
                                {
                                    self.theme_switch(ui.ctx(), i)
                                }
                            });
                        });
                    if i % 3 == 2 {
                        ui.end_row()
                    }
                }
            });
        if page == 0 {
            ui.heading("Le sens des couleurs");
            ui.horizontal_wrapped(|ui| {
                for (i, name) in [
                    "Réussite",
                    "Attention",
                    "Erreur",
                    "Information",
                    "Réflexion",
                ]
                .iter()
                .enumerate()
                {
                    ui.colored_label(theme.c[13 + i], format!("■ {name}"));
                }
            });
        }
    }
    fn voice_settings(&mut self, ui: &mut Ui) {
        let t = skin::THEMES[self.theme];
        let sp = &mut self.speaker;
        ui.heading("Lecture automatique");
        ui.checkbox(
            &mut sp.opts.auto,
            "Lire les réponses finales de la conversation ouverte",
        );
        ui.add_enabled_ui(sp.opts.auto, |ui| {
            ui.checkbox(
                &mut sp.opts.children,
                "Inclure les réponses finales des sous-agents",
            );
        });
        ui.small("Ctrl + Maj + S lit la dernière réponse. Échap ou l’envoi d’un message arrête la lecture.");
        ui.add_space(12.);
        egui::Frame::new()
            .fill(t.c[1])
            .inner_margin(16)
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    ui.heading(format!("Voix Windows  ·  {}", sp.voices.len()));
                    if !sp.current.is_empty() {
                        effects::voice(ui, t.c[11], self.motion)
                    }
                    if ui
                        .add_enabled(
                            !self.voice.busy(),
                            egui::Button::new(if sp.current.is_empty() {
                                "Essayer"
                            } else {
                                "Arrêter"
                            }),
                        )
                        .clicked()
                    {
                        if sp.current.is_empty() {
                            sp.toggle(
                                "sample",
                                "Bonjour, je suis Lutin. Voici un aperçu de ma voix.".into(),
                            )
                        } else {
                            sp.stop()
                        }
                    }
                });
                if !sp.error.is_empty() {
                    ui.colored_label(t.c[15], &sp.error);
                }
                let selection = sp
                    .voices
                    .iter()
                    .find(|(id, _)| id == &sp.opts.voice)
                    .map_or("Automatique · priorité au français", |(_, v)| v.as_str());
                egui::ComboBox::from_id_salt("voices")
                    .selected_text(selection)
                    .width(340.)
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut sp.opts.voice,
                            String::new(),
                            "Automatique · priorité au français",
                        );
                        for (id, name) in &sp.voices {
                            ui.selectable_value(&mut sp.opts.voice, id.clone(), name);
                        }
                    });
                ui.spacing_mut().slider_width = 285.;
                ui.add(
                    egui::Slider::new(&mut sp.opts.speed, 0.5..=2.)
                        .step_by(0.1)
                        .text("Débit"),
                );
                ui.add(
                    egui::Slider::new(&mut sp.opts.pitch, 0.5..=2.)
                        .step_by(0.1)
                        .text("Hauteur"),
                );
                ui.add(
                    egui::Slider::new(&mut sp.opts.volume, 0.0..=1.)
                        .step_by(0.05)
                        .text("Volume"),
                );
                if ui.button("Réinitialiser la voix").clicked() {
                    sp.opts = speech::Options {
                        auto: sp.opts.auto,
                        children: sp.opts.children,
                        ..Default::default()
                    }
                }
            });
        ui.separator();
        ui.heading("Dictée hors ligne");
        ui.label("Whisper multilingue · les enregistrements restent sur cet ordinateur.");
        self.voice.ui(ui, t.c[11], self.motion);
        if self.voice.ready
            && ui
                .add_enabled(
                    !self.voice.busy(),
                    egui::Button::new("Désinstaller le moteur de dictée"),
                )
                .clicked()
        {
            self.settings.ask(
                "Retirer Whisper et son modèle local ? Ils pourront être téléchargés à nouveau."
                    .into(),
                Change::RemoveVoice,
            )
        }
        if !self.voice.notice.is_empty() {
            ui.label(&self.voice.notice);
        }
    }

    fn backend_settings(&mut self, ui: &mut Ui, page: usize) {
        let data = std::mem::take(&mut self.settings.data);
        let q = self.settings.search.to_lowercase();
        let matches = |v: &str| v.to_lowercase().contains(&q);
        let c = skin::THEMES[self.theme].c;
        let enabled = !self.waiting && self.login.is_none();
        match page {
            3 => {
                ui.heading("Connexion locale");
                ui.label(format!(
                    "OpenCode {}   ·   PID {}",
                    s(&data, "version"),
                    data["pid"]
                ));
                ui.label(s(&data, "exe"));
                ui.small(
                    "Serveur privé sur 127.0.0.1 · port automatique · authentification locale",
                );
                if ui
                    .add_enabled(
                        enabled && !self.active(),
                        egui::Button::new("Redémarrer le serveur"),
                    )
                    .clicked()
                {
                    self.settings.ask(
                        "Redémarrer OpenCode ? Les tâches en cours seront interrompues.".into(),
                        Change::Restart,
                    )
                }
            }
            4 => {
                ui.heading("Modèle par défaut");
                let m = &data["default"];
                ui.label(if s(m, "id").is_empty() {
                    "Aucun modèle par défaut".into()
                } else {
                    format!("{}/{}", s(m, "providerID"), s(m, "id"))
                });
                ui.separator();
                ui.heading("Fournisseurs et comptes");
                for p in items(&data["connections"]) {
                    let id = s(p, "id");
                    let name = s(p, "name");
                    let models = items(&data["models"])
                        .iter()
                        .filter(|v| s(v, "providerID") == id)
                        .collect::<Vec<_>>();
                    if !matches(name) && !matches(id) && !models.iter().any(|m| matches(s(m, "id")))
                    {
                        continue;
                    }
                    ui.push_id(id,|ui|{
 ui.collapsing(format!("{}    ·    {} modèles    ·    {} connexions",name,models.len(),items(&p["connections"]).len()),|ui|{
 if ui.add_enabled(enabled&&!self.active(),egui::Button::new("Connecter un compte")).clicked(){self.connect(id)}
 for conn in items(&p["connections"]){
 ui.horizontal_wrapped(|ui|{
 ui.label(if conn["type"]=="env"{s(conn,"name")}else{s(conn,"label")});
 ui.small(s(conn,"method"));
 if conn["type"]=="credential"&&ui.button("Oublier").clicked(){self.settings.ask(format!("Oublier cette connexion {name} dans le profil OpenCode ?"),Change::Forget(s(conn,"id").into()))}
 });
 }
 for m in models{
 ui.horizontal_wrapped(|ui|{
 ui.colored_label(if m["enabled"]==true{c[13]}else{c[10]},"■");
 ui.monospace(s(m,"id"));ui.small(format!("{}   ·   contexte {}",s(m,"status"),m["limit"]["context"]));
 if m["enabled"]==true&&ui.add_enabled(!self.go_locked()||id=="opencode-go",egui::Button::new("Choisir")).clicked(){
 self.model=format!("{id}/{}",s(m,"id"));self.variant=if self.settings.concise_variants{eco::economical(&self.cat["variants"][&self.model]).into()}else{String::new()};self.command(6,ui.ctx())
 }
 });
 }
 });
 });
                }
            }
            5 => {
                for (key, label) in [
                    ("agent", "Agents"),
                    ("command", "Commandes"),
                    ("skill", "Compétences"),
                ] {
                    ui.heading(format!("{label}  ·  {}", items(&data[key]).len()));
                    for row in items(&data[key]) {
                        if !matches(s(row, "name")) && !matches(s(row, "description")) {
                            continue;
                        }
                        ui.horizontal_wrapped(|ui| {
                            ui.monospace(s(row, "name"));
                            ui.small(s(row, "mode"));
                            if key == "command" && ui.small_button("Insérer").clicked() {
                                self.draft.push_str(&format!("/{} ", s(row, "name")));
                                self.command(1, ui.ctx())
                            }
                            if key == "agent"
                                && !self.id.is_empty()
                                && row["mode"] != "subagent"
                                && ui
                                    .add_enabled(
                                        enabled && !self.active(),
                                        egui::Button::new("Utiliser"),
                                    )
                                    .clicked()
                            {
                                self.send(Job::Action("agent".into(), json!({"agent":row["name"]})))
                            }
                        });
                        ui.label(s(row, "description"));
                        if !s(row, "path").is_empty() {
                            ui.small(s(row, "path"));
                        }
                        ui.separator();
                    }
                }
            }
            6 => {
                ui.label("Les changements MCP s’appliquent au serveur en cours. Un redémarrage rétablit sa configuration.");
                for m in items(&data) {
                    let name = s(m, "name");
                    if !matches(name) {
                        continue;
                    }
                    let status = s(&m["status"], "status");
                    ui.horizontal_wrapped(|ui| {
                        ui.strong(name);
                        ui.colored_label(if status == "connected" { c[13] } else { c[14] }, status);
                        if status == "needs_auth"
                            && ui
                                .add_enabled(enabled, egui::Button::new("Authentifier"))
                                .clicked()
                        {
                            self.connect(s(m, "integrationID"))
                        }
                        for (op, label) in [
                            if status == "connected" {
                                ("disconnect", "Déconnecter")
                            } else {
                                ("connect", "Connecter")
                            },
                            ("remove", "Retirer"),
                        ] {
                            if ui.add_enabled(enabled, egui::Button::new(label)).clicked() {
                                self.settings.ask(
                                    format!("{label} le serveur {name} ?"),
                                    Change::Mcp(name.into(), op.into(), V::Null),
                                )
                            }
                        }
                    });
                    ui.separator();
                }
                ui.heading("Ajouter un serveur");
                ui.add(TextEdit::singleline(&mut self.settings.name).hint_text("Nom unique"));
                ui.horizontal(|ui| {
                    if ui.button("Modèle local").clicked() {
                        self.settings.config =
                            r#"{"type":"local","command":["programme","argument"]}"#.into()
                    }
                    if ui.button("Modèle distant").clicked() {
                        self.settings.config =
                            r#"{"type":"remote","url":"https://example.org/mcp"}"#.into()
                    }
                });
                ui.add(
                    TextEdit::multiline(&mut self.settings.config)
                        .code_editor()
                        .desired_rows(5)
                        .desired_width(f32::INFINITY)
                        .hint_text("Configuration MCP en JSON"),
                );
                ui.small("Le programme ou l’URL sera lancé à la confirmation. N’utilisez que des serveurs de confiance. Ce formulaire n’est pas enregistré.");
                let name = self.settings.name.trim().to_owned();
                if ui
                    .add_enabled(
                        enabled && !name.is_empty(),
                        egui::Button::new("Ajouter et connecter"),
                    )
                    .clicked()
                {
                    let cfg = serde_json::from_str::<V>(&self.settings.config).unwrap_or_default();
                    let valid = match s(&cfg, "type") {
                        "local" => {
                            items(&cfg["command"])
                                .first()
                                .is_some_and(|v| v.as_str().is_some_and(|s| !s.trim().is_empty()))
                                && items(&cfg["command"]).iter().all(V::is_string)
                        }
                        "remote" => url::Url::parse(s(&cfg, "url"))
                            .is_ok_and(|v| matches!(v.scheme(), "http" | "https")),
                        _ => false,
                    };
                    if !valid
                        || segment(&name).is_err()
                        || items(&data).iter().any(|v| s(v, "name") == name)
                    {
                        self.error = "Nom déjà pris ou configuration MCP invalide.".into()
                    } else {
                        self.settings.ask(
                            format!("Démarrer {name} avec la configuration affichée ?"),
                            Change::Mcp(name, "add".into(), cfg),
                        )
                    }
                }
            }
            7 => {
                ui.heading("Toujours autorisé");
                ui.small("Les autorisations mémorisées s’appliquent à ce projet.");
                if items(&data).is_empty() {
                    ui.label("Aucune autorisation enregistrée.");
                }
                for row in items(&data) {
                    let id = s(row, "id");
                    let action = s(row, "action");
                    let pattern = s(row, "resource");
                    if !matches(action) && !matches(pattern) {
                        continue;
                    }
                    ui.horizontal_wrapped(|ui| {
                        ui.monospace(action);
                        ui.label(pattern);
                        if ui.button("Modifier").clicked() {
                            self.settings.edit = Some((id.into(), action.into(), pattern.into()))
                        }
                        if ui.button("Supprimer").clicked() {
                            self.settings.ask(
                                format!("Retirer l’autorisation {action} pour {pattern} ?"),
                                Change::Permission(id.into(), None),
                            )
                        }
                    });
                    ui.separator();
                }
                if let Some((id, action, pattern)) = &mut self.settings.edit {
                    ui.label("Action");
                    ui.text_edit_singleline(action);
                    ui.label("Motif");
                    ui.text_edit_singleline(pattern);
                    if ui
                        .add_enabled(
                            !action.trim().is_empty() && !pattern.trim().is_empty(),
                            egui::Button::new("Appliquer"),
                        )
                        .clicked()
                    {
                        let change =
                            Change::Permission(id.clone(), Some((action.clone(), pattern.clone())));
                        let title = format!("Toujours autoriser {action} pour {pattern} ?");
                        self.settings.ask(title, change)
                    } else if ui.button("Annuler").clicked() {
                        self.settings.edit = None
                    }
                }
            }
            8 => {
                let docs = items(&data["sources"]);
                ui.heading("Valeurs par défaut");
                for (key, label) in [
                    ("shell", "Shell"),
                    ("model", "Modèle"),
                    ("default_agent", "Agent"),
                ] {
                    let found = docs.iter().rev().find(|doc| !doc["info"][key].is_null());
                    ui.horizontal_wrapped(|ui| {
                        ui.strong(label);
                        if let Some(doc) = found {
                            let v = &doc["info"][key];
                            ui.label(
                                v.as_str()
                                    .map(str::to_string)
                                    .unwrap_or_else(|| v.to_string()),
                            )
                            .on_hover_text(s(doc, "path"));
                        } else {
                            ui.small("Automatique");
                        }
                    });
                }
                ui.separator();
                ui.heading("Shell global d’OpenCode");
                ui.small("Le choix modifie le shell des outils OpenCode. Les onglets du terminal restent indépendants.");
                ui.horizontal_wrapped(|ui| {
                    if ui.button("Automatique").clicked() {
                        self.settings.ask(
                            "Retirer le choix de shell global ?".into(),
                            Change::Shell(None),
                        )
                    }
                    for sh in items(&data["shells"]) {
                        let path = s(sh, "path");
                        if ui
                            .add_enabled(sh["acceptable"] == true, egui::Button::new(s(sh, "name")))
                            .on_hover_text(path)
                            .clicked()
                        {
                            self.settings.ask(
                                format!("Utiliser {path} pour OpenCode ?"),
                                Change::Shell(Some(path.into())),
                            )
                        }
                    }
                });
                ui.separator();
                ui.heading("Règles d’autorisation");
                ui.small("La dernière règle correspondante s’applique.");
                for doc in docs {
                    for rule in items(&doc["info"]["permissions"]) {
                        ui.monospace(format!(
                            "{}    {}    {}",
                            s(rule, "effect"),
                            s(rule, "action"),
                            s(rule, "resource")
                        ))
                        .on_hover_text(s(doc, "path"));
                    }
                }
                ui.separator();
                ui.heading("Sources");
                for doc in docs {
                    ui.label(format!("{}   {}", s(doc, "type"), s(doc, "path")));
                }
            }
            _ => {}
        }
        if self.settings.open && self.settings.page == page {
            self.settings.data = data
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safe_names() {
        assert!(segment("..").is_err());
        assert!(segment("a/b").is_err());
        assert_eq!(segment("un nom").unwrap(), "un%20nom");
    }
    #[test]
    fn projection_drops_secrets() {
        assert_eq!(
            projection(&json!({"name":"test","token":"dummy"}), &["name"]),
            json!({"name":"test"})
        );
    }
    #[test]
    #[ignore = "Read-only OpenCode settings smoke test"]
    fn live_settings() -> Result<()> {
        let server = Server::start(&std::env::current_dir().unwrap().display().to_string())?;
        for page in 3..=8 {
            let data = fetch(&server, page)?;
            assert!(!data.is_null(), "page {page}");
        }
        Ok(())
    }
}
