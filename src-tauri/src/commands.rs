use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

use crate::book::{BookContinuation, OpeningBook, OpeningInfo};
use crate::chess_core::{parse_pgn_studies, GameSession, PgnStudy, PositionSnapshot};
use crate::coach::{explain_move, MoveExplanation};
use crate::engine::{resolve_stockfish_path, EngineActor};
use crate::guides::{GuideDoc, GuideLibrary, GuideSummary};
use crate::ollama::{ask_ollama, check_status, OllamaStatus};
use crate::puzzles::{Puzzle, PuzzleBank};
use crate::store::{
    GameStore, ImportSummary, LibraryGame, LibraryPage, LibraryQuery, PuzzleStats, SavedGame,
};
use crate::updater::{
    check_for_update, download_and_install, restart_app, UpdateCheckResult, UpdateInstallResult,
};

pub struct AppState {
    pub session: Mutex<GameSession>,
    pub engine: Arc<EngineActor>,
    pub book: OpeningBook,
    pub guides: GuideLibrary,
    pub puzzles: PuzzleBank,
    pub store: GameStore,
}

#[derive(serde::Serialize)]
pub struct AppBootstrap {
    pub position: PositionSnapshot,
    pub opening: Option<OpeningInfo>,
    pub continuations: Vec<BookContinuation>,
    pub stockfish_path: Option<String>,
    pub db_path: String,
    pub settings: HashMap<String, String>,
    pub puzzle_stats: PuzzleStats,
    pub puzzle_themes: Vec<String>,
    pub guides: Vec<GuideSummary>,
}

#[tauri::command]
pub fn app_bootstrap(state: State<'_, AppState>) -> Result<AppBootstrap, String> {
    let position = state.session.lock().unwrap().snapshot();
    let san_moves: Vec<String> = position.history[..position.ply]
        .iter()
        .map(|m| m.san.clone())
        .collect();
    let opening = state.book.lookup(&san_moves);
    let continuations = state.book.continuations(&san_moves);
    let settings = state.store.get_settings().unwrap_or_default();
    let preferred = settings.get("stockfish_path").map(String::as_str);
    let stockfish_path = resolve_stockfish_path(preferred).map(|p| p.to_string_lossy().to_string());
    let puzzle_stats = state.store.puzzle_stats().unwrap_or(PuzzleStats {
        attempted: 0,
        solved: 0,
    });
    Ok(AppBootstrap {
        position,
        opening,
        continuations,
        stockfish_path,
        db_path: state.store.db_path.clone(),
        settings,
        puzzle_stats,
        puzzle_themes: state.puzzles.themes(),
        guides: state.guides.summaries(),
    })
}

#[tauri::command]
pub fn engine_start(
    state: State<'_, AppState>,
    path: Option<String>,
    threads: Option<u32>,
    hash_mb: Option<u32>,
) -> Result<String, String> {
    let settings = state.store.get_settings().unwrap_or_default();
    let p = path.or_else(|| settings.get("stockfish_path").cloned());
    let default_threads = 2;
    let default_hash = if cfg!(target_os = "android") { 32 } else { 64 };
    let t = threads
        .or_else(|| settings.get("threads").and_then(|v| v.parse().ok()))
        .unwrap_or(default_threads);
    let h = hash_mb
        .or_else(|| settings.get("hash_mb").and_then(|v| v.parse().ok()))
        .unwrap_or(default_hash);
    state.engine.start(p.as_deref(), t, h)
}

#[tauri::command]
pub fn engine_stop(state: State<'_, AppState>) {
    state.engine.stop();
}

#[tauri::command]
pub fn engine_analyze(
    state: State<'_, AppState>,
    fen: String,
    moves_uci: Vec<String>,
    multipv: Option<u32>,
    depth: Option<u32>,
) -> Result<u64, String> {
    state
        .engine
        .analyze(&fen, &moves_uci, multipv.unwrap_or(2), depth.unwrap_or(18))
}

#[tauri::command]
pub fn engine_best_move(
    state: State<'_, AppState>,
    fen: String,
    moves_uci: Vec<String>,
    elo: u32,
) -> Result<u64, String> {
    state.engine.best_move(&fen, &moves_uci, elo)
}

#[tauri::command]
pub fn new_game(state: State<'_, AppState>, fen: Option<String>) -> Result<PositionSnapshot, String> {
    state.engine.stop();
    let session = GameSession::from_fen(fen.as_deref())?;
    let snap = session.snapshot();
    *state.session.lock().unwrap() = session;
    Ok(snap)
}

#[tauri::command]
pub fn play_move(state: State<'_, AppState>, uci: String) -> Result<PositionSnapshot, String> {
    let mut session = state.session.lock().unwrap();
    session.play_uci(&uci)?;
    Ok(session.snapshot())
}

#[tauri::command]
pub fn navigate_ply(state: State<'_, AppState>, ply: usize) -> PositionSnapshot {
    let mut session = state.session.lock().unwrap();
    session.navigate(ply);
    session.snapshot()
}

#[tauri::command]
pub fn load_position_moves(
    state: State<'_, AppState>,
    initial_fen: Option<String>,
    moves_uci: Vec<String>,
    cursor: Option<usize>,
) -> Result<PositionSnapshot, String> {
    state.engine.stop();
    let mut session = GameSession::from_moves(initial_fen.as_deref(), &moves_uci)?;
    if let Some(c) = cursor {
        session.navigate(c);
    }
    let snap = session.snapshot();
    *state.session.lock().unwrap() = session;
    Ok(snap)
}

#[tauri::command]
pub fn book_lookup(
    state: State<'_, AppState>,
    san_moves: Vec<String>,
) -> (Option<OpeningInfo>, Vec<BookContinuation>) {
    (state.book.lookup(&san_moves), state.book.continuations(&san_moves))
}

#[tauri::command]
pub fn coach_explain_move(
    after_fen: String,
    mover_color: String,
    played_san: String,
    to_sq: String,
    is_capture: bool,
    is_castle: bool,
    best_san: Option<String>,
    cp_before_white: Option<i32>,
    cp_after_white: Option<i32>,
    mate_before_white: Option<i32>,
    mate_after_white: Option<i32>,
    in_book: bool,
) -> MoveExplanation {
    let c = mover_color.chars().next().unwrap_or('w');
    explain_move(
        &after_fen,
        c,
        &played_san,
        &to_sq,
        is_capture,
        is_castle,
        best_san.as_deref(),
        cp_before_white,
        cp_after_white,
        mate_before_white,
        mate_after_white,
        in_book,
    )
}

#[tauri::command]
pub fn fen_snapshot(fen: String, uci: Option<String>) -> Result<PositionSnapshot, String> {
    let mut session = GameSession::from_fen(Some(&fen))?;
    if let Some(mv) = uci.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        session.play_uci(mv)?;
    }
    Ok(session.snapshot())
}

#[tauri::command]
pub fn guide_list(state: State<'_, AppState>) -> Vec<GuideSummary> {
    state.guides.summaries()
}

#[tauri::command]
pub fn guide_get(state: State<'_, AppState>, id: String) -> Result<GuideDoc, String> {
    state
        .guides
        .get(&id)
        .ok_or_else(|| format!("Unknown guide: {id}"))
}

#[tauri::command]
pub fn puzzle_pick(
    state: State<'_, AppState>,
    theme: Option<String>,
    index: usize,
) -> Result<Puzzle, String> {
    state
        .puzzles
        .pick(theme.as_deref(), index)
        .ok_or_else(|| "No puzzles available".to_string())
}

#[tauri::command]
pub fn puzzle_record(
    state: State<'_, AppState>,
    puzzle_id: String,
    solved: bool,
) -> Result<PuzzleStats, String> {
    state.store.record_puzzle(&puzzle_id, solved)
}

#[tauri::command]
pub fn game_save(
    state: State<'_, AppState>,
    title: String,
    white: String,
    black: String,
    result: String,
    eco: Option<String>,
    pgn: String,
) -> Result<i64, String> {
    state
        .store
        .save_game(&title, &white, &black, &result, eco.as_deref(), &pgn)
}

#[tauri::command]
pub fn game_list(state: State<'_, AppState>) -> Result<Vec<SavedGame>, String> {
    state.store.list_games()
}

#[tauri::command]
pub fn game_delete(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.store.delete_game(id)
}

#[tauri::command]
pub fn pgn_export(
    state: State<'_, AppState>,
    white: String,
    black: String,
    event: String,
) -> String {
    state.session.lock().unwrap().to_pgn(&white, &black, &event)
}

#[tauri::command]
pub fn pgn_import(raw: String) -> Result<Vec<PgnStudy>, String> {
    parse_pgn_studies(&raw)
}

#[tauri::command]
pub fn library_query(
    state: State<'_, AppState>,
    query: LibraryQuery,
) -> Result<LibraryPage, String> {
    state.store.query_library(&query)
}

#[tauri::command]
pub fn library_get_game(state: State<'_, AppState>, id: i64) -> Result<LibraryGame, String> {
    state.store.get_library_game(id)
}

#[tauri::command]
pub fn library_import_pgn(
    state: State<'_, AppState>,
    source: String,
    raw_pgn: String,
) -> Result<ImportSummary, String> {
    state.store.bulk_import_pgn(&source, &raw_pgn)
}

#[tauri::command]
pub fn library_delete_source(
    state: State<'_, AppState>,
    source: String,
) -> Result<usize, String> {
    state.store.delete_library_source(&source)
}

#[tauri::command]
pub fn settings_set(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    state.store.set_setting(&key, &value)
}

#[tauri::command]
pub fn ollama_status() -> OllamaStatus {
    check_status()
}

#[tauri::command]
pub fn ollama_ask(model: String, prompt: String) -> Result<String, String> {
    ask_ollama(&model, &prompt)
}

#[tauri::command]
pub fn app_version() -> String {
    crate::updater::CURRENT_VERSION.to_string()
}

#[tauri::command]
pub async fn update_check() -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(check_for_update)
        .await
        .map_err(|e| format!("Update check task failed: {e}"))?
}

#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    asset_url: String,
    asset_name: String,
    sha256_url: Option<String>,
) -> Result<UpdateInstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        download_and_install(
            &asset_url,
            &asset_name,
            sha256_url.as_deref(),
            |ev| {
                let _ = app.emit("updater://progress", ev);
            },
        )
    })
    .await
    .map_err(|e| format!("Update install task failed: {e}"))?
}

#[tauri::command]
pub fn update_restart(app: AppHandle) -> Result<(), String> {
    restart_app(&app)
}
