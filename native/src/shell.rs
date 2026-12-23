use super::*;
use egui::{Align, Layout, vec2};
impl App {
    pub fn mood(&self) -> usize {
        if !self.error.is_empty() {
            5
        } else if !items(&self.snap["permissions"]).is_empty()
            || !items(&self.snap["forms"]).is_empty()
        {
            4
        } else if self.pending || self.cat.is_null() {
            3
        } else if self.active() {
            if let Some(part) = items(&self.snap["messages"])
                .last()
                .and_then(|v| items(&v["content"]).last())
            {
                match s(part, "type") {
                    "tool" => 3,
                    "text" => 2,
                    _ => 1,
                }
            } else {
                1
            }
        } else if self
            .hello
            .is_some_and(|t| t.elapsed() < Duration::from_secs(2))
        {
            6
        } else if self.asleep {
            7
        } else {
            0
        }
    }
    fn welcome(&mut self, ui: &mut Ui) {
        let theme = skin::THEMES[self.theme];
        let c = theme.c;
        let width = ui.available_width().min(620.);
        ui.add_space(((ui.available_height() - 406.) * 0.42).max(4.));
        ui.vertical_centered(|ui| self.greeting(ui, theme, c, width));
    }
    fn greeting(&mut self, ui: &mut Ui, theme: skin::Theme, c: [Color32; 22], width: f32) {
        if theme
            .sprite(
                ui,
                self.mood(),
                if ui.available_height() > 340. { 8. } else { 3. },
                self.motion,
            )
            .on_hover_text("Saluer le lutin")
            .clicked()
        {
            self.hello = Some(Instant::now());
            self.asleep = false;
        }
        ui.add_space(8.);
        let project = std::path::Path::new(&self.dir)
            .file_name()
            .unwrap_or_default()
            .to_string_lossy();
        let blank = self.dir == self.root.join("Atelier").display().to_string();
        if blank {
            ui.label(
                RichText::new("Par quel projet commence-t-on ?").font(skin::font("bold", 28.)),
            );
            ui.add_space(4.);
            ui.label(RichText::new("Lutin travaille dans un dossier de votre machine. Choisissez celui de votre projet.").color(c[10]));
            ui.add_space(12.);
            if ui
                .add_enabled(
                    !self.waiting,
                    egui::Button::new(
                        RichText::new("   Ouvrir un dossier   ")
                            .color(c[12])
                            .font(skin::font("bold", 14.)),
                    )
                    .fill(c[11])
                    .min_size(vec2(150., 34.)),
                )
                .clicked()
            {
                self.pick()
            }
        } else {
            let mut job = egui::text::LayoutJob::default();
            for (text, color) in [
                ("Qu’est-ce qu’on construit dans ", c[8]),
                (project.as_ref(), c[11]),
                (" ?", c[8]),
            ] {
                job.append(
                    text,
                    0.,
                    egui::TextFormat {
                        font_id: skin::font("bold", if width > 495. { 27. } else { 21. }),
                        color,
                        ..Default::default()
                    },
                )
            }
            job.halign = Align::Center;
            ui.label(job);
            if !self.terminal.visible {
                ui.label(
                    RichText::new(
                        "Écrivez votre demande ci-dessous, ou partez d’une de ces idées.",
                    )
                    .color(c[10]),
                );
            }
            ui.add_space(12.);
            let prompts = [
                "Fais-moi un tour d’horizon de ce projet, de sa structure, de ses technologies et de ses points d’entrée.",
                "Aide-moi à trouver et corriger ce bug. ",
                "Écris des tests pour ",
                "Passe en revue mes modifications non validées et signale les problèmes éventuels.",
            ];
            let columns = if width >= 440. { 2 } else { 1 };
            for row in 0..4 / columns {
                ui.allocate_ui_with_layout(
                    vec2(width, 68.),
                    Layout::left_to_right(Align::Center),
                    |ui| {
                        for col in 0..columns {
                            let i = row * columns + col;
                            if theme
                                .card(ui, i, (width - 8. * (columns - 1) as f32) / columns as f32)
                                .clicked()
                            {
                                self.draft.push_str(prompts[i]);
                            }
                        }
                    },
                );
            }
        }
        ui.add_space(16.);
        ui.label(
            RichText::new("Ctrl + O   Ouvrir un dossier      Ctrl + N   Nouvelle session")
                .monospace()
                .size(11.)
                .color(c[10]),
        );
    }
    pub fn render(&mut self, ctx: &egui::Context) {
        self.receive();
        self.voice.update(ctx, &mut self.draft);
        let skin = skin::THEMES[self.theme];
        let c = skin.c;
        ctx.request_repaint_after(Duration::from_millis(if self.waiting { 90 } else { 450 }));
        self.hotkeys(ctx);
        if ctx.input_mut(|i| i.consume_key(egui::Modifiers::CTRL, egui::Key::Backtick)) {
            self.command(14, ctx)
        }
        let mood = self.mood();
        egui::TopBottomPanel::top("brand")
            .exact_height(40.)
            .show(ctx, |ui| {
                ui.horizontal_centered(|ui| {
                    if skin.sprite(ui, mood, 2., self.motion).clicked() {
                        self.hello = Some(Instant::now());
                    }
                    ui.label(RichText::new("Lutin").font(skin::font("pixel", 22.)));
                    ui.separator();
                    let project = std::path::Path::new(&self.dir)
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy();
                    if ui
                        .add_enabled(
                            !self.waiting && !self.active() && self.login.is_none(),
                            egui::Button::new(format!("  {}   +", project)),
                        )
                        .on_hover_text(&self.dir)
                        .clicked()
                    {
                        self.pick()
                    }
                    if ui
                        .add_enabled(
                            !self.voice.busy(),
                            egui::Button::new(if self.settings.open {
                                "Fermer les réglages"
                            } else {
                                "Réglages"
                            }),
                        )
                        .on_hover_text("Ctrl + ,")
                        .clicked()
                    {
                        self.command(8, ctx)
                    }
                    if !self.settings.open
                        && ui
                            .add_enabled(
                                !self.voice.busy(),
                                egui::Button::new(if self.dash.visible {
                                    "Conversations"
                                } else {
                                    "Tableau de bord"
                                }),
                            )
                            .on_hover_text("Ctrl + 1 · conversations   /   Ctrl + 2 · statistiques")
                            .clicked()
                    {
                        self.dash.toggle()
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if !self.settings.open
                            && !self.dash.visible
                            && ui
                                .button(if self.inspector {
                                    "Masquer l’atelier"
                                } else {
                                    "Afficher l’atelier"
                                })
                                .clicked()
                        {
                            self.inspector = !self.inspector
                        }
                        if !self.settings.open
                            && ui
                                .selectable_label(self.terminal.visible, ">_ Terminal")
                                .clicked()
                        {
                            self.terminal.toggle(&self.dir, ctx)
                        }
                        let before = self.theme;
                        egui::ComboBox::from_id_salt("theme")
                            .selected_text(RichText::new(skin.name).color(c[11]))
                            .show_ui(ui, |ui| {
                                for (i, t) in skin::THEMES.iter().enumerate() {
                                    ui.selectable_value(&mut self.theme, i, t.name);
                                }
                                ui.separator();
                                ui.checkbox(&mut self.motion, "Animations");
                                ui.checkbox(&mut self.asleep, "Lutin endormi");
                            });
                        if self.theme != before {
                            skin::THEMES[self.theme].apply(ctx);
                            let _ = std::fs::write(self.root.join("theme"), self.theme.to_string());
                        }
                    });
                });
            });
        egui::TopBottomPanel::bottom("footer")
            .exact_height(28.)
            .show(ctx, |ui| {
                ui.horizontal_centered(|ui| {
                    if !self.speaker.current.is_empty() {
                        if ui.small_button("Arrêter la lecture").clicked() {
                            self.speaker.stop()
                        }
                        skin.scan(ui, self.motion)
                    } else if self.active() || self.waiting {
                        skin.scan(ui, self.motion)
                    } else {
                        ui.colored_label(if self.cat.is_null() { c[15] } else { c[13] }, "■");
                    }
                    ui.label(
                        RichText::new(
                            [
                                "Prêt",
                                "Réfléchit",
                                "Écrit",
                                "Travaille",
                                "Attend votre réponse",
                                "Attention",
                                "Terminé",
                                "En veille",
                            ][mood],
                        )
                        .monospace()
                        .size(11.),
                    );
                    ui.separator();
                    ui.label(
                        RichText::new(format!(
                            "{} modèles  /  {} intégrations",
                            items(&self.cat["models"]).len(),
                            items(&self.cat["providers"]).len()
                        ))
                        .size(12.)
                        .color(c[10]),
                    );
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(
                            RichText::new(if self.recall {
                                format!("Mémoire  ·  {} jetons", self.budget)
                            } else {
                                "Mémoire locale".into()
                            })
                            .color(c[10])
                            .size(12.),
                        );
                        let t = &self.snap["info"]["tokens"];
                        if !t.is_null() {
                            ui.small(format!(
                                "Entrée {}    Sortie {}    Cache {}    Raisonnement {}",
                                t["input"], t["output"], t["cache"]["read"], t["reasoning"]
                            ));
                        }
                    });
                });
            });
        if self.settings.open {
            self.settings_view(ctx);
            return;
        }
        self.terminal.panel(ctx, &self.dir, skin);
        if self.dash.visible {
            if self.dash.refresh && !self.waiting {
                let j = self.dash.request();
                self.send(j)
            }
            egui::CentralPanel::default()
                .frame(egui::Frame::new().fill(c[0]).inner_margin(20))
                .show(ctx, |ui| {
                    if !self.error.is_empty() {
                        ui.colored_label(c[15], &self.error);
                    }
                    self.dash.show(ui, skin, self.waiting, self.motion);
                });
            return;
        }
        egui::SidePanel::left("projects")
            .default_width(228.)
            .width_range(180.0..=295.0)
            .show_animated(ctx, !self.settings.hide_left, |ui| self.left(ui));
        egui::SidePanel::right("catalog")
            .default_width(304.)
            .width_range(270.0..=390.0)
            .show_animated(ctx, self.inspector, |ui| self.right(ui));
        egui::TopBottomPanel::top("status").show(ctx, |ui| {
            ui.horizontal_wrapped(|ui| {
                let title = s(&self.snap["info"], "title");
                ui.label(
                    RichText::new(if title.is_empty() {
                        "Nouvelle session"
                    } else {
                        title
                    })
                    .font(skin::font("bold", 14.)),
                );
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui
                        .add_enabled(
                            !self.waiting && !self.active(),
                            egui::Button::new("Relancer"),
                        )
                        .on_hover_text("Recharger OpenCode et son catalogue")
                        .clicked()
                    {
                        self.restart()
                    }
                });
            });
            if !self.error.is_empty() {
                ui.horizontal_wrapped(|ui| {
                    ui.colored_label(c[15], &self.error);
                    if ui.small_button("Fermer").clicked() {
                        self.error.clear()
                    }
                });
            }
        });
        egui::TopBottomPanel::bottom("compose")
            .default_height(if self.terminal.visible { 162. } else { 182. })
            .frame(egui::Frame::new().fill(c[0]).inner_margin(12))
            .show(ctx, |ui| {
                egui::Frame::new()
                    .fill(c[1])
                    .inner_margin(10)
                    .stroke(egui::Stroke::new(
                        1_f32,
                        if self.draft.is_empty() { c[7] } else { c[11] },
                    ))
                    .corner_radius(4)
                    .show(ui, |ui| {
                        egui::ScrollArea::vertical()
                            .id_salt("composer-scroll")
                            .auto_shrink([false, true])
                            .max_height((ctx.screen_rect().height() * 0.4).max(180.))
                            .show(ui, |ui| self.composer(ui));
                    });
            });
        egui::CentralPanel::default()
            .frame(
                egui::Frame::central_panel(&ctx.style())
                    .fill(c[0])
                    .inner_margin(12),
            )
            .show(ctx, |ui| {
                if self.id.is_empty() {
                    skin.dots(ui);
                    ScrollArea::vertical()
                        .auto_shrink([false, false])
                        .show(ui, |ui| self.welcome(ui));
                } else {
                    self.thread(ui)
                }
            });
    }
}
