//! The closing of the window: the page saves the texts first, and the user is asked when it could not. See "Window" in
//! `docs/contracts.md`.
//!
//! The end of the session, and "Quit" in the Dock of macOS, do not come here: tao gives no event for them that can wait. What was
//! typed in the last second may then not be saved.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow, Window, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

use crate::error::{Error, Result};
use crate::ipc;
use crate::watch::lock;

/// How long the page has to answer, before the user is asked.
const PATIENCE: Duration = Duration::from_secs(5);

/// What the user chooses when the texts could not be saved.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Choice {
    Retry,
    CloseAnyway,
    Stay,
}

/// Where the closing is. The number of a request tells the answer that is late from the one that is waited for.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Step {
    #[default]
    None,
    PageSaves(u32),
    UserChooses,
    Closed,
}

#[derive(Clone, Copy, Debug)]
enum Event {
    /// The user closes the window, or quits.
    Requested,
    Answered {
        saved: bool,
    },
    /// The page had the time to answer to this request.
    Waited(u32),
    Chosen(Choice),
}

#[derive(Debug, PartialEq)]
enum Action {
    Nothing,
    AskPage(u32),
    AskUser,
    Close,
}

#[derive(Default)]
struct Steps {
    step: Step,
    requests: u32,
}

impl Steps {
    fn on(&mut self, event: Event) -> Action {
        let (step, action) = match (self.step, event) {
            (Step::None, Event::Requested) | (Step::UserChooses, Event::Chosen(Choice::Retry)) => {
                self.requests += 1;
                (Step::PageSaves(self.requests), Action::AskPage(self.requests))
            }
            (Step::PageSaves(_), Event::Answered { saved: true })
            | (Step::UserChooses, Event::Chosen(Choice::CloseAnyway)) => (Step::Closed, Action::Close),
            (Step::PageSaves(_), Event::Answered { saved: false }) => (Step::UserChooses, Action::AskUser),
            (Step::PageSaves(request), Event::Waited(waited)) if request == waited => {
                (Step::UserChooses, Action::AskUser)
            }
            (Step::UserChooses, Event::Chosen(Choice::Stay)) => (Step::None, Action::Nothing),
            // The window is already closing, or the page answers when nothing was asked.
            (step, _) => (step, Action::Nothing),
        };
        self.step = step;
        action
    }
}

/// What this domain asks to the system. Its own, but in the tests.
pub trait Native: Send + Sync + 'static {
    /// Blocks until the user chooses.
    fn ask(&self) -> Choice;
    /// Closes the window for good.
    fn close(&self);
}

struct System<R: Runtime>(AppHandle<R>);

impl<R: Runtime> System<R> {
    fn window(&self) -> Option<WebviewWindow<R>> {
        self.0.get_webview_window("main")
    }
}

impl<R: Runtime> Native for System<R> {
    fn ask(&self) -> Choice {
        let (retry, close, stay) = ("Réessayer d’enregistrer", "Fermer sans enregistrer", "Revenir au texte");
        let mut dialog = self
            .0
            .dialog()
            .message(
                "Au moins un texte n’a pas pu être enregistré. Il est toujours dans la fenêtre, et serait perdu si elle se fermait.",
            )
            .title("Fermer Scribouille ?")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::YesNoCancelCustom(
                retry.into(),
                close.into(),
                stay.into(),
            ));
        if let Some(window) = self.window() {
            // The question belongs to the window, which may be in the Dock.
            let _ = window.unminimize();
            dialog = dialog.parent(&window);
        }
        match dialog.blocking_show_with_result() {
            MessageDialogResult::Custom(label) if label == retry => Choice::Retry,
            MessageDialogResult::Custom(label) if label == close => Choice::CloseAnyway,
            _ => Choice::Stay,
        }
    }

    fn close(&self) {
        if let Some(window) = self.window() {
            if window.destroy().is_err() {
                self.0.exit(0);
            }
        }
    }
}

/// The state of this domain.
pub struct Closing {
    native: Box<dyn Native>,
    patience: Duration,
    steps: Mutex<Steps>,
}

impl Closing {
    pub fn new(native: impl Native, patience: Duration) -> Self {
        Self {
            native: Box::new(native),
            patience,
            steps: Mutex::default(),
        }
    }
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    app.manage(Closing::new(System(app.clone()), PATIENCE));
    Ok(())
}

/// Holds the closing of the window until the texts are saved.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == "main" && advance(window.app_handle(), Event::Requested).is_ok() {
            api.prevent_close();
        }
    }
}

/// The page saved what it could. Nothing happens when the window is not closing.
pub fn answer<R: Runtime>(app: &AppHandle<R>, saved: bool) -> Result<()> {
    advance(app, Event::Answered { saved })
}

fn advance<R: Runtime>(app: &AppHandle<R>, event: Event) -> Result<()> {
    let state = app
        .try_state::<Closing>()
        .ok_or_else(|| Error::internal("the closing is not set up"))?;
    let action = lock(&state.steps).on(event);
    match action {
        Action::Nothing => {}
        Action::Close => state.native.close(),
        Action::AskPage(request) => {
            // A page that hears nothing does not answer: the user is asked.
            let _ = ipc::close_requested(app);
            later(app, move |app| {
                thread::sleep(app.state::<Closing>().patience);
                Event::Waited(request)
            });
        }
        Action::AskUser => later(app, |app| Event::Chosen(app.state::<Closing>().native.ask())),
    }
    Ok(())
}

/// Goes on with an event that takes time to come, out of the main thread.
fn later<R: Runtime>(app: &AppHandle<R>, event: impl FnOnce(&AppHandle<R>) -> Event + Send + 'static) {
    let app = app.clone();
    thread::spawn(move || {
        let event = event(&app);
        advance(&app, event)
    });
}

/// The menu of the application on macOS. The one of Tauri quits without closing the window first, and its Cmd+W closes the window
/// instead of a document. On the other systems there is no menu.
#[cfg(any(target_os = "macos", test))]
pub mod menu {
    use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem as Item, Submenu};
    use tauri::{AppHandle, Manager, Runtime};

    const QUIT: &str = "quit";

    pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        let quit = MenuItem::with_id(app, QUIT, "Quitter Scribouille", true, Some("CmdOrCtrl+Q"))?;
        Menu::with_items(
            app,
            &[
                &Submenu::with_items(
                    app,
                    "Scribouille",
                    true,
                    &[
                        &Item::about(app, Some("À propos de Scribouille"), None)?,
                        &Item::separator(app)?,
                        &Item::services(app, Some("Services"))?,
                        &Item::separator(app)?,
                        &Item::hide(app, Some("Masquer Scribouille"))?,
                        &Item::hide_others(app, Some("Masquer les autres"))?,
                        &Item::separator(app)?,
                        &quit,
                    ],
                )?,
                &Submenu::with_items(
                    app,
                    "Édition",
                    true,
                    &[
                        &Item::undo(app, Some("Annuler"))?,
                        &Item::redo(app, Some("Rétablir"))?,
                        &Item::separator(app)?,
                        &Item::cut(app, Some("Couper"))?,
                        &Item::copy(app, Some("Copier"))?,
                        &Item::paste(app, Some("Coller"))?,
                        &Item::select_all(app, Some("Tout sélectionner"))?,
                    ],
                )?,
                &Submenu::with_items(
                    app,
                    "Fenêtre",
                    true,
                    &[
                        &Item::minimize(app, Some("Placer dans le Dock"))?,
                        &Item::maximize(app, Some("Réduire/agrandir"))?,
                        &Item::fullscreen(app, Some("Plein écran"))?,
                    ],
                )?,
            ],
        )
    }

    /// Quitting is closing the window: the application ends with it.
    pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
        if event.id() == QUIT {
            match app.get_webview_window("main") {
                Some(window) => drop(window.close()),
                None => app.exit(0),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver, Sender};
    use tauri::test::{mock_app, MockRuntime};
    use tauri::{App, Listener};

    const SOON: Duration = Duration::from_secs(5);
    const NOT_YET: Duration = Duration::from_millis(80);

    /// A user, and what the window does.
    struct Person {
        asked: Sender<()>,
        choices: Mutex<Receiver<Choice>>,
        closed: Sender<()>,
    }

    impl Native for Person {
        fn ask(&self) -> Choice {
            self.asked.send(()).expect("the test listens");
            lock(&self.choices).recv().unwrap_or(Choice::Stay)
        }

        fn close(&self) {
            self.closed.send(()).expect("the test listens");
        }
    }

    struct Desk {
        app: App<MockRuntime>,
        page: Receiver<()>,
        asked: Receiver<()>,
        choose: Sender<Choice>,
        closed: Receiver<()>,
    }

    impl Desk {
        fn new(patience: Duration) -> Self {
            let app = mock_app();
            let (heard, page) = channel();
            let (asked_sender, asked) = channel();
            let (choose, choices) = channel();
            let (closed_sender, closed) = channel();
            app.listen_any(ipc::CLOSE_REQUESTED, move |_| heard.send(()).expect("the test listens"));
            app.manage(Closing::new(
                Person {
                    asked: asked_sender,
                    choices: Mutex::new(choices),
                    closed: closed_sender,
                },
                patience,
            ));
            Self {
                app,
                page,
                asked,
                choose,
                closed,
            }
        }

        fn request(&self) {
            advance(self.app.handle(), Event::Requested).expect("the closing is set up");
        }

        fn answer(&self, saved: bool) {
            answer(self.app.handle(), saved).expect("the closing is set up");
        }
    }

    #[test]
    fn win_1_the_window_closes_once_the_page_has_saved() {
        let desk = Desk::new(SOON);
        desk.request();
        desk.page.recv_timeout(SOON).expect("the page is told");
        // The user insists: the page is asked once.
        desk.request();
        assert!(desk.page.recv_timeout(NOT_YET).is_err());
        assert!(desk.closed.try_recv().is_err());

        desk.answer(true);
        desk.closed.recv_timeout(SOON).expect("the window closes");
        assert!(desk.asked.try_recv().is_err());
    }

    #[test]
    fn win_2_the_user_chooses_when_a_text_could_not_be_saved() {
        let desk = Desk::new(SOON);
        desk.request();
        desk.answer(false);
        desk.asked.recv_timeout(SOON).expect("the user is asked");
        assert!(desk.closed.try_recv().is_err());
        desk.choose.send(Choice::Retry).unwrap();
        desk.page.recv_timeout(SOON).expect("the page is told");
        desk.page.recv_timeout(SOON).expect("the page is told again");

        desk.answer(false);
        desk.asked.recv_timeout(SOON).expect("the user is asked again");
        desk.choose.send(Choice::CloseAnyway).unwrap();
        desk.closed.recv_timeout(SOON).expect("the window closes");
    }

    #[test]
    fn win_2_the_user_goes_back_to_the_text_and_can_close_later() {
        let mut steps = Steps::default();
        assert_eq!(steps.on(Event::Requested), Action::AskPage(1));
        assert_eq!(steps.on(Event::Answered { saved: false }), Action::AskUser);
        assert_eq!(steps.on(Event::Requested), Action::Nothing);
        assert_eq!(steps.on(Event::Chosen(Choice::Stay)), Action::Nothing);
        // The time of the first request, and an answer that comes late.
        assert_eq!(steps.on(Event::Waited(1)), Action::Nothing);
        assert_eq!(steps.on(Event::Answered { saved: true }), Action::Nothing);
        assert_eq!(steps.on(Event::Requested), Action::AskPage(2));
        assert_eq!(steps.on(Event::Waited(1)), Action::Nothing);
        assert_eq!(steps.on(Event::Answered { saved: true }), Action::Close);
        assert_eq!(steps.on(Event::Requested), Action::Nothing);
    }

    #[test]
    fn win_2_the_user_chooses_when_the_page_does_not_answer() {
        let desk = Desk::new(Duration::from_millis(20));
        desk.request();
        desk.asked.recv_timeout(SOON).expect("the user is asked");
        desk.choose.send(Choice::CloseAnyway).unwrap();
        desk.closed.recv_timeout(SOON).expect("the window closes");
    }

    #[test]
    fn win_3_the_page_cannot_close_a_window_that_the_user_does_not_close() {
        let desk = Desk::new(SOON);
        desk.answer(true);
        desk.answer(false);
        assert!(desk.closed.recv_timeout(NOT_YET).is_err());
        assert!(desk.asked.try_recv().is_err());
    }
}
