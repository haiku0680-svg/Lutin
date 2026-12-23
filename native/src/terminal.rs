//! Pseudo-console Windows locale. Aucun lien entre les octets du PTY et le moteur IA.
use crate::skin::Theme;
use eframe::egui::{self, Color32, Context, Event, Key, Ui, vec2};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::{
    io::{Read, Write},
    sync::{Arc, Mutex, mpsc},
    time::Duration,
};

struct Tab {
    title: String,
    dir: String,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    tx: mpsc::SyncSender<Vec<u8>>,
    pty: Box<dyn MasterPty + Send>,
    parser: Arc<Mutex<vt100::Parser>>,
    exit: Option<u32>,
    selection: Option<(usize, usize)>,
}
impl Drop for Tab {
    fn drop(&mut self) {
        if self.exit.is_none() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}
fn dimensions(rows: u16, cols: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}
impl Tab {
    fn new(dir: &str, cmd: bool, ctx: &Context) -> Result<Self, Box<dyn std::error::Error>> {
        let pair = native_pty_system().openpty(dimensions(24, 96))?;
        let path =
            std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows introuvable")?)
                .join("System32");
        let mut shell = CommandBuilder::new(path.join(if cmd {
            "cmd.exe"
        } else {
            r"WindowsPowerShell\v1.0\powershell.exe"
        }));
        if cmd {
            shell.arg("/D")
        } else {
            shell.arg("-NoLogo")
        }
        shell.cwd(dir);
        shell.env("TERM", "xterm-256color");
        let mut reader = pair.master.try_clone_reader()?;
        let mut writer = pair.master.take_writer()?;
        let child = pair.slave.spawn_command(shell)?;
        drop(pair.slave);
        let parser = Arc::new(Mutex::new(vt100::Parser::new(24, 96, 4000)));
        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(256);
        let answer = tx.clone();
        let screen = parser.clone();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let mut data = [0; 16384];
            let mut matched = 0;
            while let Ok(n) = reader.read(&mut data) {
                if n == 0 {
                    break;
                }
                // ConPTY utilise INHERIT_CURSOR et attend la réponse DSR même au démarrage.
                let mut parser = screen.lock().unwrap();
                let mut start = 0;
                for (i, &byte) in data[..n].iter().enumerate() {
                    matched = if byte == b"\x1b[6n"[matched] {
                        matched + 1
                    } else {
                        usize::from(byte == 27)
                    };
                    if matched == 4 {
                        parser.process(&data[start..=i]);
                        start = i + 1;
                        matched = 0;
                        let (row, col) = parser.screen().cursor_position();
                        let _ =
                            answer.try_send(format!("\x1b[{};{}R", row + 1, col + 1).into_bytes());
                    }
                }
                parser.process(&data[start..n]);
                drop(parser);
                ctx.request_repaint_after(Duration::from_millis(16));
            }
            ctx.request_repaint();
        });

        std::thread::spawn(move || {
            for bytes in rx {
                if writer
                    .write_all(&bytes)
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break;
                }
            }
        });
        Ok(Self {
            title: if cmd {
                "CMD".into()
            } else {
                "PowerShell".into()
            },
            dir: dir.into(),
            pty: pair.master,
            child,
            parser,
            tx,
            exit: None,
            selection: None,
        })
    }
    fn ui(&mut self, ui: &mut Ui, theme: Theme, motion: bool, focus: bool) -> Result<(), String> {
        if self.exit.is_none() {
            self.exit = self
                .child
                .try_wait()
                .map_err(|e| e.to_string())?
                .map(|e| e.exit_code())
        }
        let font = egui::FontId::monospace(13.);
        let cw = ui.fonts(|f| f.glyph_width(&font, 'M'));
        let ch = 18.;
        let size = ui.available_size().max(vec2(32., 36.));
        let (r, resp) = ui.allocate_exact_size(size, egui::Sense::click_and_drag());
        if resp.clicked() || resp.drag_started() || focus {
            resp.request_focus()
        }
        let painter = ui.painter_at(r);
        let c = theme.c;
        painter.rect_filled(r, 0, c[5]);
        let cols = ((size.x - 12.) / cw).clamp(2., 400.) as u16;
        let rows = ((size.y - 8.) / ch).clamp(2., 140.) as u16;
        let mut lock = self.parser.lock().unwrap();
        let screen = lock.screen_mut();
        if screen.size() != (rows, cols) {
            self.pty
                .resize(dimensions(rows, cols))
                .map_err(|e| e.to_string())?;
            screen.set_size(rows, cols);
            self.selection = None;
        }
        if resp.hovered() {
            let delta = ui.input(|i| i.raw_scroll_delta.y);
            if delta != 0. {
                screen.set_scrollback(
                    (screen.scrollback() as isize + delta.signum() as isize * 3).max(0) as usize,
                );
                self.selection = None
            }
        }
        let origin = r.min + vec2(6., 4.);
        if resp.clicked() {
            self.selection = None
        }
        if resp.dragged()
            && let Some(p) = resp.interact_pointer_pos()
        {
            let pos = |p: egui::Pos2| {
                (((p.y - origin.y) / ch) as usize).min(rows as usize - 1) * cols as usize
                    + (((p.x - origin.x) / cw) as usize).min(cols as usize - 1)
            };
            let start = ui.input(|i| i.pointer.press_origin()).unwrap_or(p);
            self.selection = Some((pos(start).min(pos(p)), pos(start).max(pos(p))))
        }
        if resp.has_focus() {
            ui.memory_mut(|m| {
                m.set_focus_lock_filter(
                    resp.id,
                    egui::EventFilter {
                        tab: true,
                        horizontal_arrows: true,
                        vertical_arrows: true,
                        escape: true,
                    },
                )
            });
            let events = ui.input(|i| i.events.clone());
            let mut data = String::new();
            for ev in events {
                match ev {
                    Event::Key {
                        key: Key::Escape,
                        pressed: true,
                        modifiers,
                        ..
                    } if modifiers.shift => {
                        resp.surrender_focus();
                        break;
                    }
                    Event::Copy if self.selection.is_some() || ui.input(|i| i.modifiers.shift) => {
                        ui.ctx().copy_text(selected(screen, self.selection))
                    }
                    Event::Copy => data.push('\x03'),
                    Event::Cut => data.push('\x18'),
                    Event::Paste(value) => {
                        if screen.bracketed_paste() {
                            data.push_str("\x1b[200~");
                            data.push_str(&value);
                            data.push_str("\x1b[201~")
                        } else {
                            data.push_str(&value.replace("\r\n", "\n").replace('\n', "\r"))
                        }
                    }
                    Event::Text(text) => data.push_str(&text),
                    Event::Key {
                        key,
                        pressed: true,
                        modifiers,
                        ..
                    } => {
                        if modifiers.ctrl && !modifiers.alt && key >= Key::A && key <= Key::Z {
                            if key == Key::C && modifiers.shift {
                                ui.ctx().copy_text(selected(screen, self.selection))
                            } else if !matches!(key, Key::C | Key::V | Key::X) {
                                data.push((key as u8 - Key::A as u8 + 1) as char)
                            }
                        } else {
                            data.push_str(sequence(key, modifiers.shift))
                        }
                    }
                    _ => {}
                }
            }
            if !data.is_empty() && self.exit.is_none() {
                self.selection = None;
                screen.set_scrollback(0);
                self.tx
                    .try_send(data.into_bytes())
                    .map_err(|_| "Terminal indisponible ou saturé.")?
            }
        }
        let cursor = screen.cursor_position();
        for y in 0..rows {
            for x in 0..cols {
                let i = (y as usize) * cols as usize + x as usize;
                let cell = screen.cell(y, x).unwrap();
                let pos = origin + vec2(x as f32 * cw, y as f32 * ch);
                let mut fg = color(cell.fgcolor(), c[8]);
                let mut bg = color(cell.bgcolor(), c[5]);
                if cell.inverse() {
                    std::mem::swap(&mut fg, &mut bg)
                }
                if self.selection.is_some_and(|(a, b)| i >= a && i <= b) {
                    bg = c[11];
                    fg = c[12]
                }
                if bg != c[5] {
                    painter.rect_filled(egui::Rect::from_min_size(pos, vec2(cw, ch)), 0, bg);
                }
                if cell.has_contents() {
                    painter.text(
                        pos,
                        egui::Align2::LEFT_TOP,
                        cell.contents(),
                        font.clone(),
                        if cell.dim() {
                            fg.gamma_multiply(0.65)
                        } else {
                            fg
                        },
                    );
                }
                if cell.underline() {
                    painter.hline(
                        pos.x..=pos.x + cw,
                        pos.y + ch - 1.,
                        egui::Stroke::new(1_f32, fg),
                    );
                }
                if cursor == (y, x)
                    && screen.scrollback() == 0
                    && !screen.hide_cursor()
                    && resp.has_focus()
                    && crate::effects::blink(ui, motion)
                {
                    painter.rect_filled(egui::Rect::from_min_size(pos, vec2(2., ch)), 0, c[11]);
                }
            }
        }
        if screen.scrollback() > 0 {
            painter.text(
                r.right_top(),
                egui::Align2::RIGHT_TOP,
                format!("↑ {}", screen.scrollback()),
                font,
                c[11],
            );
        }
        Ok(())
    }
}
fn selected(screen: &vt100::Screen, range: Option<(usize, usize)>) -> String {
    let Some((a, b)) = range else {
        return screen.contents();
    };
    let cols = screen.size().1 as usize;
    let mut text = String::new();
    for i in a..=b {
        if i != a && i % cols == 0 {
            text.push('\n')
        }
        if let Some(cell) = screen.cell((i / cols) as u16, (i % cols) as u16) {
            if cell.has_contents() {
                text.push_str(cell.contents())
            } else if !cell.is_wide_continuation() {
                text.push(' ')
            }
        }
    }
    text.lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
}
fn sequence(key: Key, shift: bool) -> &'static str {
    match key {
        Key::Enter => "\r",
        Key::Backspace => "\x7f",
        Key::Tab if shift => "\x1b[Z",
        Key::Tab => "\t",
        Key::Escape => "\x1b",
        Key::ArrowUp => "\x1b[A",
        Key::ArrowDown => "\x1b[B",
        Key::ArrowRight => "\x1b[C",
        Key::ArrowLeft => "\x1b[D",
        Key::Home => "\x1b[H",
        Key::End => "\x1b[F",
        Key::Delete => "\x1b[3~",
        Key::Insert => "\x1b[2~",
        Key::PageUp => "\x1b[5~",
        Key::PageDown => "\x1b[6~",
        _ => "",
    }
}
fn color(v: vt100::Color, default: Color32) -> Color32 {
    match v {
        vt100::Color::Default => default,
        vt100::Color::Rgb(r, g, b) => Color32::from_rgb(r, g, b),
        vt100::Color::Idx(i) => {
            if i < 16 {
                let n = [
                    0x20202a, 0xff7169, 0x80e49d, 0xffcc66, 0x82aaff, 0xbf98ff, 0x72dded, 0xd4d3df,
                    0x838292, 0xff9a91, 0xaff4a4, 0xffe994, 0xa1c6ff, 0xe3b4ff, 0x9ffaff, 0xffffff,
                ][i as usize];
                Color32::from_rgb((n >> 16) as u8, (n >> 8) as u8, n as u8)
            } else if i >= 232 {
                Color32::from_gray(8 + (i - 232) * 10)
            } else {
                let j = i - 16;
                let part = |n: u8| if n == 0 { 0 } else { 55 + 40 * n };
                Color32::from_rgb(part(j / 36), part(j / 6 % 6), part(j % 6))
            }
        }
    }
}
#[derive(Default)]
pub struct Terminal {
    pub visible: bool,
    tabs: Vec<Tab>,
    index: usize,
    focus: bool,
    error: String,
}
impl Terminal {
    fn add(&mut self, dir: &str, cmd: bool, ctx: &Context) {
        match Tab::new(dir, cmd, ctx) {
            Ok(t) => {
                self.index = self.tabs.len();
                self.tabs.push(t);
                self.focus = true;
                self.error.clear()
            }
            Err(e) => self.error = e.to_string(),
        }
    }
    pub fn toggle(&mut self, dir: &str, ctx: &Context) {
        self.visible = !self.visible;
        self.focus = self.visible;
        if self.visible && self.tabs.is_empty() {
            self.add(dir, false, ctx)
        }
    }
    pub fn panel(&mut self, ctx: &Context, dir: &str, theme: Theme, motion: bool) {
        if !self.visible {
            return;
        }
        egui::TopBottomPanel::bottom("pty")
            .resizable(true)
            .default_height(222.)
            .min_height(128.)
            .max_height((ctx.screen_rect().height() - 394.).max(128.))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.colored_label(theme.c[11], "TERMINAL");
                    if crate::effects::blink(ui, motion) {
                        ui.colored_label(theme.c[11], "▮");
                    } else {
                        ui.colored_label(egui::Color32::TRANSPARENT, "▮");
                    }
                    if ui.button("+ PowerShell").clicked() {
                        self.add(dir, false, ctx)
                    }
                    if ui.button("+ CMD").clicked() {
                        self.add(dir, true, ctx)
                    }
                    if ui.button("Masquer").clicked() {
                        self.visible = false
                    }
                    ui.small("Local · Maj + Échap pour quitter le clavier");
                    if let Some(t) = self.tabs.get(self.index)
                        && t.dir != dir
                    {
                        ui.colored_label(theme.c[14], format!("Dossier initial · {}", t.dir));
                    }
                });
                let mut close = None;
                egui::ScrollArea::horizontal()
                    .id_salt("terminal-tabs")
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            for (i, t) in self.tabs.iter().enumerate() {
                                let state = t
                                    .exit
                                    .map(|code| format!(" · fin {code}"))
                                    .unwrap_or_default();
                                if ui
                                    .selectable_label(
                                        self.index == i,
                                        format!("{} {}{}", t.title, i + 1, state),
                                    )
                                    .on_hover_text(&t.dir)
                                    .clicked()
                                {
                                    self.index = i;
                                    self.focus = true
                                }
                                if ui
                                    .small_button("×")
                                    .on_hover_text("Fermer ce terminal et arrêter son shell")
                                    .clicked()
                                {
                                    close = Some(i)
                                }
                            }
                        });
                    });
                if let Some(i) = close {
                    self.tabs.remove(i);
                    self.index = self.index.saturating_sub(usize::from(i <= self.index));
                    self.focus = true;
                    if self.tabs.is_empty() {
                        self.visible = false
                    }
                }
                if !self.error.is_empty() {
                    ui.colored_label(theme.c[15], &self.error);
                }
                if let Some(tab) = self.tabs.get_mut(self.index)
                    && let Err(e) = tab.ui(ui, theme, motion, std::mem::take(&mut self.focus))
                {
                    self.error = e
                }
            });
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ansi() {
        let mut p = vt100::Parser::new(3, 10, 5);
        p.process(b"\x1b[31mABC\x1b[0m");
        assert_eq!(selected(p.screen(), Some((0, 1))), "AB");
        assert_eq!(
            p.screen().cell(0, 0).unwrap().fgcolor(),
            vt100::Color::Idx(1)
        );
        assert_eq!(sequence(Key::ArrowUp, false), "\x1b[A")
    }
    #[test]
    fn conpty() {
        for cmd in [true, false] {
            let tab = Tab::new(
                &std::env::temp_dir().display().to_string(),
                cmd,
                &Context::default(),
            )
            .unwrap();
            for _ in 0..100 {
                if !tab
                    .parser
                    .lock()
                    .unwrap()
                    .screen()
                    .contents()
                    .trim()
                    .is_empty()
                {
                    break;
                }
                std::thread::sleep(Duration::from_millis(40))
            }
            let command = if cmd {
                "echo RUST%OS%\r"
            } else {
                "Write-Output ('RUST' + 'Windows_NT')\r"
            };
            tab.tx.send(command.as_bytes().to_vec()).unwrap();
            for _ in 0..120 {
                if tab
                    .parser
                    .lock()
                    .unwrap()
                    .screen()
                    .contents()
                    .contains("RUSTWindows_NT")
                {
                    break;
                }
                std::thread::sleep(Duration::from_millis(80))
            }
            eprintln!(
                "shell cmd={cmd} received {} chars",
                tab.parser.lock().unwrap().screen().contents().len()
            );
            assert!(
                tab.parser
                    .lock()
                    .unwrap()
                    .screen()
                    .contents()
                    .contains("RUSTWindows_NT")
            );
        }
    }
}
