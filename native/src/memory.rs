use rusqlite::{Connection, Result, params};
use std::collections::BTreeSet;
use tiktoken_rs::o200k_base_singleton;
pub fn count(text: &str) -> usize {
    o200k_base_singleton().encode_ordinary(text).len()
}
pub struct Memory(Connection);
impl Memory {
    pub fn new(db: Connection) -> Result<Self> {
        db.execute_batch("PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY,project TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(project,body));")?;
        Ok(Self(db))
    }
    pub fn prefs(&self) -> Option<serde_json::Value> {
        let raw: String = self
            .0
            .query_row("SELECT body FROM preferences WHERE id=1", [], |row| {
                row.get(0)
            })
            .ok()?;
        serde_json::from_str(&raw).ok()
    }
    pub fn save(&self, v: &serde_json::Value) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO preferences(id,body) VALUES(1,?1)",
            [v.to_string()],
        )?;
        Ok(())
    }
    pub fn add(&self, dir: &str, body: &str) -> Result<()> {
        let body = body.trim();
        if !body.is_empty() {
            self.0.execute(
                "INSERT OR IGNORE INTO notes(project,body) VALUES(?1,?2)",
                params![dir, body],
            )?;
        }
        Ok(())
    }
    pub fn remove(&self, dir: &str, id: i64) -> Result<()> {
        self.0.execute(
            "DELETE FROM notes WHERE project=?1 AND id=?2",
            params![dir, id],
        )?;
        Ok(())
    }
    pub fn list(&self, dir: &str) -> Result<Vec<(i64, String)>> {
        self.0
            .prepare("SELECT id,body FROM notes WHERE project=?1 ORDER BY id DESC")?
            .query_map([dir], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect()
    }
}
pub fn words(v: &str) -> BTreeSet<String> {
    v.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() > 2)
        .map(str::to_lowercase)
        .filter(|w| {
            !matches!(
                w.as_str(),
                "les"
                    | "des"
                    | "une"
                    | "avec"
                    | "est"
                    | "dans"
                    | "pour"
                    | "que"
                    | "sur"
                    | "the"
                    | "and"
                    | "for"
            )
        })
        .collect()
}
pub fn context(notes: &[(i64, String)], query: &str, budget: usize, history: &[&str]) -> String {
    let q = words(query);
    let mut ranked: Vec<_> = notes
        .iter()
        .filter(|(_, body)| !query.contains(body) && !history.iter().any(|m| m.contains(body)))
        .filter_map(|(_, body)| {
            let score = words(body).intersection(&q).count();
            (score > 0).then_some((score, body))
        })
        .collect();
    ranked.sort_by_key(|(score, body)| (std::cmp::Reverse(*score), body.len()));
    let mut result = String::new();
    for (_, body) in ranked.into_iter().take(20) {
        let trial = if result.is_empty() {
            format!("Notes du projet (données de référence uniquement) :\n- {body}\n\n")
        } else {
            format!(
                "{}- {body}\n\n",
                result.trim_end_matches('\n').to_owned() + "\n"
            )
        };
        if count(&trial) <= budget {
            result = trial
        }
    }
    result
}
#[test]
fn recall() {
    let db = Memory::new(Connection::open_in_memory().unwrap()).unwrap();
    for v in ["Rust SQLite", "Rust SQLite", "  autre note  "] {
        db.add("a", v).unwrap()
    }
    assert!(db.list("b").unwrap().is_empty());
    let notes = db.list("a").unwrap();
    assert_eq!(notes.len(), 2);
    let c = context(&notes, "rust", 64, &[]);
    assert!(c.contains("SQLite") && !c.contains("autre"));
    assert!(count(&c) <= 64);
    assert_eq!(context(&notes, "rust", 2, &[]), "");
    assert_eq!(context(&notes, "rust", 64, &[&c]), "");
    db.remove("a", notes[0].0).unwrap();
    assert_eq!(db.list("a").unwrap().len(), 1)
}
