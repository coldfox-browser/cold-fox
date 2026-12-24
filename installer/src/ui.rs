//! Okno instalatora (egui, bez przeglądarki): ciemne, żółte, własnoręcznie rysowane.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

use eframe::egui::{
    self, pos2, vec2, Align2, Color32, CornerRadius, FontData, FontDefinitions, FontFamily, FontId, Frame, Id,
    Margin, Rect, Response, Sense, Stroke, StrokeKind, Ui, ViewportCommand,
};

use crate::i18n::{self, tr, LANGS};
use crate::install::{self, Options};

const BG: Color32 = Color32::from_rgb(0x0B, 0x1B, 0x33);
const SURFACE: Color32 = Color32::from_rgb(0x12, 0x29, 0x4A);
const TRACK: Color32 = Color32::from_rgb(0x0F, 0x22, 0x3F);
const LINE: Color32 = Color32::from_rgb(0x1E, 0x3A, 0x5F);
const PAPER: Color32 = Color32::from_rgb(0xE0, 0xF2, 0xFE);
const MUTED: Color32 = Color32::from_rgb(0x8F, 0xB3, 0xD1);
const YELLOW: Color32 = Color32::from_rgb(0x7D, 0xD3, 0xFC);
const YELLOW_HOVER: Color32 = Color32::from_rgb(0xA5, 0xE1, 0xFD);
const DANGER: Color32 = Color32::from_rgb(0xFF, 0x8A, 0x65);

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    Install,
    Uninstall,
}

#[derive(Clone, Copy, PartialEq)]
enum Screen {
    Welcome,
    Working,
    Done,
    Failed,
}

#[derive(Default)]
struct Shared {
    value: f32,
    text: String,
    result: Option<Result<(), String>>,
}

struct App {
    logo: egui::TextureHandle,
    mode: Mode,
    screen: Screen,
    opts: Options,
    path_text: String,
    remove_data: bool,
    shared: Arc<Mutex<Shared>>,
    shown: f32,
    error: String,
    lang: usize,
}

pub fn run(mode: Mode, opts: Options) {
    let size = if mode == Mode::Install { [640.0, 490.0] } else { [560.0, 360.0] };
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size(size)
            .with_decorations(false)
            .with_transparent(true)
            .with_resizable(false)
            .with_title(if mode == Mode::Install { "Cold Fox Setup" } else { "Uninstall Cold Fox" }),
        centered: true,
        ..Default::default()
    };
    let _ = eframe::run_native(
        "Cold Fox",
        options,
        Box::new(move |cc| {
            setup_style(&cc.egui_ctx);
            let img = image::load_from_memory(include_bytes!("../assets/logo.png")).expect("logo").to_rgba8();
            let size = [img.width() as usize, img.height() as usize];
            let logo = cc.egui_ctx.load_texture("logo", egui::ColorImage::from_rgba_unmultiplied(size, img.as_raw()), egui::TextureOptions::LINEAR);
            Ok(Box::new(App::new(mode, opts, logo)))
        }),
    );
}

fn setup_style(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    let load = |file: &str| std::fs::read(format!(r"C:\Windows\Fonts\{file}")).ok();
    if let Some(bytes) = load("segoeui.ttf") {
        fonts.font_data.insert("segoe".into(), Arc::new(FontData::from_owned(bytes)));
        fonts.families.entry(FontFamily::Proportional).or_default().insert(0, "segoe".into());
    }
    if let Some(bytes) = load("segoeuib.ttf") {
        fonts.font_data.insert("segoe-bold".into(), Arc::new(FontData::from_owned(bytes)));
        fonts.families.insert(FontFamily::Name("bold".into()), vec!["segoe-bold".into()]);
    } else {
        fonts.families.insert(FontFamily::Name("bold".into()), vec![]);
    }
    if let Some(bytes) = load("consola.ttf") {
        fonts.font_data.insert("consolas".into(), Arc::new(FontData::from_owned(bytes)));
        fonts.families.entry(FontFamily::Monospace).or_default().insert(0, "consolas".into());
    }
    // zapasowa czcionka dla „bold”, gdyby pliku nie było
    if let Some(list) = fonts.families.get(&FontFamily::Proportional).cloned() {
        fonts.families.get_mut(&FontFamily::Name("bold".into())).unwrap().extend(list);
    }
    ctx.set_fonts(fonts);

    let mut v = egui::Visuals::dark();
    v.panel_fill = BG;
    v.extreme_bg_color = BG;
    v.override_text_color = Some(PAPER);
    v.selection.bg_fill = Color32::from_rgba_unmultiplied(0x7D, 0xD3, 0xFC, 90);
    v.selection.stroke = Stroke::new(1.0, YELLOW);
    v.widgets.inactive.bg_stroke = Stroke::new(1.0, LINE);
    v.widgets.hovered.bg_stroke = Stroke::new(1.0, YELLOW);
    v.widgets.active.bg_stroke = Stroke::new(1.0, YELLOW);
    ctx.set_visuals(v);
}

fn bold(size: f32) -> FontId {
    FontId::new(size, FontFamily::Name("bold".into()))
}
fn body(size: f32) -> FontId {
    FontId::new(size, FontFamily::Proportional)
}

/// Fox logo (PNG with transparency) on a soft ice glow.
fn paint_logo(painter: &egui::Painter, rect: Rect, tex: &egui::TextureHandle) {
    painter.circle_filled(rect.center(), rect.width() * 0.62, Color32::from_rgba_unmultiplied(0x7D, 0xD3, 0xFC, 22));
    painter.circle_filled(rect.center(), rect.width() * 0.46, Color32::from_rgba_unmultiplied(0x7D, 0xD3, 0xFC, 26));
    painter.image(tex.id(), rect, Rect::from_min_max(pos2(0.0, 0.0), pos2(1.0, 1.0)), Color32::WHITE);
}

fn primary_button(ui: &mut Ui, text: &str, size: egui::Vec2) -> Response {
    let (rect, resp) = ui.allocate_exact_size(size, Sense::click());
    let fill = if resp.hovered() { YELLOW_HOVER } else { YELLOW };
    let rect = if resp.is_pointer_button_down_on() { rect.shrink(1.0) } else { rect };
    ui.painter().rect_filled(rect, CornerRadius::same(13), fill);
    ui.painter().text(rect.center(), Align2::CENTER_CENTER, text, bold(15.5), BG);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

fn ghost_button(ui: &mut Ui, text: &str, size: egui::Vec2) -> Response {
    let (rect, resp) = ui.allocate_exact_size(size, Sense::click());
    if resp.hovered() {
        ui.painter().rect_filled(rect, CornerRadius::same(13), Color32::from_rgba_unmultiplied(0x7D, 0xD3, 0xFC, 26));
    }
    ui.painter().rect_stroke(rect, CornerRadius::same(13), Stroke::new(2.0, YELLOW), StrokeKind::Inside);
    ui.painter().text(rect.center(), Align2::CENTER_CENTER, text, bold(15.0), YELLOW);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}

fn check_row(ui: &mut Ui, value: &mut bool, label: &str) {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 28.0), Sense::click());
    if resp.clicked() {
        *value = !*value;
    }
    let boxr = Rect::from_min_size(pos2(rect.min.x, rect.center().y - 9.0), vec2(18.0, 18.0));
    let painter = ui.painter();
    if *value {
        painter.rect_filled(boxr, CornerRadius::same(5), YELLOW);
        let c = boxr.min;
        painter.line_segment([pos2(c.x + 4.5, c.y + 9.5), pos2(c.x + 7.8, c.y + 12.8)], Stroke::new(2.2, BG));
        painter.line_segment([pos2(c.x + 7.8, c.y + 12.8), pos2(c.x + 13.8, c.y + 5.5)], Stroke::new(2.2, BG));
    } else {
        let col = if resp.hovered() { YELLOW } else { LINE };
        painter.rect_stroke(boxr, CornerRadius::same(5), Stroke::new(1.6, col), StrokeKind::Inside);
    }
    painter.text(pos2(boxr.max.x + 12.0, rect.center().y), Align2::LEFT_CENTER, label, body(14.0), PAPER);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand);
}

impl App {
    fn new(mode: Mode, opts: Options, logo: egui::TextureHandle) -> Self {
        let mut app = Self {
            logo,
            mode,
            screen: Screen::Welcome,
            path_text: opts.dir.to_string_lossy().into_owned(),
            opts,
            remove_data: false,
            shared: Arc::new(Mutex::new(Shared::default())),
            shown: 0.0,
            error: String::new(),
            lang: i18n::detect(),
        };
        app.show_final_path();
        app
    }

    /// Puts into the path field the folder setup will really use, see `install::install_dir`.
    fn show_final_path(&mut self) {
        if let Ok(dir) = install::install_dir(Path::new(self.path_text.trim())) {
            self.path_text = dir.to_string_lossy().into_owned();
        }
    }

    fn start(&mut self, ctx: &egui::Context) {
        if self.mode == Mode::Install {
            self.show_final_path();
        }
        self.screen = Screen::Working;
        *self.shared.lock().unwrap() = Shared::default();
        let shared = self.shared.clone();
        let ctx = ctx.clone();
        let mode = self.mode;
        let mut opts = self.opts.clone();
        opts.dir = PathBuf::from(self.path_text.trim());
        let remove_data = self.remove_data;
        thread::spawn(move || {
            let report = |v: f32, t: &str| {
                {
                    let mut s = shared.lock().unwrap();
                    s.value = v;
                    s.text = t.to_string();
                }
                ctx.request_repaint();
                thread::sleep(Duration::from_millis(90)); // żeby pasek był widać
            };
            let result = match mode {
                Mode::Install => install::install(&opts, &report),
                Mode::Uninstall => install::uninstall(remove_data, &report),
            };
            shared.lock().unwrap().result = Some(result);
            ctx.request_repaint();
        });
    }

    fn top_bar(&mut self, ui: &mut Ui, ctx: &egui::Context) {
        let w = ui.max_rect().width();
        let top = ui.max_rect().min;
        // przeciąganie okna za górny pas
        let drag = Rect::from_min_size(top, vec2(w - 44.0, 56.0));
        if ui.interact(drag, Id::new("drag"), Sense::click_and_drag()).drag_started() {
            ctx.send_viewport_cmd(ViewportCommand::StartDrag);
        }
        let pick = Rect::from_min_size(pos2(top.x + w - 176.0, top.y - 4.0), vec2(136.0, 30.0));
        ui.scope_builder(egui::UiBuilder::new().max_rect(pick), |ui| {
            egui::ComboBox::from_id_salt("lang")
                .selected_text(LANGS[self.lang].0)
                .width(124.0)
                .show_ui(ui, |ui| {
                    for (i, (name, _)) in LANGS.iter().enumerate() {
                        ui.selectable_value(&mut self.lang, i, *name);
                    }
                });
        });
        let close = Rect::from_min_size(pos2(top.x + w - 34.0, top.y - 6.0), vec2(34.0, 34.0));
        let resp = ui.interact(close, Id::new("close"), Sense::click());
        let col = if resp.hovered() { YELLOW } else { MUTED };
        let c = close.center();
        ui.painter().line_segment([c + vec2(-6.0, -6.0), c + vec2(6.0, 6.0)], Stroke::new(1.8, col));
        ui.painter().line_segment([c + vec2(-6.0, 6.0), c + vec2(6.0, -6.0)], Stroke::new(1.8, col));
        if resp.on_hover_cursor(egui::CursorIcon::PointingHand).clicked() && self.screen != Screen::Working {
            ctx.send_viewport_cmd(ViewportCommand::Close);
        }
    }

    fn header(&self, ui: &mut Ui, title: &str, subtitle: &str) {
        let origin = ui.cursor().min;
        paint_logo(ui.painter(), Rect::from_min_size(origin, vec2(64.0, 64.0)), &self.logo);
        ui.painter().text(origin + vec2(82.0, 4.0), Align2::LEFT_TOP, title, bold(32.0), PAPER);
        ui.painter().text(origin + vec2(83.0, 44.0), Align2::LEFT_TOP, subtitle, body(14.0), MUTED);
        ui.advance_cursor_after_rect(Rect::from_min_size(origin, vec2(10.0, 76.0)));
    }

    fn welcome_install(&mut self, ui: &mut Ui, ctx: &egui::Context) {
        self.header(ui, "Cold Fox", &tr(self.lang, "Leave tracks in snow, not on the web."));
        ui.add_space(14.0);
        // The folder on screen when this frame began, checked when Install is clicked.
        let mut seen = String::new();

        Frame::new()
            .fill(SURFACE)
            .stroke(Stroke::new(1.0, LINE))
            .corner_radius(CornerRadius::same(14))
            .inner_margin(Margin::same(14))
            .show(ui, |ui| {
                ui.label(egui::RichText::new(&tr(self.lang, "Install location")).font(body(12.5)).color(MUTED));
                ui.add_space(4.0);
                ui.horizontal(|ui| {
                    let w = ui.available_width() - 96.0;
                    seen.clone_from(&self.path_text);
                    let field = ui.add(
                        egui::TextEdit::singleline(&mut self.path_text)
                            .font(FontId::monospace(13.0))
                            .desired_width(w)
                            .margin(Margin::symmetric(9, 7)),
                    );
                    if field.lost_focus() {
                        self.show_final_path();
                    }
                    if ghost_button(ui, &tr(self.lang, "Browse"), vec2(84.0, 32.0)).clicked() {
                        if let Some(dir) = rfd::FileDialog::new().set_title(tr(self.lang, "Choose where to install Cold Fox")).pick_folder() {
                            self.path_text = dir.join("Cold Fox").to_string_lossy().into_owned();
                            self.show_final_path();
                        }
                    }
                });
                ui.add_space(8.0);
                check_row(ui, &mut self.opts.desktop_shortcut, &tr(self.lang, "Add a shortcut on the desktop"));
                check_row(ui, &mut self.opts.launch, &tr(self.lang, "Open Cold Fox when setup finishes"));
            });

        ui.add_space(12.0);
        ui.label(
            egui::RichText::new(tr(self.lang, "The first time it runs, Cold Fox opens a short setup of its own: look, search engine, sleeping tabs, and importing bookmarks and history from other browsers."))
                .font(body(13.0))
                .color(MUTED),
        );

        ui.add_space(14.0);
        ui.horizontal(|ui| {
            ui.label(
                egui::RichText::new(format!("{} {} \u{b7} {} {:.0} MB \u{b7} {}", tr(self.lang, "Version"), install::VERSION, tr(self.lang, "about"), self.size_mb(), tr(self.lang, "no administrator rights needed")))
                    .font(body(12.0))
                    .color(MUTED),
            );
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                // Clicking Install also leaves the path field. If that just changed the folder,
                // this click only shows the new one.
                if primary_button(ui, &tr(self.lang, "Install"), vec2(150.0, 46.0)).clicked() && !self.path_text.trim().is_empty() && Path::new(seen.trim()) == Path::new(&self.path_text) {
                    self.start(ctx);
                }
            });
        });
        ui.add_space(2.0);
        ui.label(
            egui::RichText::new(format!("Cold Fox \u{d7} Vexocode \u{b7} {}", tr(self.lang, "made together with Vexocode")))
                .font(bold(12.5))
                .color(YELLOW),
        );
    }

    fn size_mb(&self) -> f32 {
        thread_local! { static SIZE: f32 = install::installed_size_mb(); }
        SIZE.with(|s| *s)
    }

    fn welcome_uninstall(&mut self, ui: &mut Ui, ctx: &egui::Context) {
        self.header(ui, &tr(self.lang, "Uninstall Cold Fox?"), &tr(self.lang, "This removes the browser, its shortcuts and registry entries."));
        ui.add_space(18.0);
        Frame::new()
            .fill(SURFACE)
            .stroke(Stroke::new(1.0, LINE))
            .corner_radius(CornerRadius::same(14))
            .inner_margin(Margin::same(14))
            .show(ui, |ui| {
                check_row(ui, &mut self.remove_data, &tr(self.lang, "Also delete my bookmarks, history, logins and settings"));
            });
        ui.add_space(18.0);
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if primary_button(ui, &tr(self.lang, "Uninstall"), vec2(150.0, 46.0)).clicked() {
                self.start(ctx);
            }
            ui.add_space(8.0);
            if ghost_button(ui, &tr(self.lang, "Cancel"), vec2(110.0, 46.0)).clicked() {
                ctx.send_viewport_cmd(ViewportCommand::Close);
            }
        });
    }

    fn working(&mut self, ui: &mut Ui, ctx: &egui::Context) {
        let (target, text, result) = {
            let s = self.shared.lock().unwrap();
            (s.value, s.text.clone(), s.result.clone())
        };
        self.shown += (target - self.shown) * 0.18;
        let title = if self.mode == Mode::Install { tr(self.lang, "Installing Cold Fox") } else { tr(self.lang, "Uninstalling Cold Fox") };
        let sub = if text.is_empty() { tr(self.lang, "One moment...") } else { tr(self.lang, &text) };
        self.header(ui, &title, &sub);
        ui.add_space(30.0);

        let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 14.0), Sense::hover());
        ui.painter().rect_filled(rect, CornerRadius::same(7), TRACK);
        let fill = Rect::from_min_size(rect.min, vec2((rect.width() * self.shown).max(14.0), rect.height()));
        ui.painter().rect_filled(fill, CornerRadius::same(7), YELLOW);
        ui.add_space(10.0);
        ui.label(egui::RichText::new(format!("{:.0}%", self.shown * 100.0)).font(body(13.0)).color(MUTED));

        match result {
            Some(Ok(())) if self.shown > 0.985 => {
                self.screen = Screen::Done;
                if self.mode == Mode::Uninstall {
                    // plik odinstalowania usunie się sam po zamknięciu okna
                }
            }
            Some(Err(e)) => {
                self.error = e;
                self.screen = Screen::Failed;
            }
            _ => {}
        }
        ctx.request_repaint();
    }

    fn done(&mut self, ui: &mut Ui, ctx: &egui::Context) {
        // duży żółty znaczek „gotowe”
        let origin = ui.cursor().min;
        let badge = Rect::from_min_size(origin, vec2(64.0, 64.0));
        ui.painter().rect_filled(badge, CornerRadius::same(20), YELLOW);
        let c = badge.min;
        ui.painter().line_segment([pos2(c.x + 17.0, c.y + 33.0), pos2(c.x + 28.0, c.y + 44.0)], Stroke::new(5.0, BG));
        ui.painter().line_segment([pos2(c.x + 28.0, c.y + 44.0), pos2(c.x + 47.0, c.y + 20.0)], Stroke::new(5.0, BG));
        let (title, sub) = if self.mode == Mode::Install {
            (tr(self.lang, "Cold Fox is ready"), tr(self.lang, "You can open it from the Start menu."))
        } else {
            (tr(self.lang, "Cold Fox was removed"), tr(self.lang, "Thanks for trying it."))
        };
        let (title, sub) = (title.as_str(), sub.as_str());
        ui.painter().text(origin + vec2(82.0, 4.0), Align2::LEFT_TOP, title, bold(30.0), PAPER);
        ui.painter().text(origin + vec2(83.0, 44.0), Align2::LEFT_TOP, sub, body(14.0), MUTED);
        ui.advance_cursor_after_rect(Rect::from_min_size(origin, vec2(10.0, 76.0)));
        ui.add_space(30.0);
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if primary_button(ui, &tr(self.lang, "Close"), vec2(150.0, 46.0)).clicked() {
                ctx.send_viewport_cmd(ViewportCommand::Close);
            }
            if self.mode == Mode::Install && !self.opts.launch {
                ui.add_space(8.0);
                if ghost_button(ui, &tr(self.lang, "Open Cold Fox"), vec2(170.0, 46.0)).clicked() {
                    install::launch(&PathBuf::from(self.path_text.trim()));
                    ctx.send_viewport_cmd(ViewportCommand::Close);
                }
            }
        });
    }

    fn failed(&mut self, ui: &mut Ui, ctx: &egui::Context) {
        self.header(ui, &tr(self.lang, "Something went wrong"), &tr(self.lang, "It did not finish. You can try again."));
        ui.add_space(16.0);
        Frame::new()
            .fill(SURFACE)
            .stroke(Stroke::new(1.0, DANGER))
            .corner_radius(CornerRadius::same(14))
            .inner_margin(Margin::same(14))
            .show(ui, |ui| {
                ui.label(egui::RichText::new(&self.error).font(body(13.5)).color(DANGER));
            });
        ui.add_space(18.0);
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if primary_button(ui, &tr(self.lang, "Close"), vec2(150.0, 46.0)).clicked() {
                ctx.send_viewport_cmd(ViewportCommand::Close);
            }
            ui.add_space(8.0);
            if ghost_button(ui, &tr(self.lang, "Try again"), vec2(190.0, 46.0)).clicked() {
                self.screen = Screen::Welcome;
            }
        });
    }
}

impl eframe::App for App {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        [0.0, 0.0, 0.0, 0.0]
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        // Alt+F4 or the taskbar must not cut setup off halfway, like the close cross.
        if self.screen == Screen::Working && ctx.input(|i| i.viewport().close_requested()) {
            ctx.send_viewport_cmd(ViewportCommand::CancelClose);
        }
        let panel = Frame::new()
            .fill(BG)
            .stroke(Stroke::new(1.0, LINE))
            .corner_radius(CornerRadius::same(20))
            .inner_margin(Margin::same(30));
        egui::CentralPanel::default().frame(panel).show_inside(ui, |ui| {
            self.top_bar(ui, &ctx);
            match (self.screen, self.mode) {
                (Screen::Welcome, Mode::Install) => self.welcome_install(ui, &ctx),
                (Screen::Welcome, Mode::Uninstall) => self.welcome_uninstall(ui, &ctx),
                (Screen::Working, _) => self.working(ui, &ctx),
                (Screen::Done, _) => self.done(ui, &ctx),
                (Screen::Failed, _) => self.failed(ui, &ctx),
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use eframe::egui::{Event, PointerButton, Pos2, RawInput, Shape};

    /// The middle of the painted text `wanted`.
    fn find_text(shape: &Shape, wanted: &str) -> Option<Pos2> {
        match shape {
            Shape::Text(t) if t.galley.text() == wanted => Some(t.visual_bounding_rect().center()),
            Shape::Vec(list) => list.iter().find_map(|s| find_text(s, wanted)),
            _ => None,
        }
    }

    /// Whether a hovered primary button is painted under `at`.
    fn hovered_button(shape: &Shape, at: Pos2) -> bool {
        match shape {
            Shape::Rect(r) => r.fill == YELLOW_HOVER && r.rect.contains(at),
            Shape::Vec(list) => list.iter().any(|s| hovered_button(s, at)),
            _ => false,
        }
    }

    /// One frame of the welcome screen, drawn into memory: no window is opened.
    fn frame(ctx: &egui::Context, app: &mut App, events: Vec<Event>) -> Vec<Shape> {
        let screen = Rect::from_min_size(Pos2::ZERO, vec2(640.0, 490.0));
        let input = RawInput { screen_rect: Some(screen), events, ..Default::default() };
        let mut out = ctx.run_ui(input, |ui| {
            let panel = Frame::new().inner_margin(Margin::same(30));
            egui::CentralPanel::default().frame(panel).show_inside(ui, |ui| app.welcome_install(ui, ctx));
        });
        out.textures_delta.clear(); // nothing paints them
        out.shapes.into_iter().map(|c| c.shape).collect()
    }

    fn click(ctx: &egui::Context, app: &mut App, at: Pos2) -> Vec<Shape> {
        let button = |pressed| Event::PointerButton { pos: at, button: PointerButton::Primary, pressed, modifiers: Default::default() };
        frame(ctx, app, vec![Event::PointerMoved(at)]);
        frame(ctx, app, vec![button(true)]);
        frame(ctx, app, vec![button(false)])
    }

    #[test]
    fn a_typed_folder_with_other_things_is_shown_before_setup_starts() {
        let root = std::env::temp_dir().join(format!("coldfox-setup-test-{}-ui", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let docs = root.join("docs");
        std::fs::create_dir_all(&docs).unwrap();
        std::fs::write(docs.join("thesis.docx"), "mine").unwrap();

        let ctx = egui::Context::default();
        setup_style(&ctx);
        let logo = ctx.load_texture("logo", egui::ColorImage::filled([1, 1], Color32::WHITE), Default::default());
        let opts = Options { dir: root.join("new"), desktop_shortcut: false, launch: false };
        let mut app = App::new(Mode::Install, opts, logo);
        app.lang = 0;
        frame(&ctx, &mut app, vec![]);
        let shapes = frame(&ctx, &mut app, vec![]);
        let field = shapes.iter().find_map(|s| find_text(s, &app.path_text)).expect("path field");
        let install_button = shapes.iter().find_map(|s| find_text(s, "Install")).expect("Install button");

        click(&ctx, &mut app, field);
        app.path_text = docs.to_string_lossy().into_owned(); // the person types a folder...
        let shapes = click(&ctx, &mut app, install_button); // ...and goes straight to Install

        assert!(shapes.iter().any(|s| hovered_button(s, install_button)), "the click was on the button");
        assert_eq!(PathBuf::from(&app.path_text), docs.join("Cold Fox"));
        assert!(app.screen == Screen::Welcome, "setup must wait until the new folder has been seen");
        std::fs::remove_dir_all(root).unwrap();
    }
}
