use crate::effects;
use eframe::egui::*;
#[derive(Clone, Copy)]
pub struct Theme {
    pub name: &'static str,
    pub c: [Color32; 22],
}
const fn rgb(n: u32) -> Color32 {
    Color32::from_rgb((n >> 16) as u8, (n >> 8) as u8, n as u8)
}
include!("themes.rs");
pub fn font(name: &str, size: f32) -> FontId {
    FontId::new(size, FontFamily::Name(name.into()))
}
pub fn fonts(ctx: &Context) {
    let mut defs = FontDefinitions::default();
    for (name, data) in [
        ("ui", include_bytes!("../assets/ui.ttf").as_slice()),
        ("bold", include_bytes!("../assets/bold.ttf").as_slice()),
        ("pixel", include_bytes!("../assets/pixel.ttf").as_slice()),
        ("mono", include_bytes!("../assets/mono.ttf").as_slice()),
    ] {
        defs.font_data
            .insert(name.into(), FontData::from_static(data).into());
        let fam = match name {
            "ui" => FontFamily::Proportional,
            "mono" => FontFamily::Monospace,
            _ => FontFamily::Name(name.into()),
        };
        let mut names = defs.families[&FontFamily::Proportional].clone();
        names.insert(0, name.to_owned());
        defs.families.insert(fam, names);
    }
    ctx.set_fonts(defs)
}
impl Theme {
    pub fn apply(self, ctx: &Context) {
        let c = self.c;
        let mut style = Style {
            visuals: if c[0].r() > 128 {
                Visuals::light()
            } else {
                Visuals::dark()
            },
            animation_time: 0.11,
            ..Default::default()
        };
        style.spacing.item_spacing = vec2(8., 8.);
        style.spacing.button_padding = vec2(10., 6.);
        style.spacing.interact_size.y = 26.;
        style
            .text_styles
            .insert(TextStyle::Heading, font("bold", 19.));
        style
            .text_styles
            .insert(TextStyle::Body, FontId::proportional(14.));
        style
            .text_styles
            .insert(TextStyle::Button, FontId::proportional(13.));
        style
            .text_styles
            .insert(TextStyle::Small, FontId::proportional(12.));
        let v = &mut style.visuals;
        v.panel_fill = c[1];
        v.window_fill = c[2];
        v.extreme_bg_color = c[5];
        v.faint_bg_color = c[2];
        v.code_bg_color = c[5];
        v.window_stroke = Stroke::new(1_f32, c[6]);
        v.selection.bg_fill = c[4];
        v.selection.stroke = Stroke::new(1_f32, c[11]);
        v.hyperlink_color = c[11];
        v.warn_fg_color = c[14];
        v.error_fg_color = c[15];
        for (w, bg, line, fg) in [
            (&mut v.widgets.noninteractive, 1, 6, 8),
            (&mut v.widgets.inactive, 2, 6, 9),
            (&mut v.widgets.hovered, 3, 7, 8),
            (&mut v.widgets.active, 4, 11, 11),
            (&mut v.widgets.open, 4, 7, 8),
        ] {
            w.corner_radius = CornerRadius::same(2);
            w.bg_fill = c[bg];
            w.weak_bg_fill = c[bg];
            w.bg_stroke = Stroke::new(1_f32, c[line]);
            w.fg_stroke = Stroke::new(1_f32, c[fg]);
            w.expansion = 0.;
        }
        ctx.set_style(style)
    }
    pub fn sprite(self, ui: &mut Ui, mood: usize, scale: f32, animate: bool) -> Response {
        self.draw_sprite(ui, mood, scale, animate, false)
    }
    pub fn draw_sprite(
        self,
        ui: &mut Ui,
        mood: usize,
        scale: f32,
        animate: bool,
        speaking: bool,
    ) -> Response {
        const FRAMES: &[u8; 72000] = include_bytes!("../assets/sprite.bin");
        let (r, response) = ui.allocate_exact_size(Vec2::splat(15. * scale), Sense::click());
        if !ui.is_rect_visible(r) {
            return response;
        }
        let tick = if animate {
            (effects::clock(ui, 125) / 125) as usize % [40, 16, 8, 8, 16, 16, 16, 32][mood]
        } else {
            [0, 6, 6, 0, 0, 4, 6, 4][mood]
        };
        let hop = if speaking && animate && effects::clock(ui, 240) % 480 >= 240 {
            2.
        } else {
            0.
        };
        let r = r.translate(vec2(0., -hop));
        let start = (mood * 40 + tick) * 225;
        let colors = [0, 18, 19, 20, 21, [11, 17, 10, 16, 14, 15, 13, 10][mood]];
        for (i, &ink) in FRAMES[start..start + 225].iter().enumerate() {
            if ink != 0 {
                let pos = r.min + vec2((i % 15) as f32, (i / 15) as f32) * scale;
                ui.painter().rect_filled(
                    Rect::from_min_size(pos, Vec2::splat(scale)),
                    0,
                    self.c[colors[ink as usize]].gamma_multiply(if mood == 7 { 0.8 } else { 1. }),
                );
            }
        }
        response
    }
    pub fn scan(self, ui: &mut Ui, animate: bool) {
        effects::scanner(ui, self.c, 2, animate)
    }
    pub fn dots(self, ui: &Ui) {
        let r = ui.max_rect();
        for x in (8..r.width() as usize).step_by(16) {
            for y in (8..r.height() as usize).step_by(16) {
                ui.painter().rect_filled(
                    Rect::from_min_size(r.min + vec2(x as f32, y as f32), Vec2::splat(1.6)),
                    0,
                    self.c[8].gamma_multiply(0.09),
                );
            }
        }
    }
    pub fn card(self, ui: &mut Ui, index: usize, width: f32, motion: bool) -> Response {
        let labels = [
            (
                "Explorer le projet",
                "Structure, technologies, points d’entrée.",
            ),
            (
                "Chasser un bug",
                "Décrivez le symptôme, il remonte la piste.",
            ),
            ("Écrire des tests", "Couvrir un module ou un cas limite."),
            (
                "Relire mes changements",
                "Une revue des modifications en cours.",
            ),
        ];
        let (r, resp) = ui.allocate_exact_size(vec2(width, 68.), Sense::click());
        let p = ui.painter();
        let hover = resp.hovered();
        let k = if motion {
            ui.ctx()
                .animate_bool_with_time(resp.id.with("hover"), hover, 0.09)
        } else {
            u8::from(hover) as f32
        };
        let c = self.c;
        p.rect(
            r,
            2,
            effects::mix(c[1], c[2], k),
            Stroke::new(
                1_f32,
                effects::mix(c[6], effects::mix(c[6], c[11], 0.65), k),
            ),
            StrokeKind::Inside,
        );
        if hover {
            p.rect_filled(Rect::from_min_size(r.min, Vec2::splat(4.)), 0, c[11]);
        }
        let pt = r.left_center() + vec2(22., 0.);
        let stroke = Stroke::new(1.6_f32, c[11]);
        let line = |x: f32, y: f32, u: f32, v: f32| {
            p.line_segment([pt + vec2(x, y), pt + vec2(u, v)], stroke);
        };
        match index {
            0 => {
                p.circle_stroke(pt - vec2(2., 2.), 5.5, stroke);
                line(2., 2., 8., 8.);
                line(-9., -6., -9., -10.);
                line(-9., -10., -5., -10.);
            }
            1 => {
                p.rect_stroke(
                    Rect::from_center_size(pt, vec2(10., 14.)),
                    5,
                    stroke,
                    StrokeKind::Inside,
                );
                for d in [-1., 1.] {
                    line(3. * d, -6., 6. * d, -9.);
                    for y in [-4., 0., 4.] {
                        line(5. * d, y, 8. * d, y)
                    }
                }
                line(0., 0., 0., 6.)
            }
            2 => {
                line(-5., -8., 5., -8.);
                for d in [-1., 1.] {
                    line(3. * d, -8., 3. * d, -2.);
                    line(3. * d, -2., 8. * d, 7.)
                }
                line(-8., 7., 8., 7.);
                line(-5., 2., 5., 2.)
            }
            _ => {
                for d in [-1., 1.] {
                    p.circle_stroke(pt + vec2(6. * d, 6. * d), 2., stroke);
                    line(6. * d, 4. * d, 6. * d, -5. * d);
                    line(6. * d, -5. * d, 0., -5. * d);
                    line(0., -5. * d, 3. * d, -2. * d)
                }
            }
        }
        let (title, sub) = labels[index];
        p.text(
            r.min + vec2(43., 14.),
            Align2::LEFT_TOP,
            title,
            font("bold", 13.),
            c[8],
        );
        let galley = p.layout(sub.into(), FontId::proportional(11.5), c[10], width - 51.);
        p.galley(r.min + vec2(43., 33.), galley, c[10]);
        resp.on_hover_cursor(CursorIcon::PointingHand)
    }
}
