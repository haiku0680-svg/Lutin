//! Préparation locale. Le texte saisi n'est jamais tronqué ni réécrit.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;

pub fn economical(variants: &V) -> &'static str {
    ["low", "minimal"]
        .into_iter()
        .find(|mode| items(variants).iter().any(|v| v == mode))
        .unwrap_or_default()
}
struct Excerpts {
    title: String,
    lines: Vec<String>,
    index: BTreeMap<String, Vec<usize>>,
    tokens: usize,
}
impl Excerpts {
    fn read(path: &std::path::Path) -> Option<Self> {
        let file = std::fs::File::open(path).ok()?;
        if !file.metadata().ok()?.is_file() {
            return None;
        }
        let mut body = String::new();
        file.take(524289).read_to_string(&mut body).ok()?;
        if body.len() > 524288 || body.contains('\0') || body.trim().is_empty() {
            return None;
        }
        let title = path.file_name()?.to_string_lossy().to_string();
        Some(Self::new(title, &body))
    }
    fn new(title: String, body: &str) -> Self {
        let mut index = BTreeMap::<String, Vec<usize>>::new();
        let lines: Vec<String> = body.lines().map(str::to_owned).collect();
        for (i, line) in lines.iter().enumerate() {
            for term in memory::words(line) {
                index.entry(term).or_default().push(i)
            }
        }
        Self {
            title,
            lines,
            index,
            tokens: count(body),
        }
    }
    fn excerpt(&self, q: &str, limit: usize) -> String {
        let mut scores = BTreeMap::<usize, usize>::new();
        for term in memory::words(q) {
            if let Some(hits) = self.index.get(&term) {
                for &idx in hits.iter().take(2000) {
                    *scores.entry(idx).or_default() += 1 + 1000 / hits.len();
                }
            }
        }
        let mut order: Vec<_> = scores.into_iter().collect();
        order.sort_by_key(|&(i, n)| (std::cmp::Reverse(n), i));
        let mut selected = BTreeSet::new();
        let header = format!("Extraits de {} (lignes d’origine) :\n", self.title);
        let mut remaining = limit.saturating_sub(count(&header) + 2);
        let mut seen = BTreeSet::new();
        let mut candidates = Vec::new();
        for (i, _) in order.into_iter().take(12) {
            for j in [i, i.saturating_sub(1), i + 1, i + 2, i.saturating_sub(2)] {
                if j < self.lines.len() && seen.insert(j) {
                    candidates.push(j)
                }
            }
        }
        if candidates.is_empty() {
            candidates.extend(0..self.lines.len().min(64));
        }
        for i in candidates {
            let line = &self.lines[i];
            if line.trim().is_empty() || line.len() > remaining * 6 {
                continue;
            }
            let n = count(&format!("{} | {line}\n", i + 1));
            if n <= remaining {
                selected.insert(i);
                remaining -= n
            }
            if remaining < 5 {
                break;
            }
        }
        if selected.is_empty() {
            return String::new();
        }
        let mut result = header;
        for i in selected {
            result.push_str(&format!("{} | {}\n", i + 1, self.lines[i]));
        }
        result.push('\n');
        if count(&result) > limit {
            String::new()
        } else {
            result
        }
    }
}
struct Prompt {
    draft: String,
    brief: bool,
    recall: bool,
    budget: usize,
    file_limit: usize,
    combined: usize,
    dedup: bool,
    reused: bool,
    full: bool,
    extra: String,
    excerpt: String,
    tokens: usize,
    body: String,
    duplicate: bool,
}
pub struct Eco {
    source: Option<Excerpts>,
    pub full: bool,
    pub limit: usize,
    cached: Option<Prompt>,
    pub preview: bool,
    confirm: bool,
}
impl Default for Eco {
    fn default() -> Self {
        Self {
            source: None,
            full: true,
            limit: 512,
            cached: None,
            preview: false,
            confirm: false,
        }
    }
}
impl Eco {
    pub fn invalidate(&mut self) {
        self.cached = None;
        self.confirm = false
    }
    pub fn attach(&mut self, file: Option<&std::path::Path>) {
        self.source = file.and_then(Excerpts::read);
        self.full = self
            .source
            .as_ref()
            .is_none_or(|src| src.tokens <= self.limit);
        self.invalidate()
    }
}
fn recent_prompts(messages: &V) -> Vec<&str> {
    items(messages)
        .iter()
        .rev()
        .take_while(|v| v["type"] != "compaction")
        .filter(|v| v["type"] == "user")
        .take(8)
        .map(|v| s(v, "text"))
        .collect()
}
impl App {
    pub fn prepare(&mut self) {
        let eco = &mut self.eco;
        if eco.cached.as_ref().is_some_and(|p| {
            p.draft == self.draft
                && p.brief == self.brief
                && p.recall == self.recall
                && p.budget == self.budget
                && p.combined == self.settings.budget
                && p.dedup == self.settings.no_repeat
                && p.file_limit == eco.limit
                && p.full == eco.full
        }) {
            return;
        }
        let mut history = recent_prompts(&self.snap["messages"]);
        let mut excerpt = eco
            .source
            .as_ref()
            .filter(|_| !eco.full)
            .map(|f| f.excerpt(&self.draft, eco.limit.min(self.settings.budget)))
            .unwrap_or_default();
        let reused = self.settings.no_repeat
            && !excerpt.is_empty()
            && history.iter().any(|m| m.contains(&excerpt));
        if reused {
            excerpt.clear()
        }
        let allowance = self
            .budget
            .min(self.settings.budget.saturating_sub(count(&excerpt)));
        let extra = if self.recall && allowance >= 12 {
            history.push(&excerpt);
            let notes = context(&self.notes, &self.draft, allowance, &history);
            history.pop();
            notes
        } else {
            String::new()
        };
        let brief = if self.brief && !self.draft.trim().is_empty() {
            "Réponds brièvement.\n"
        } else {
            ""
        };
        let body = format!("{extra}{excerpt}{brief}{}", self.draft);
        let duplicate = self.file.is_none()
            && !self.draft.is_empty()
            && history.first().is_some_and(|m| m.trim() == body.trim());
        let tokens = count(&body)
            + if eco.full {
                eco.source.as_ref().map_or(0, |f| f.tokens)
            } else {
                0
            };
        eco.confirm = false;
        eco.cached = Some(Prompt {
            draft: self.draft.clone(),
            brief: self.brief,
            recall: self.recall,
            budget: self.budget,
            file_limit: eco.limit,
            combined: self.settings.budget,
            dedup: self.settings.no_repeat,
            reused,
            full: eco.full,
            extra,
            excerpt,
            body,
            tokens,
            duplicate,
        })
    }
    pub fn options(&mut self, ui: &mut Ui) {
        if let Some(src) = &self.eco.source {
            ui.horizontal_wrapped(|ui| {
                ui.selectable_value(&mut self.eco.full, false, "Extraits ciblés");
                ui.selectable_value(
                    &mut self.eco.full,
                    true,
                    format!("Entier · ~{} jetons", src.tokens),
                );
                if !self.eco.full {
                    ui.add(egui::Slider::new(&mut self.eco.limit, 128..=2048).text("max."));
                }
            });
        } else if self.file.is_some() {
            ui.small("Pièce jointe entière · format binaire ou texte non indexé. Taille hors estimation.");
        }
        self.prepare();
        let Some(p) = &self.eco.cached else { return };
        if !p.extra.is_empty() || !self.eco.full {
            ui.horizontal_wrapped(|ui| {
                if !p.extra.is_empty() {
                    ui.small(format!("Mémoire · ~{} jetons", count(&p.extra)));
                }
                if !self.eco.full
                    && let Some(f) = &self.eco.source
                {
                    if p.reused {
                        ui.colored_label(
                            skin::THEMES[self.theme].c[13],
                            "Extrait identique déjà présent dans la conversation.",
                        );
                    } else if p.excerpt.is_empty() {
                        ui.colored_label(
                            skin::THEMES[self.theme].c[14],
                            "Aucun extrait ne tient. Augmentez le plafond ou choisissez Entier.",
                        );
                    } else {
                        ui.colored_label(
                            skin::THEMES[self.theme].c[13],
                            format!(
                                "~{} jetons évités sur le fichier",
                                f.tokens.saturating_sub(count(&p.excerpt))
                            ),
                        );
                    }
                }
            });
        }
        if self.eco.preview {
            egui::Window::new("Aperçu de l’envoi")
                .open(&mut self.eco.preview)
                .default_size([560., 360.])
                .show(ui.ctx(), |ui| {
                    effects::entrance(ui, "prompt-preview", self.motion, 0);
                    if self.eco.full
                        && let Some(path) = &self.file
                    {
                        ui.label(format!(
                            "Fichier entier joint séparément · {}",
                            path.display()
                        ));
                    }
                    ScrollArea::both().show(ui, |ui| {
                        ui.monospace(&p.body);
                    });
                });
        }
        if p.duplicate {
            ui.checkbox(
                &mut self.eco.confirm,
                "Même demande que le dernier envoi · renvoyer quand même",
            );
        }
    }
    pub fn prepared(&self) -> (usize, bool) {
        let p = self.eco.cached.as_ref().unwrap();
        (
            p.tokens,
            (!p.duplicate || self.eco.confirm)
                && (self.eco.full || p.reused || !p.excerpt.is_empty()),
        )
    }
    pub fn send_prepared(&mut self) {
        let p = self.eco.cached.as_ref().unwrap();
        self.send(Job::Send(
            p.body.clone(),
            self.model.clone(),
            self.variant.clone(),
            if self.eco.full {
                self.file.clone()
            } else {
                None
            },
        ))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reuse_stops_at_compaction() {
        let messages = json!([{"type":"user","text":"old"},{"type":"compaction"},{"type":"user","text":"new"},{"type":"assistant","text":"response"}]);
        assert_eq!(recent_prompts(&messages), vec!["new"]);
    }
    #[test]
    fn recall_does_not_repeat_an_attached_excerpt() {
        let notes = vec![(1, "Lutin utilise SQLite".to_owned())];
        assert!(!context(&notes, "Lutin", 100, &[]).is_empty());
        assert!(context(&notes, "Lutin", 100, &["12: Lutin utilise SQLite\n"]).is_empty());
    }
    #[test]
    fn reasoning() {
        assert_eq!(economical(&json!(["high", "low"])), "low");
        assert_eq!(economical(&V::Null), "");
    }
    #[test]
    fn file_savings() {
        let mut body = String::new();
        for i in 0..2000 {
            body.push_str(&format!("let item_{i} = {i};\n"))
        }
        body.push_str("fn corriger_calendrier() {}\n");
        let f = Excerpts::new("exemple.rs".into(), &body);
        let text = f.excerpt("corriger calendrier", 256);
        assert!(text.contains("corriger_calendrier"));
        assert!(count(&text) <= 256);
        assert!(count(&text) < f.tokens);
        println!(
            "Exemple généré : {} jetons entiers, {} avec extraits",
            f.tokens,
            count(&text)
        );
    }
    #[test]
    fn empty_match() {
        let f = Excerpts::new("x".into(), &"a".repeat(30000));
        assert!(f.excerpt("b", 128).is_empty());
    }
}
