//! Windows speech synthesis runs off the UI thread, with plain text only.
use super::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::{
    Arc, LazyLock,
    atomic::{AtomicU64, Ordering},
    mpsc,
};
use windows::{
    Media::SpeechSynthesis::SpeechSynthesizer,
    Storage::Streams::DataReader,
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
    core::HSTRING,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Options {
    pub auto: bool,
    pub children: bool,
    pub voice: String,
    pub speed: f64,
    pub pitch: f64,
    pub volume: f64,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            auto: false,
            children: false,
            voice: String::new(),
            speed: 1.,
            pitch: 1.,
            volume: 1.,
        }
    }
}
pub fn text(msg: &V) -> String {
    items(&msg["content"])
        .iter()
        .filter(|v| v["type"] == "text")
        .map(|v| s(v, "text").trim())
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}
pub fn answer(messages: &V) -> Option<(String, String)> {
    let mut ended = false;
    for m in items(messages).iter().rev() {
        match s(m, "type") {
            "user" => return None,
            "idle" if ended => return None,
            "idle" => ended = true,
            "assistant" => {
                let body = text(m);
                if !body.is_empty() {
                    return Some((s(m, "id").to_owned(), body));
                }
            }
            _ => (),
        }
    }
    None
}
fn clean(input: &str) -> Vec<String> {
    static LINK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])").unwrap());
    static CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\x60[^\x60]{49,}\x60").unwrap());
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"</?[A-Za-z][^>]*>|[*#|\x60~]+").unwrap());
    let mut fence = None;
    let mut parts = Vec::new();
    let mut buf = String::new();
    for line in input.lines().map(str::trim) {
        let ch = line.chars().next().unwrap_or(' ');
        let n = line.chars().take_while(|v| *v == ch).count();
        if let Some((c, len)) = fence {
            if ch == c && n >= len {
                fence = None
            }
            continue;
        }
        if matches!(ch, '~' | '\x60') && n >= 3 {
            fence = Some((ch, n));
            buf.push_str(" Bloc de code. ");
            continue;
        }
        let line = LINK.replace_all(line, "$1");
        let line = CODE.replace_all(&line, "code");
        let line = TAG.replace_all(&line, " ");
        for word in line.split_whitespace() {
            if word == "-" || word == ">" || word.chars().all(|c| matches!(c, '-' | ':')) {
                continue;
            }
            let mut spoken = word.to_owned();
            if word.starts_with("https://")
                || word.starts_with("http://")
                || word.starts_with("www.")
            {
                let url = if word.starts_with("www.") {
                    format!("https://{word}")
                } else {
                    word.to_owned()
                };
                if let Ok(url) = url::Url::parse(&url) {
                    spoken = format!(
                        "lien vers {}",
                        url.host_str()
                            .unwrap_or_default()
                            .trim_start_matches("www.")
                    )
                }
            } else if word.matches(['/', '\\']).count() >= 2
                && word.chars().any(char::is_alphabetic)
            {
                spoken = word
                    .rsplit(['/', '\\'])
                    .find(|v| !v.is_empty())
                    .unwrap_or_default()
                    .into()
            }
            if spoken.chars().count() > 220 {
                spoken = "code".into()
            }
            if buf.len() + spoken.len() > 320 && !buf.trim().is_empty() {
                parts.push(std::mem::take(&mut buf))
            }
            if !buf.is_empty() {
                buf.push(' ')
            }
            buf.push_str(&spoken);
            if buf.len() > 130 && buf.ends_with(['.', '!', '?']) {
                parts.push(std::mem::take(&mut buf))
            }
        }
        if !buf.is_empty() && !buf.ends_with(['.', '!', '?', ',', ' ']) {
            buf.push('.')
        }
    }
    if !buf.trim().is_empty() {
        parts.push(buf)
    }
    parts
}
struct Apartment;
impl Apartment {
    fn open() -> Result<Self> {
        // SAFETY: this dedicated worker owns its matching WinRT initialization.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}
fn voices() -> Result<Vec<(String, String)>> {
    let mut list = Vec::new();
    for v in SpeechSynthesizer::AllVoices()? {
        list.push((
            v.Id()?.to_string(),
            format!("{} · {}", v.Language()?, v.DisplayName()?),
        ))
    }
    list.sort_by_key(|(_, name)| (!name.starts_with("fr"), name.clone()));
    Ok(list)
}
fn synth(opts: &Options) -> Result<SpeechSynthesizer> {
    let engine = SpeechSynthesizer::new()?;
    for v in SpeechSynthesizer::AllVoices()? {
        if (opts.voice.is_empty() && v.Language()?.to_string().starts_with("fr"))
            || v.Id()? == opts.voice.as_str()
        {
            engine.SetVoice(&v)?;
            break;
        }
    }
    let settings = engine.Options()?;
    settings.SetSpeakingRate(opts.speed.clamp(0.5, 2.))?;
    settings.SetAudioPitch(opts.pitch.clamp(0.5, 2.))?;
    settings.SetAudioVolume(opts.volume.clamp(0., 1.))?;
    Ok(engine)
}
fn audio(engine: &SpeechSynthesizer, part: &str) -> Result<Vec<u8>> {
    let stream = engine
        .SynthesizeTextToStreamAsync(&HSTRING::from(part))?
        .get()?;
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let size = reader.LoadAsync(stream.Size()?.try_into()?)?.get()?;
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}
fn play(body: &str, options: &Options, cancelled: impl Fn() -> bool) -> Result<()> {
    let engine = synth(options)?;
    let device = rodio::OutputStreamBuilder::open_default_stream()?;
    let sink = rodio::Sink::connect_new(device.mixer());
    for part in clean(body) {
        if cancelled() {
            return Ok(());
        }
        let bytes = audio(&engine, &part)?;
        if cancelled() {
            return Ok(());
        }
        sink.append(rodio::Decoder::try_from(std::io::Cursor::new(bytes))?);
        while sink.len() > 1 {
            if cancelled() {
                sink.stop();
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(25))
        }
    }
    while !sink.empty() {
        if cancelled() {
            sink.stop();
            break;
        }
        std::thread::sleep(Duration::from_millis(25))
    }
    Ok(())
}
enum Response {
    Voices(Vec<(String, String)>),
    Error(String),
    Done(u64),
}
pub struct Speaker {
    tx: mpsc::Sender<(u64, String, Options)>,
    rx: mpsc::Receiver<Response>,
    generation: Arc<AtomicU64>,
    pub voices: Vec<(String, String)>,
    pub opts: Options,
    pub current: String,
    pub error: String,
    queue: std::collections::VecDeque<(String, String)>,
}
impl Drop for Speaker {
    fn drop(&mut self) {
        self.stop()
    }
}
impl Speaker {
    pub fn new() -> Self {
        let (tx, jobs) = mpsc::channel::<(u64, String, Options)>();
        let (out, rx) = mpsc::channel();
        let generation = Arc::new(AtomicU64::default());
        let active = generation.clone();
        std::thread::spawn(move || {
            let _apt = match Apartment::open() {
                Ok(a) => a,
                Err(e) => {
                    let _ = out.send(Response::Error(e.to_string()));
                    return;
                }
            };
            match voices() {
                Ok(v) => {
                    let _ = out.send(Response::Voices(v));
                }
                Err(e) => {
                    let _ = out.send(Response::Error(e.to_string()));
                }
            }
            for (id, body, options) in jobs {
                let cancelled = || active.load(Ordering::Acquire) != id;
                if cancelled() {
                    continue;
                }
                if let Err(e) = play(&body, &options, cancelled)
                    && !cancelled()
                {
                    let _ = out.send(Response::Error(e.to_string()));
                }
                let _ = out.send(Response::Done(id));
            }
        });
        Self {
            tx,
            rx,
            generation,
            voices: vec![],
            opts: Options::default(),
            current: String::new(),
            error: String::new(),
            queue: Default::default(),
        }
    }
    pub fn stop(&mut self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
        self.current.clear();
        self.queue.clear()
    }
    pub fn toggle(&mut self, key: &str, body: String) {
        let stop = self.current == key;
        self.stop();
        if !stop {
            self.add(key, body)
        }
    }
    pub fn add(&mut self, key: &str, body: String) {
        if body.trim().is_empty() {
            return;
        }
        self.queue.push_back((key.to_owned(), body));
        self.update()
    }
    pub fn update(&mut self) {
        for msg in self.rx.try_iter() {
            match msg {
                Response::Voices(v) => self.voices = v,
                Response::Error(e) => self.error = e,
                Response::Done(id) if id == self.generation.load(Ordering::Acquire) => {
                    self.current.clear()
                }
                _ => {}
            }
        }
        if self.current.is_empty()
            && let Some((key, body)) = self.queue.pop_front()
        {
            self.error.clear();
            let id = self.generation.fetch_add(1, Ordering::AcqRel) + 1;
            if self.tx.send((id, body, self.opts.clone())).is_ok() {
                self.current = key
            } else {
                self.error = "Synthèse vocale indisponible.".into()
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn markdown() {
        let cleaned = clean(
            "## Bonjour [site](https://a.fr/privé)\n~~~\nsecret\n~~~\nhttps://exemple.fr/contact",
        )
        .join(" ");
        assert!(!cleaned.contains("secret"));
        assert!(
            cleaned.contains("Bonjour site")
                && cleaned.contains("exemple.fr")
                && !cleaned.contains("contact")
        )
    }
    #[test]
    fn end_of_turn() {
        let mut v = json!([{"type":"assistant","id":"a","content":[{"type":"reasoning","text":"non"},{"type":"text","text":"oui"}]},{"type":"idle"}]);
        assert_eq!(answer(&v).unwrap().1, "oui");
        v.as_array_mut().unwrap().push(json!({"type":"user"}));
        assert!(answer(&v).is_none())
    }
    #[test]
    #[ignore = "Uses a local Windows voice without playing audio"]
    fn windows_voice() -> Result<()> {
        let _apt = Apartment::open()?;
        let list = voices()?;
        assert!(!list.is_empty());
        println!("{} Windows voices", list.len());
        let engine = synth(&Options::default())?;
        let wave = audio(&engine, "Bonjour, je suis Lutin.")?;
        assert!(wave.len() > 2000);
        let _decoder = rodio::Decoder::try_from(std::io::Cursor::new(wave))?;
        Ok(())
    }
}
