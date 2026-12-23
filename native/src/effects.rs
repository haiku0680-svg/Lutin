//! Pixel timings from the original Lutin CSS. Only visible controls request frames.
use eframe::egui::*;
use std::time::Duration;

pub fn clock(ui: &Ui, step: u64) -> u64 {
    let ms = ui.input(|i| (i.time * 1000.) as u64);
    if ui.is_visible() && !ui.input(|i| i.viewport().minimized.unwrap_or(false)) {
        ui.ctx()
            .request_repaint_after(Duration::from_millis(step - ms % step))
    }
    ms
}
pub fn blink(ui: &Ui, motion: bool) -> bool {
    !motion || (clock(ui, 500) / 500).is_multiple_of(2)
}
pub fn settled(ms: u128) -> usize {
    match ms {
        0..4500 => 6,
        4500..180000 => 0,
        _ => 7,
    }
}
fn pass(step: u64) -> f32 {
    [1., 0.55, 0.3, 0.14, 0.][step.min(4) as usize]
}
fn intensity(t: u64, i: u64, mood: usize, enabled: bool) -> f32 {
    match mood {
        0 | 7 => 0.,
        4 if enabled => {
            if t % 1100 < 550 {
                0.95
            } else {
                0.25
            }
        }
        4..=6 => 0.85,
        _ if !enabled => 0.15 + i as f32 * 0.11,
        _ => {
            let n = t / 70;
            1. - (1. - pass((n + 14 - i) % 14)) * (1. - pass((n + i) % 14))
        }
    }
}
pub fn mix(a: Color32, b: Color32, t: f32) -> Color32 {
    let f = |x: u8, y: u8| lerp(x as f32..=y as f32, t).round() as u8;
    Color32::from_rgb(f(a.r(), b.r()), f(a.g(), b.g()), f(a.b(), b.b()))
}
pub fn scanner(ui: &mut Ui, c: [Color32; 22], mood: usize, motion: bool) {
    let (r, _) = ui.allocate_exact_size(vec2(54., 5.), Sense::hover());
    if !ui.is_rect_visible(r) {
        return;
    }
    let t = if motion {
        match mood {
            1..=3 => clock(ui, 70),
            4 => clock(ui, 550),
            _ => 0,
        }
    } else {
        0
    };
    let accent = c[[11, 17, 11, 16, 14, 15, 13, 11][mood]];
    for i in 0..8 {
        let color = mix(c[7], accent, intensity(t, i, mood, motion));
        ui.painter().rect_filled(
            Rect::from_min_size(r.min + vec2(i as f32 * 7., 0.), Vec2::splat(5.)),
            0,
            color,
        );
    }
}
fn height(t: u64, i: usize, motion: bool) -> f32 {
    if !motion {
        return [4., 8., 4., 8.][i];
    }
    let phase = (t + [0, 140, 420, 280][i]) % 1120;
    let step = if phase < 560 {
        phase * 3 / 560
    } else {
        3 - (phase - 560) * 3 / 560
    };
    4. + step as f32 * 8. / 3.
}
pub fn voice(ui: &mut Ui, color: Color32, motion: bool) {
    let (r, _) = ui.allocate_exact_size(vec2(11., 12.), Sense::hover());
    if !ui.is_rect_visible(r) {
        return;
    }
    let t = if motion { clock(ui, 47) } else { 0 };
    for i in 0..4 {
        let h = height(t, i, motion);
        ui.painter().rect_filled(
            Rect::from_min_size(r.left_bottom() + vec2(i as f32 * 3., -h), vec2(2., h)),
            0,
            color,
        );
    }
}
pub fn loader(ui: &mut Ui, color: Color32, motion: bool) {
    let (r, _) = ui.allocate_exact_size(vec2(16., 4.), Sense::hover());
    let t = if motion { clock(ui, 250) / 250 % 3 } else { 0 };
    for i in 0..3 {
        if !motion || i == t {
            ui.painter().rect_filled(
                Rect::from_min_size(r.min + vec2(i as f32 * 6., 0.), Vec2::splat(4.)),
                0,
                color,
            );
        }
    }
}
// Keep phase across ordinary repaints, restart after a control leaves the UI.
pub fn entrance(ui: &mut Ui, key: impl std::hash::Hash, motion: bool, steps: u32) {
    if !motion {
        return;
    }
    let id = ui.id().with(("entrance", key));
    let pass = ui.ctx().cumulative_pass_nr();
    let now = ui.input(|i| i.time);
    let start = ui.data_mut(|d| {
        let (last, start) = d.get_temp::<(u64, f64)>(id).unwrap_or((pass, now));
        let start = if pass > last + 1 { now } else { start };
        d.insert_temp(id, (pass, start));
        start
    });
    let elapsed = now - start;
    let duration = if steps == 2 { 0.09 } else { 0.16 };
    if elapsed >= duration {
        return;
    }
    let t = (elapsed / duration) as f32;
    let p = if steps > 0 {
        (t * steps as f32).floor() / steps as f32
    } else {
        ease(t)
    };
    ui.multiply_opacity(p);
    ui.add_space(4. * (1. - p));
    ui.ctx().request_repaint_after(Duration::from_millis(16));
}
pub fn ease(x: f32) -> f32 {
    // cubic-bezier(0.2,0,0,1)
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..14 {
        let t = (lo + hi) * 0.5;
        if 0.6 * t * (1. - t) * (1. - t) + t * t * t < x {
            lo = t
        } else {
            hi = t
        }
    }
    hi * hi * (3. - 2. * hi)
}
pub fn skeleton(ui: &mut Ui, c: [Color32; 22], motion: bool) {
    let t = if motion { clock(ui, 50) } else { 0 };
    let width = ui.available_width();
    let (r, _) = ui.allocate_exact_size(vec2(width, 255.), Sense::hover());
    let p = ui.painter_at(r);
    for i in 0..7 {
        let start = r.min + vec2(i as f32 * width / 7. + 8., 12.);
        p.rect_filled(Rect::from_min_size(start, vec2(64., 8.)), 0, c[4]);
        let phase = (t + 1400 - 200 * i) / 700 % 2;
        for x in 0..22 {
            for y in 0..6 {
                if (x + y + phase) % 2 == 0 {
                    p.rect_filled(
                        Rect::from_min_size(
                            start + vec2(x as f32 * 4., 16. + y as f32 * 4.),
                            Vec2::splat(4.),
                        ),
                        0,
                        c[7],
                    );
                }
            }
        }
        p.rect_filled(
            Rect::from_min_size(start + vec2(0., 48.), vec2(88., 8.)),
            0,
            c[4],
        );
    }
    let step = ((width - 32.) / 53.).min(20.);
    for x in 0..53 {
        for y in 0..7 {
            let cell = Rect::from_min_size(
                r.min + vec2(32. + x as f32 * step, 90. + y as f32 * step),
                Vec2::splat(step * 0.8),
            );
            p.rect_filled(
                cell,
                0,
                if motion && x == t / 50 % 53 {
                    mix(c[4], c[11], 0.5)
                } else {
                    c[4]
                },
            );
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mood_deadlines() {
        assert_eq!([4499, 4500, 179999, 180000].map(settled), [6, 0, 0, 7])
    }
    #[test]
    fn scanner_pass() {
        for step in 0..14 {
            let head = 7 - (7i32 - step).unsigned_abs() as u64;
            assert_eq!(intensity(step as u64 * 70, head, 1, true), 1.)
        }
        assert_eq!(intensity(551, 0, 4, true), 0.25);
        assert_eq!(intensity(99, 0, 5, true), 0.85);
        assert_eq!(intensity(99, 0, 7, true), 0.);
    }
    #[test]
    fn bars() {
        for i in 0..4 {
            assert_eq!(height(0, i, true), height(1120, i, true));
            assert_eq!(height(0, i, false), height(333, i, false));
        }
        assert_eq!(height(560, 0, true), 12.);
    }
    #[test]
    fn transition() {
        assert!(ease(0.) < 0.001);
        assert!(ease(0.5) > 0.8);
        assert_eq!(ease(1.), 1.);
    }
}
