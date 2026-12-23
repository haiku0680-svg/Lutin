use super::*;
use chrono::{Datelike, Days, Local, NaiveDate, TimeZone};
use egui::{Align, Layout, vec2};
use std::collections::BTreeMap;

fn num(v: &V, k: &str) -> u64 {
    v[k].as_u64().unwrap_or_default()
}
fn compact(v: u64) -> String {
    match v {
        0..=999 => v.to_string(),
        1000..=999999 => format!("{:.1} k", v as f64 / 1000.),
        1_000_000..=999_999_999 => format!("{:.2} M", v as f64 / 1e6),
        _ => format!("{:.2} Md", v as f64 / 1e9),
    }
}
fn parts(v: &V) -> [u64; 4] {
    [
        num(v, "input"),
        num(v, "output"),
        num(v, "reasoning"),
        num(&v["cache"], "write"),
    ]
}
fn cache(v: &V) -> Option<f64> {
    let read = num(&v["cache"], "read");
    let sum = read + num(v, "input") + num(&v["cache"], "write");
    (sum > 0).then(|| 100. * read as f64 / sum as f64)
}
fn path(p: &str) -> String {
    p.replace('\\', "/").trim_end_matches('/').to_lowercase()
}
fn resolve(projects: &V, dir: &str) -> Option<String> {
    let d = path(dir);
    items(projects)
        .iter()
        .filter(|v| {
            let base = path(s(v, "canonical"));
            base == d
                || items(&v["sandboxes"])
                    .iter()
                    .any(|b| b.as_str().is_some_and(|p| path(p) == d))
                || (!base.is_empty()
                    && !s(v, "vcs").is_empty()
                    && d.starts_with(&format!("{base}/")))
        })
        .max_by_key(|v| s(v, "canonical").len())
        .map(|v| s(v, "id").to_owned())
}
pub fn query(days: u64, project: Option<&str>) -> String {
    let mut params = url::form_urlencoded::Serializer::new(String::new());
    params.append_pair("tools", "detail");
    if let Ok(zone) = iana_time_zone::get_timezone() {
        params.append_pair("timezone", &zone);
    }
    if days > 0
        && let Some(date) = Local::now()
            .date_naive()
            .checked_sub_days(Days::new(days - 1))
        && let Some(start) = date
            .and_hms_opt(0, 0, 0)
            .and_then(|d| Local.from_local_datetime(&d).earliest())
    {
        params.append_pair("from", &start.timestamp_millis().to_string());
    }
    if let Some(id) = project {
        params.append_pair("project", id);
    }
    format!("/experimental/session/stats?{}", params.finish())
}
pub fn load(server: &engine::Server, dir: &str, days: u64, scope: bool) -> engine::Result<V> {
    let id = if scope {
        let sessions = server.sessions(dir)?;
        let found = items(&sessions)
            .iter()
            .find_map(|r| r["projectID"].as_str())
            .map(str::to_owned);
        let project = match found {
            Some(p) => Some(p),
            None => resolve(&server.get("/project")?, dir),
        };
        let Some(project) = project else {
            return Ok(json!({"emptyProject":true}));
        };
        Some(project)
    } else {
        None
    };
    let mut data = server.get(&query(days, id.as_deref()))?;
    if !data["tokens"].is_object() {
        return Err("Statistiques indisponibles sur cette version d’OpenCode.".into());
    }
    if days != 0 {
        let year = server.get(&query(365, id.as_deref())).unwrap_or_default();
        if year["activity"].is_array() {
            data["calendar"] = year["activity"].clone();
        }
    }
    Ok(data)
}
pub struct Dashboard {
    pub visible: bool,
    pub stats: V,
    days: u64,
    project: bool,
    pub refresh: bool,
    pub updated: Option<Instant>,
    filter: String,
}
impl Default for Dashboard {
    fn default() -> Self {
        Self {
            visible: false,
            stats: V::Null,
            days: 30,
            project: true,
            refresh: true,
            updated: None,
            filter: String::new(),
        }
    }
}
impl Dashboard {
    pub fn toggle(&mut self) {
        self.visible = !self.visible;
        if self.visible
            && self
                .updated
                .is_none_or(|t| t.elapsed() > Duration::from_secs(60))
        {
            self.refresh = true
        }
    }
    pub fn request(&mut self) -> Job {
        self.refresh = false;
        Job::Stats(self.days, self.project)
    }
    pub fn show(&mut self, ui: &mut Ui, theme: skin::Theme, waiting: bool, motion: bool) {
        let c = theme.c;
        ui.horizontal_wrapped(|ui| {
            ui.label(RichText::new("Tableau de bord").font(skin::font("bold", 25.)));
            ui.add_space(12.);
            let before = (self.days, self.project);
            ui.add_enabled_ui(!waiting, |ui| {
                for (n, title) in [
                    (7, "7 jours"),
                    (30, "30 jours"),
                    (90, "90 jours"),
                    (0, "Tout"),
                ] {
                    ui.selectable_value(&mut self.days, n, title);
                }
                ui.separator();
                ui.selectable_value(&mut self.project, true, "Ce projet");
                ui.selectable_value(&mut self.project, false, "Tous les projets");
                if ui.button("Actualiser").clicked() {
                    self.refresh = true
                }
            });
            if before != (self.days, self.project) {
                self.stats = V::Null;
                self.refresh = true
            }
            if waiting {
                theme.scan(ui, motion)
            }
        });
        ui.separator();
        if self.stats.is_null() {
            if waiting || self.refresh {
                crate::effects::skeleton(ui, theme.c, motion);
            }
            ui.label(if waiting || self.refresh {
                "Chargement des statistiques…"
            } else {
                "Statistiques indisponibles. Essayez Actualiser."
            });
            return;
        }
        if self.stats["emptyProject"] == true {
            ui.vertical_centered(|ui| {
                ui.add_space(80.);
                theme.sprite(ui, 7, 6., motion);
                ui.heading("Aucune activité pour ce projet");
                ui.label("Ouvrez une conversation ici ou sélectionnez Tous les projets.");
            });
            return;
        }
        let v = &self.stats;
        let t = &v["tokens"];
        let amounts = parts(t);
        let total = amounts.iter().sum::<u64>();
        let anim = if motion {
            self.updated
                .map(|time| (time.elapsed().as_secs_f32() / 0.28).min(1.))
                .unwrap_or(1.)
        } else {
            1.
        };
        if anim < 1. {
            ui.ctx().request_repaint()
        }
        let frame = || {
            egui::Frame::new()
                .fill(c[1])
                .stroke(egui::Stroke::new(1_f32, c[6]))
                .inner_margin(14)
                .corner_radius(3)
        };
        let label = |text: &str| RichText::new(text).monospace().size(11.).color(c[10]);
        ScrollArea::vertical().id_salt("metrics").show(ui, |ui| {
            let kpis = [
                (
                    "COÛT ESTIMÉ",
                    format!("{:.2} $", v["cost"].as_f64().unwrap_or_default()),
                ),
                ("JETONS", compact(total)),
                ("SESSIONS", compact(num(v, "sessions"))),
                ("DEMANDES", compact(num(v, "prompts"))),
                ("ÉTAPES", compact(num(v, "steps"))),
                ("JOURS ACTIFS", compact(num(v, "activeDays"))),
                ("SÉRIE", format!("{} j", num(v, "streak"))),
            ];
            let width = (ui.available_width() - 48.) / 7.;
            ui.horizontal(|ui| {
                for (i, (name, value)) in kpis.iter().enumerate() {
                    frame().show(ui, |ui| {
                        ui.vertical(|ui| {
                            ui.set_width(width - 30.);
                            ui.label(label(name));
                            ui.label(
                                RichText::new(value)
                                    .font(skin::font("pixel", if width > 145. { 26. } else { 21. }))
                                    .color(if i == 1 { c[11] } else { c[8] }),
                            );
                        });
                    });
                }
            });
            frame().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    ui.strong("Activité");
                    ui.small("52 dernières semaines  ·  étapes par jour");
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.small(format!(
                            "{} sous-agents sur la période",
                            num(v, "subagents")
                        ));
                    });
                });
                calendar(
                    ui,
                    if v["calendar"].is_array() {
                        &v["calendar"]
                    } else {
                        &v["activity"]
                    },
                    theme,
                    anim,
                );
            });
            frame().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    ui.strong("Répartition des jetons");
                    ui.small("Hors lectures du cache");
                });
                let colors = [c[11], c[16], c[17], c[14]];
                let (r, _) =
                    ui.allocate_exact_size(vec2(ui.available_width(), 12.), egui::Sense::hover());
                ui.painter().rect_filled(r, 1, c[4]);
                let mut start = r.left();
                for (i, value) in amounts.iter().enumerate() {
                    let w = r.width() * anim * (*value as f32 / total.max(1) as f32);
                    if w > 0. {
                        ui.painter().rect_filled(
                            egui::Rect::from_min_size(
                                egui::pos2(start, r.top()),
                                vec2(w, r.height()),
                            ),
                            0,
                            colors[i],
                        );
                    }
                    start += w;
                }
                ui.horizontal_wrapped(|ui| {
                    for (i, name) in ["Entrée", "Sortie", "Réflexion", "Cache écrit"]
                        .iter()
                        .enumerate()
                    {
                        ui.colored_label(
                            colors[i],
                            format!("■  {}  {}", name, compact(amounts[i])),
                        )
                        .on_hover_text(amounts[i].to_string());
                        ui.add_space(14.);
                    }
                });
                ui.separator();
                let percent = cache(t)
                    .map(|p| format!("{p:.1} %"))
                    .unwrap_or_else(|| "—".to_string());
                ui.label(format!(
                    "Cache relu    {} jetons   ·   {percent} du contexte entrant",
                    compact(num(&t["cache"], "read"))
                ));
            });
            ui.columns(2, |cols| {
                frame().show(&mut cols[0], |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal(|ui| {
                        ui.strong("Modèles");
                        ui.add(
                            TextEdit::singleline(&mut self.filter)
                                .desired_width(145.)
                                .hint_text("Filtrer…"),
                        );
                    });
                    let mut models = items(&v["models"]).to_vec();
                    models.sort_by_key(|m| std::cmp::Reverse(num(m, "steps")));
                    for m in models {
                        let name =
                            format!("{}/{}", s(&m["model"], "providerID"), s(&m["model"], "id"));
                        if !name.to_lowercase().contains(&self.filter.to_lowercase()) {
                            continue;
                        }
                        ui.separator();
                        let variant = s(&m["model"], "variant");
                        ui.label(if variant.is_empty() {
                            name
                        } else {
                            format!("{name} · {variant}")
                        });
                        ui.small(format!(
                            "{} étapes    {} jetons    {:.3} $",
                            num(&m, "steps"),
                            compact(parts(&m["tokens"]).iter().sum()),
                            m["cost"].as_f64().unwrap_or_default()
                        ));
                    }
                });
                frame().show(&mut cols[1], |ui| {
                    ui.set_width(ui.available_width());
                    ui.strong(format!(
                        "Outils   ·   {} appels",
                        num(&v["tools"]["totals"], "calls")
                    ));
                    let mut tools = items(&v["tools"]["usage"]).to_vec();
                    tools.sort_by_key(|t| std::cmp::Reverse(num(t, "calls")));
                    for tool in tools {
                        ui.separator();
                        ui.horizontal_wrapped(|ui| {
                            ui.monospace(s(&tool, "name"));
                            ui.colored_label(c[13], format!("{} réussis", num(&tool, "succeeded")));
                            if num(&tool, "failed") > 0 {
                                ui.colored_label(c[15], format!("{} échecs", num(&tool, "failed")));
                            }
                            if num(&tool, "unfinished") > 0 {
                                ui.small(format!("{} en attente", num(&tool, "unfinished")));
                            }
                        });
                    }
                });
            });
        });
    }
}
fn calendar(ui: &mut Ui, activity: &V, theme: skin::Theme, anim: f32) {
    let c = theme.c;
    let by_day: BTreeMap<_, _> = items(activity)
        .iter()
        .filter_map(|v| {
            Some((
                NaiveDate::parse_from_str(s(v, "date"), "%Y-%m-%d").ok()?,
                num(v, "steps"),
            ))
        })
        .collect();
    let peak = by_day.values().max().copied().unwrap_or(1).max(1) as f32;
    let today = Local::now().date_naive();
    let first = today - Days::new(364 + today.weekday().num_days_from_monday() as u64);
    let step = ((ui.available_width() - 38.) / 53.).min(19.);
    let (r, _) = ui.allocate_exact_size(
        vec2(ui.available_width(), step * 7. + 22.),
        egui::Sense::hover(),
    );
    for i in 0..371 {
        let date = first + Days::new(i);
        if date > today {
            break;
        }
        let x = i / 7;
        let y = i % 7;
        let pos = r.min + vec2(36. + x as f32 * step, 22. + y as f32 * step);
        if x == 0 && y % 2 == 0 {
            ui.painter().text(
                egui::pos2(r.left(), pos.y),
                egui::Align2::LEFT_TOP,
                ["Lun", "Mer", "Ven", "Dim"][y as usize / 2],
                egui::FontId::proportional(11.),
                c[10],
            );
        }
        if y == 0 && date.day() <= 7 && x < 52 {
            ui.painter().text(
                egui::pos2(pos.x, r.top()),
                egui::Align2::LEFT_TOP,
                [
                    "Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov",
                    "Déc",
                ][date.month0() as usize],
                egui::FontId::monospace(11.),
                c[10],
            );
        }
        let n = by_day.get(&date).copied().unwrap_or(0);
        let cell = egui::Rect::from_min_size(pos, egui::Vec2::splat(step - 3.));
        ui.painter().rect_filled(cell, 1, c[4]);
        if n > 0 && x as f32 <= anim * 53. {
            ui.painter().rect_filled(
                cell,
                1,
                c[11].gamma_multiply(0.25 + 0.75 * (n as f32 / peak).sqrt()),
            );
        }
        if ui
            .interact(cell, ui.id().with(i), egui::Sense::hover())
            .on_hover_text(format!("{} · {n} étapes", date.format("%d/%m/%Y")))
            .hovered()
        {
            ui.painter().rect_stroke(
                cell,
                1,
                egui::Stroke::new(1_f32, c[8]),
                egui::StrokeKind::Inside,
            );
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn usage() {
        let t = json!({"input":20,"output":15,"reasoning":5,"cache":{"write":5,"read":75}});
        assert_eq!(parts(&t).iter().sum::<u64>(), 45);
        assert_eq!(cache(&t), Some(75.));
        assert_eq!(cache(&V::Null), None);
        assert!(query(7, Some("a&b")).contains("project=a%26b"));
        assert!(!query(0, None).contains("from="));
    }
    #[test]
    fn scope() {
        let v = json!([{"id":"one","vcs":"git","canonical":"C:/test"},{"id":"two","vcs":"git","canonical":"C:/test/nested"}]);
        assert_eq!(resolve(&v, r"C:\Test\nested\a").as_deref(), Some("two"));
        assert!(resolve(&v, "C:/testX").is_none());
    }
    #[test]
    #[ignore = "Lecture de statistiques locales OpenCode"]
    fn live_stats() {
        let dir = std::env::current_dir().unwrap().display().to_string();
        let server = engine::Server::start(&dir).unwrap();
        let stats = load(&server, &dir, 30, false).unwrap();
        assert!(stats["models"].is_array());
        assert!(stats["activity"].is_array());
    }
}
