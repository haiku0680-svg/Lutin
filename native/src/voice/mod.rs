//! Dictée locale. Le périphérique reste fermé jusqu'au clic sur « Dicter ».
mod assets;
pub(crate) mod download;
mod transcribe;
use assets::{ENGINE_ARCHIVE, ENGINE_VERSION, Layout, MODEL};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use download::DownloadError;
use eframe::egui::{self, Ui};
use std::{
    fs,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::{self, Receiver},
    },
    time::{Duration, Instant},
};
use transcribe::Language;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);
struct Progress {
    step: &'static str,
    received: u64,
    total: u64,
}

struct Reporter<'a> {
    emit: &'a mut dyn FnMut(Progress),
    total: u64,
    last: Option<Instant>,
}

impl Reporter<'_> {
    fn report(&mut self, step: &'static str, received: u64, force: bool) {
        let due = self
            .last
            .is_none_or(|last| last.elapsed() >= PROGRESS_INTERVAL);
        if !(force || due || received >= self.total) {
            return;
        }
        self.last = Some(Instant::now());
        (self.emit)(Progress {
            step,
            received,
            total: self.total,
        });
    }
}

fn install(
    layout: &Layout,
    cancel: &AtomicBool,
    emit: &mut dyn FnMut(Progress),
) -> Result<(), DownloadError> {
    fs::create_dir_all(layout.root())?;
    let need_engine = !layout.engine_ready();
    let need_model = !layout.model_ready();
    let engine_bytes = if need_engine { ENGINE_ARCHIVE.size } else { 0 };
    let total = engine_bytes + if need_model { MODEL.size } else { 0 };
    let mut reporter = Reporter {
        emit,
        total,
        last: None,
    };
    let agent = download::agent();

    if need_engine {
        let archive = layout.download(&ENGINE_ARCHIVE);
        let reusable = archive.is_file()
            && download::sha256_file(&archive).is_ok_and(|digest| digest == ENGINE_ARCHIVE.sha256);
        if !reusable {
            let partial = layout.partial(&ENGINE_ARCHIVE);
            download::fetch(
                &agent,
                &ENGINE_ARCHIVE,
                &partial,
                &archive,
                cancel,
                &mut |received| {
                    reporter.report("engine", received, false);
                },
            )?;
        }
        reporter.report("install", engine_bytes, true);
        download::install_engine(layout, &archive)?;
    }
    if need_model {
        download::fetch(
            &agent,
            &MODEL,
            &layout.partial(&MODEL),
            &layout.model(),
            cancel,
            &mut |received| {
                reporter.report("model", engine_bytes + received, false);
            },
        )?;
    }
    Ok(())
}

fn wav(samples: &[f32], rate: u32) -> Vec<u8> {
    let n = samples.len() * 16000 / rate as usize;
    let len = (n * 2) as u32;
    let mut out = Vec::with_capacity(n * 2 + 44);
    out.extend(b"RIFF");
    out.extend((36 + len).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend([1, 0, 1, 0]);
    out.extend(16000u32.to_le_bytes());
    out.extend(32000u32.to_le_bytes());
    out.extend([2, 0, 16, 0]);
    out.extend(b"data");
    out.extend(len.to_le_bytes());
    for i in 0..n {
        let a = i * rate as usize / 16000;
        let b = (i + 1) * rate as usize / 16000;
        let sample = if a < b {
            samples[a..b].iter().sum::<f32>() / (b - a) as f32
        } else {
            samples[a]
        };
        out.extend(((sample.clamp(-1., 1.) * 32767.) as i16).to_le_bytes())
    }
    out
}
struct Mic {
    stream: cpal::Stream,
    samples: Arc<Mutex<Vec<f32>>>,
    level: Arc<AtomicU32>,
    err: Receiver<String>,
    rate: u32,
    start: Instant,
}
impl Mic {
    fn capture() -> Result<Self, String> {
        let dev = cpal::default_host()
            .default_input_device()
            .ok_or("Aucun microphone Windows.")?;
        let cfg = dev.default_input_config().map_err(|e| e.to_string())?;
        match cfg.sample_format() {
            cpal::SampleFormat::F32 => Self::open::<f32>(&dev, &cfg.into()),
            cpal::SampleFormat::I16 => Self::open::<i16>(&dev, &cfg.into()),
            cpal::SampleFormat::U16 => Self::open::<u16>(&dev, &cfg.into()),
            cpal::SampleFormat::I32 => Self::open::<i32>(&dev, &cfg.into()),
            _ => Err("Format du microphone non pris en charge.".into()),
        }
    }
    fn open<T: cpal::SizedSample + Copy>(
        dev: &cpal::Device,
        cfg: &cpal::StreamConfig,
    ) -> Result<Self, String>
    where
        f32: cpal::FromSample<T>,
    {
        let rate = cfg.sample_rate.0;
        let ch = cfg.channels as usize;
        let samples = Arc::new(Mutex::new(Vec::new()));
        let level = Arc::new(AtomicU32::new(0));
        let buffer = samples.clone();
        let meter = level.clone();
        let (tx, err) = mpsc::channel();
        let stream = dev
            .build_input_stream(
                cfg,
                move |data: &[T], _| {
                    let Ok(mut buf) = buffer.lock() else { return };
                    let mut peak = 0f32;
                    for frame in data.chunks_exact(ch) {
                        if buf.len() >= rate as usize * 600 {
                            break;
                        }
                        let x =
                            frame.iter().map(|&v| v.to_sample::<f32>()).sum::<f32>() / ch as f32;
                        peak = peak.max(x.abs());
                        buf.push(x)
                    }
                    meter.store((peak.sqrt() * 100.) as u32, Ordering::Relaxed);
                },
                move |e| {
                    let _ = tx.send(e.to_string());
                },
                None,
            )
            .map_err(|e| e.to_string())?;
        stream.play().map_err(|e| e.to_string())?;
        Ok(Self {
            stream,
            samples,
            level,
            err,
            rate,
            start: Instant::now(),
        })
    }
}
enum Msg {
    Progress(Progress),
    Complete(Result<Option<String>, String>),
}
pub struct Voice {
    root: PathBuf,
    pub ready: bool,
    pub auto: bool,
    setup: bool,
    mic: Option<Mic>,
    worker: Option<Receiver<Msg>>,
    cancel: Arc<AtomicBool>,
    progress: Option<Progress>,
    pub notice: String,
}
impl Drop for Voice {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
    }
}
impl Voice {
    pub fn new(root: PathBuf) -> Self {
        let l = Layout::new(root.clone());
        Self {
            root,
            ready: l.engine_ready() && l.model_ready(),
            auto: false,
            setup: false,
            mic: None,
            worker: None,
            cancel: Arc::default(),
            progress: None,
            notice: String::new(),
        }
    }
    pub fn busy(&self) -> bool {
        self.mic.is_some() || self.worker.is_some()
    }
    pub fn download(&mut self) {
        let (tx, rx) = mpsc::channel();
        self.worker = Some(rx);
        self.cancel = Arc::default();
        let stop = self.cancel.clone();
        let layout = Layout::new(self.root.clone());
        self.progress = Some(Progress {
            step: "engine",
            received: 0,
            total: 1,
        });
        std::thread::spawn(move || {
            let result = install(&layout, &stop, &mut |p| {
                let _ = tx.send(Msg::Progress(p));
            })
            .map(|_| None)
            .map_err(|e| e.message());
            let _ = tx.send(Msg::Complete(result));
        });
    }
    fn finish(&mut self) {
        let Some(mic) = self.mic.take() else { return };
        drop(mic.stream);
        let (tx, rx) = mpsc::channel();
        self.worker = Some(rx);
        let lang = Language::parse(if self.auto { "auto" } else { "fr" }).unwrap();
        let layout = Layout::new(self.root.clone());
        std::thread::spawn(move || {
            let samples = mic.samples.lock().unwrap();
            let result = if samples.len() < mic.rate as usize / 3
                || samples.iter().all(|v| v.abs() < 0.001)
            {
                Err("Aucune voix détectée. Vérifiez le microphone.".into())
            } else {
                transcribe::run(&layout, &wav(&samples, mic.rate), lang).map(Some)
            };
            let _ = tx.send(Msg::Complete(result));
        });
    }
    pub fn update(&mut self, ctx: &egui::Context, draft: &mut String) {
        if self.busy() {
            ctx.request_repaint_after(Duration::from_millis(70))
        }
        if let Some(m) = &self.mic {
            if let Ok(e) = m.err.try_recv() {
                self.notice = e;
                self.mic = None
            } else if m.start.elapsed() >= transcribe::MAX_AUDIO {
                self.finish()
            }
        }
        while let Some(rx) = &self.worker {
            match rx.try_recv() {
                Ok(Msg::Progress(p)) => self.progress = Some(p),
                Err(mpsc::TryRecvError::Empty) => break,
                result => {
                    self.worker = None;
                    self.progress = None;
                    match result {
                        Ok(Msg::Complete(Ok(Some(text)))) => {
                            if !text.is_empty() {
                                if !draft.is_empty() && !draft.ends_with(char::is_whitespace) {
                                    draft.push(' ')
                                }
                                draft.push_str(&text)
                            } else {
                                self.notice = "Aucun texte reconnu.".into()
                            }
                        }
                        Ok(Msg::Complete(Ok(None))) => {
                            self.ready = true;
                            self.notice =
                                "Dictée prête. Cliquez sur Dicter pour activer le micro.".into()
                        }
                        Ok(Msg::Complete(Err(e))) => self.notice = e,
                        _ => self.notice = "Dictée interrompue.".into(),
                    }
                }
            }
        }
    }
    pub fn remove(&mut self) -> Result<(), String> {
        if self.busy() {
            return Err("Dictée en cours.".into());
        }
        let layout = Layout::new(self.root.clone());
        if self.root.file_name().and_then(|n| n.to_str()) != Some("whisper")
            || self.root.is_symlink()
        {
            return Err("Dossier inattendu.".into());
        }
        for path in [
            layout.model(),
            layout.partial(&MODEL),
            layout.partial(&ENGINE_ARCHIVE),
            layout.download(&ENGINE_ARCHIVE),
        ] {
            if path.is_file() {
                fs::remove_file(path).map_err(|e| e.to_string())?
            }
        }
        let bin = layout.bin_dir();
        if bin.is_dir() && !bin.is_symlink() {
            for entry in fs::read_dir(&bin).map_err(|e| e.to_string())?.flatten() {
                let name = entry.file_name();
                let n = name.to_string_lossy();
                if assets::is_engine_file(&n) || n == assets::MARKER_NAME {
                    fs::remove_file(entry.path()).map_err(|e| e.to_string())?
                }
            }
        }
        self.ready = false;
        Ok(())
    }
    pub fn toggle(&mut self) {
        if self.mic.is_some() {
            self.finish();
            return;
        }
        if self.worker.is_some() {
            return;
        }
        self.notice.clear();
        if self.ready {
            match Mic::capture() {
                Ok(m) => self.mic = Some(m),
                Err(e) => self.notice = e,
            }
        } else {
            self.setup = true
        }
    }
    pub fn ui(&mut self, ui: &mut Ui, accent: egui::Color32, motion: bool) {
        if let Some(mic) = &self.mic {
            let (dot, _) = ui.allocate_exact_size(egui::Vec2::splat(4.), egui::Sense::hover());
            if !motion || (crate::effects::clock(ui, 400) / 400).is_multiple_of(2) {
                ui.painter()
                    .rect_filled(dot, 0, ui.visuals().error_fg_color);
            }
            let n = mic.level.load(Ordering::Relaxed) / 8;
            let (rect, _) = ui.allocate_exact_size(egui::vec2(60., 18.), egui::Sense::hover());
            for i in 0..12 {
                let h = if i < n { (n - i) as f32 + 5. } else { 3. };
                ui.painter().rect_filled(
                    egui::Rect::from_center_size(
                        rect.left_center() + egui::vec2(2. + 5. * i as f32, 0.),
                        egui::vec2(3., h),
                    ),
                    0,
                    if i < n {
                        accent
                    } else {
                        ui.visuals().weak_text_color()
                    },
                );
            }
            let sec = mic.start.elapsed().as_secs();
            if ui
                .button(format!("Transcrire  {}:{:02}", sec / 60, sec % 60))
                .clicked()
            {
                self.finish()
            }
            if ui.button("Annuler").clicked() {
                self.mic = None
            }
        } else if let Some(p) = &self.progress {
            ui.label(match p.step {
                "engine" => "Moteur",
                "install" => "Extraction",
                _ => "Modèle",
            });
            ui.add(
                egui::ProgressBar::new(p.received as f32 / p.total.max(1) as f32)
                    .desired_width(120.)
                    .show_percentage(),
            );
            if ui.button("Annuler").clicked() {
                self.cancel.store(true, Ordering::Relaxed)
            }
        } else if self.worker.is_some() {
            crate::effects::loader(ui, accent, motion);
            ui.label("Transcription locale…");
        } else {
            if ui
                .button("Dicter")
                .on_hover_text("Microphone par défaut de Windows · transcription locale")
                .clicked()
            {
                self.toggle();
            }
            ui.menu_button(if self.auto { "Auto" } else { "FR" }, |ui| {
                ui.selectable_value(&mut self.auto, false, "Français");
                ui.selectable_value(&mut self.auto, true, "Détection automatique");
                if ui.button("Moteur de dictée").clicked() {
                    self.setup = true;
                    ui.close_menu()
                }
            });
        }
        if self.setup {
            let mut hide = false;
            egui::Window::new("Dictée locale").collapsible(false).resizable(false).show(ui.ctx(),|ui|{
 ui.label(format!("Whisper {ENGINE_VERSION}  ·  modèle multilingue base"));
 if self.ready{ui.label(format!("Installé · {} Mo",assets::disk_usage(&self.root).unwrap_or_default()/1_000_000));}
 else{ui.label("Téléchargement initial de 157 Mo. Ensuite, tout fonctionne hors ligne.");if ui.button("Installer").clicked(){hide=true;self.download()}}
 ui.label("Le texte est inséré dans le brouillon. Relisez-le avant l’envoi.");
 if ui.button("Fermer").clicked(){hide=true}
 });
            if hide {
                self.setup = false
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resampling() {
        for rate in [8000, 16000, 44100, 48000] {
            let data = wav(&vec![0.5; rate], rate as u32);
            assert_eq!(
                transcribe::wav_duration(&data).unwrap(),
                Duration::from_secs(1)
            );
            assert_eq!(data.len(), 32044)
        }
    }
    #[test]
    #[ignore = "Télécharge les ressources locales de dictée et teste Whisper sans micro"]
    fn offline_engine() {
        let layout = Layout::new(dirs::data_local_dir().unwrap().join("LutinStudio/whisper"));
        install(&layout, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert!(layout.model_ready() && layout.engine_ready());
        transcribe::run(&layout, &wav(&vec![0.; 32000], 16000), Language::French).unwrap();
    }
}
