use super::*;
use std::io::Read;
#[derive(Default)]
pub struct Files {
    path: PathBuf,
    list: Vec<(bool, PathBuf)>,
    query: String,
    loaded: bool,
    preview: Option<(PathBuf, String)>,
    pub diff: V,
    pub changes: bool,
    session: bool,
    notice: String,
    line: usize,
    highlight: Option<(usize, Instant)>,
    loading: bool,
}
impl Files {
    fn load(&mut self, root: &str) {
        self.list.clear();
        self.notice.clear();
        self.loaded = true;
        let entries = match std::fs::read_dir(PathBuf::from(root).join(&self.path)) {
            Ok(e) => e,
            Err(e) => {
                self.notice = e.to_string();
                return;
            }
        };
        use std::os::windows::fs::MetadataExt;
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.file_attributes() & 0x400 != 0 {
                continue;
            }
            self.list
                .push((meta.is_dir(), self.path.join(entry.file_name())));
        }
        self.list
            .sort_by_cached_key(|(dir, p)| (!dir, p.to_string_lossy().to_lowercase()))
    }
    fn open(&mut self, path: PathBuf) {
        let result = (|| -> std::io::Result<String> {
            let mut bytes = Vec::new();
            std::fs::File::open(&path)?
                .take(524289)
                .read_to_end(&mut bytes)?;
            if bytes.contains(&0) {
                return Ok("Fichier binaire.".into());
            }
            let limited = bytes.len() > 524288;
            bytes.truncate(524288);
            let mut text = String::from_utf8_lossy(&bytes).into_owned();
            if limited {
                text.push_str("\n… aperçu limité à 512 Kio")
            }
            Ok(text)
        })();
        match result {
            Ok(text) => self.preview = Some((path, text)),
            Err(e) => self.notice = e.to_string(),
        }
    }
}
impl App {
    pub fn files_ui(&mut self, ui: &mut Ui) {
        let c = skin::THEMES[self.theme].c;
        let files = &mut self.files;
        ui.horizontal(|ui| {
            ui.selectable_value(&mut files.changes, false, "Dossier");
            ui.selectable_value(&mut files.changes, true, "Modifications");
        });
        if files.changes {
            let mut refresh = false;
            ui.horizontal_wrapped(|ui| {
                if ui
                    .add_enabled(
                        !self.waiting,
                        egui::Button::new("Git").selected(!files.session),
                    )
                    .clicked()
                {
                    files.session = false;
                    refresh = true
                }
                if ui
                    .add_enabled(
                        !self.waiting && !self.id.is_empty(),
                        egui::Button::new("Session").selected(files.session),
                    )
                    .clicked()
                {
                    files.session = true;
                    refresh = true
                }
                if ui
                    .add_enabled(!self.waiting, egui::Button::new("Actualiser"))
                    .clicked()
                {
                    refresh = true
                }
            });
            if refresh {
                files.loading = true;
                files.diff = V::Null;
                let session = files.session;
                self.send(Job::Diff(session));
                return;
            }
            if files.loading && self.waiting {
                ui.horizontal(|ui| {
                    let (r, _) =
                        ui.allocate_exact_size(egui::Vec2::splat(16.), egui::Sense::hover());
                    let angle = if self.motion {
                        effects::clock(ui, 100) / 100 % 8
                    } else {
                        0
                    };
                    for i in 0..8 {
                        let dir = egui::Vec2::angled(i as f32 * std::f32::consts::FRAC_PI_4);
                        ui.painter().line_segment(
                            [r.center() + dir * 4., r.center() + dir * 7.],
                            egui::Stroke::new(
                                2_f32,
                                effects::mix(c[7], c[11], 1. - ((angle + 8 - i) % 8) as f32 / 8.),
                            ),
                        );
                    }
                    ui.small("Chargement des modifications…");
                });
                return;
            }
            files.loading = false;
            if files.diff.is_null() {
                ui.small("Choisissez Git ou Session pour charger les modifications.");
                return;
            }
            if items(&files.diff).is_empty() {
                ui.small("Aucune modification.");
            }
            ScrollArea::vertical().id_salt("patches").show(ui, |ui| {
                for patch in items(&files.diff) {
                    ui.collapsing(
                        format!(
                            "{}    +{}  −{}",
                            s(patch, "file"),
                            patch["additions"],
                            patch["deletions"]
                        ),
                        |ui| {
                            ScrollArea::horizontal()
                                .id_salt(s(patch, "file"))
                                .show(ui, |ui| {
                                    ui.spacing_mut().item_spacing.y = 1.;
                                    for line in s(patch, "patch").lines().take(2000) {
                                        let color = match line.as_bytes().first() {
                                            Some(b'+') => c[13],
                                            Some(b'-') => c[15],
                                            Some(b'@') => c[17],
                                            _ => c[9],
                                        };
                                        ui.label(
                                            RichText::new(line).monospace().size(12.).color(color),
                                        );
                                    }
                                    if patch["more"] == true
                                        || s(patch, "patch").lines().nth(2000).is_some()
                                    {
                                        ui.small("Aperçu tronqué");
                                    }
                                });
                        },
                    );
                }
            });
            return;
        }
        ui.horizontal(|ui| {
            if ui
                .add_enabled(
                    !files.path.as_os_str().is_empty(),
                    egui::Button::new("Parent"),
                )
                .clicked()
            {
                files.path.pop();
                files.loaded = false;
                files.query.clear()
            }
            if ui.button("Actualiser").clicked() {
                files.loaded = false
            }
        });
        if !files.loaded {
            files.load(&self.dir)
        }
        ui.small(if files.path.as_os_str().is_empty() {
            self.dir.clone()
        } else {
            files.path.display().to_string()
        });
        ui.add(TextEdit::singleline(&mut files.query).hint_text("Filtrer ce dossier…"));
        if !files.notice.is_empty() {
            ui.colored_label(c[15], &files.notice);
        }
        let mut choice = None;
        let q = files.query.to_lowercase();
        ScrollArea::vertical()
            .id_salt(("files", &files.path))
            .show(ui, |ui| {
                for (folder, path) in &files.list {
                    let name = path.file_name().unwrap_or_default().to_string_lossy();
                    if !name.to_lowercase().contains(&q) {
                        continue;
                    }
                    if ui
                        .selectable_label(
                            false,
                            RichText::new(format!("{}  {name}", if *folder { "▸" } else { "·" }))
                                .color(if *folder { c[11] } else { c[8] }),
                        )
                        .clicked()
                    {
                        choice = Some((*folder, path.clone()))
                    }
                }
            });
        if let Some((folder, path)) = choice {
            if folder {
                files.path = path;
                files.loaded = false;
                files.query.clear()
            } else {
                files.line = 1;
                files.highlight = None;
                files.open(PathBuf::from(&self.dir).join(path))
            }
        }
        if let Some((path, body)) = &files.preview {
            let mut open = true;
            let mut attach = false;
            egui::Window::new(path.file_name().unwrap_or_default().to_string_lossy())
                .id(egui::Id::new("file-preview"))
                .open(&mut open)
                .default_size([680., 450.])
                .show(ui.ctx(), |ui| {
                    effects::entrance(ui, "file-preview", self.motion, 0);
                    if ui
                        .add_enabled(!self.pending, egui::Button::new("Joindre au brouillon"))
                        .clicked()
                    {
                        attach = true
                    }
                    let lines: Vec<_> = body.lines().collect();
                    let mut jump = false;
                    ui.horizontal(|ui| {
                        ui.label("Ligne");
                        ui.add(egui::DragValue::new(&mut files.line).range(1..=lines.len().max(1)));
                        if ui.button("Aller").clicked() {
                            jump = true;
                            files.highlight = Some((files.line - 1, Instant::now()));
                        }
                        ui.small(format!("sur {}", lines.len()));
                    });
                    let mut area = ScrollArea::both().id_salt(path);
                    if jump {
                        area = area.vertical_scroll_offset(
                            ((files.line - 1) as f32 * 20. - ui.available_height() / 2.).max(0.),
                        );
                    }
                    ui.spacing_mut().item_spacing.y = 0.;
                    area.show_rows(ui, 20., lines.len(), |ui, range| {
                        for i in range {
                            let (r, _) = ui.allocate_exact_size(
                                egui::vec2(ui.available_width(), 20.),
                                egui::Sense::hover(),
                            );
                            if let Some((line, time)) = files.highlight
                                && line == i
                                && time.elapsed().as_millis() < 2400
                            {
                                let ms = time.elapsed().as_millis();
                                let k = if self.motion && matches!(ms / 192, 1 | 3) {
                                    0.3
                                } else {
                                    1.
                                };
                                ui.painter()
                                    .rect_filled(r, 0, c[11].gamma_multiply(0.16 * k));
                                ui.painter().rect_filled(
                                    egui::Rect::from_min_size(r.min, egui::vec2(2., 20.)),
                                    0,
                                    c[11].gamma_multiply(k),
                                );
                                ui.ctx().request_repaint_after(Duration::from_millis(
                                    if ms < 768 {
                                        32
                                    } else {
                                        2400 - ms.min(2399) as u64
                                    },
                                ));
                            }
                            ui.painter().text(
                                r.left_center() + egui::vec2(48., 0.),
                                egui::Align2::RIGHT_CENTER,
                                (i + 1).to_string(),
                                egui::FontId::monospace(11.),
                                c[10],
                            );
                            ui.put(
                                egui::Rect::from_min_size(
                                    r.min + egui::vec2(60., 0.),
                                    egui::vec2((r.width() - 60.).max(1.), 20.),
                                ),
                                egui::Label::new(RichText::new(lines[i]).monospace())
                                    .extend()
                                    .selectable(true),
                            );
                        }
                    });
                });
            if attach {
                self.eco.attach(Some(path));
                self.file = Some(path.clone());
                open = false
            }
            if !open {
                files.preview = None
            }
        }
    }
}
