mod book;
mod chess_core;
mod coach;
mod commands;
mod engine;
mod guides;
mod ollama;
mod puzzles;
mod store;
mod updater;

use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, RunEvent};

use book::OpeningBook;
use chess_core::GameSession;
use commands::AppState;
use engine::EngineActor;
use guides::GuideLibrary;
use puzzles::PuzzleBank;
use store::GameStore;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let handle_info = app.handle().clone();
            let handle_best = app.handle().clone();
            let handle_state = app.handle().clone();

            let engine = Arc::new(EngineActor::new(
                move |ev| {
                    let _ = handle_info.emit("engine://info", ev);
                },
                move |ev| {
                    let _ = handle_best.emit("engine://bestmove", ev);
                },
                move |ev| {
                    let _ = handle_state.emit("engine://state", ev);
                },
            ));

            #[cfg(target_os = "android")]
            let store = match app.path().app_data_dir() {
                Ok(dir) => GameStore::open_at(dir.join("coach.db")),
                Err(_) => GameStore::open_default(),
            };
            #[cfg(not(target_os = "android"))]
            let store = GameStore::open_default();

            let _ = store.seed_builtin_library(
                store::BUILTIN_2025_SOURCE,
                include_str!("../../data/tournaments_2025.pgn"),
            );

            let state = AppState {
                session: Mutex::new(GameSession::new_default()),
                engine,
                book: OpeningBook::load(),
                guides: GuideLibrary::load(),
                puzzles: PuzzleBank::load(),
                store,
            };
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_bootstrap,
            commands::engine_start,
            commands::engine_stop,
            commands::engine_analyze,
            commands::engine_best_move,
            commands::new_game,
            commands::play_move,
            commands::navigate_ply,
            commands::load_position_moves,
            commands::book_lookup,
            commands::coach_explain_move,
            commands::fen_snapshot,
            commands::guide_list,
            commands::guide_get,
            commands::puzzle_pick,
            commands::puzzle_record,
            commands::game_save,
            commands::game_list,
            commands::game_delete,
            commands::pgn_export,
            commands::pgn_import,
            commands::library_query,
            commands::library_get_game,
            commands::library_import_pgn,
            commands::library_delete_source,
            commands::settings_set,
            commands::ollama_status,
            commands::ollama_ask,
            commands::app_version,
            commands::update_check,
            commands::update_install,
            commands::update_restart,
        ])
        .build(tauri::generate_context!())
        .expect("error building Amusnaw");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.engine.shutdown();
            }
        }
    });
}
