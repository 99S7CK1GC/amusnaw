use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::chess_core::{apply_uci, parse_fen, pos_to_fen, pv_uci_to_san};

pub const DEFAULT_STOCKFISH_PATH: &str =
    "/mnt/Data/Projects/ai-chess-coach/bin/stockfish/stockfish-linux-x86-64-universal";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineInfoEvent {
    pub epoch: u64,
    pub depth: u32,
    pub multipv: u32,
    pub score_cp: Option<i32>,
    pub mate: Option<i32>,
    pub wdl: Option<[u32; 3]>,
    pub nodes: Option<u64>,
    pub nps: Option<u64>,
    pub pv_uci: Vec<String>,
    pub pv_san: Vec<String>,
    pub fen: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineBestMoveEvent {
    pub epoch: u64,
    pub uci: String,
    pub ponder: Option<String>,
    pub mode: String, // "play" | "analyze"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStateEvent {
    pub status: String, // "starting" | "ready" | "thinking" | "error"
    pub engine_name: Option<String>,
    pub path: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchMode {
    Idle,
    Play,
    Analyze,
}

#[derive(Debug, Clone)]
pub struct ParsedInfo {
    pub depth: u32,
    pub multipv: u32,
    pub score_cp: Option<i32>,
    pub mate: Option<i32>,
    pub wdl: Option<[u32; 3]>,
    pub nodes: Option<u64>,
    pub nps: Option<u64>,
    pub pv_uci: Vec<String>,
}

/// Pure UCI `info` line parser — unit-testable with zero process spawn.
pub fn parse_uci_info(line: &str, white_to_move: bool) -> Option<ParsedInfo> {
    if !line.starts_with("info ") || line.contains(" lowerbound") || line.contains(" upperbound") {
        return None;
    }
    let tokens: Vec<&str> = line.split_whitespace().collect();
    let mut depth = None;
    let mut multipv = 1u32;
    let mut score_cp = None;
    let mut mate = None;
    let mut wdl = None;
    let mut nodes = None;
    let mut nps = None;
    let mut pv_uci = Vec::new();

    let mut i = 1;
    while i < tokens.len() {
        match tokens[i] {
            "depth" => {
                if let Some(v) = tokens.get(i + 1).and_then(|s| s.parse().ok()) {
                    depth = Some(v);
                }
                i += 2;
            }
            "multipv" => {
                if let Some(v) = tokens.get(i + 1).and_then(|s| s.parse().ok()) {
                    multipv = v;
                }
                i += 2;
            }
            "score" => {
                if let (Some(&kind), Some(val_s)) = (tokens.get(i + 1), tokens.get(i + 2)) {
                    if let Ok(val) = val_s.parse::<i32>() {
                        // Normalize scores to White's perspective for consistent UI eval bar.
                        let norm = if white_to_move { val } else { -val };
                        if kind == "cp" {
                            score_cp = Some(norm);
                            mate = None;
                        } else if kind == "mate" {
                            mate = Some(norm);
                            score_cp = None;
                        }
                    }
                }
                i += 3;
            }
            "wdl" => {
                if let (Some(w), Some(d), Some(l)) = (
                    tokens.get(i + 1).and_then(|s| s.parse::<u32>().ok()),
                    tokens.get(i + 2).and_then(|s| s.parse::<u32>().ok()),
                    tokens.get(i + 3).and_then(|s| s.parse::<u32>().ok()),
                ) {
                    // Normalize WDL to White's perspective: [white_win, draw, black_win]
                    wdl = Some(if white_to_move { [w, d, l] } else { [l, d, w] });
                }
                i += 4;
            }
            "nodes" => {
                if let Some(v) = tokens.get(i + 1).and_then(|s| s.parse().ok()) {
                    nodes = Some(v);
                }
                i += 2;
            }
            "nps" => {
                if let Some(v) = tokens.get(i + 1).and_then(|s| s.parse().ok()) {
                    nps = Some(v);
                }
                i += 2;
            }
            "pv" => {
                pv_uci = tokens[i + 1..].iter().map(|s| s.to_string()).collect();
                break;
            }
            _ => i += 1,
        }
    }

    let depth = depth?;
    if pv_uci.is_empty() && score_cp.is_none() && mate.is_none() {
        return None;
    }
    Some(ParsedInfo {
        depth,
        multipv,
        score_cp,
        mate,
        wdl,
        nodes,
        nps,
        pv_uci,
    })
}

pub fn parse_uci_bestmove(line: &str) -> Option<(String, Option<String>)> {
    let mut parts = line.split_whitespace();
    if parts.next()? != "bestmove" {
        return None;
    }
    let mv = parts.next()?.to_string();
    if mv == "(none)" || mv == "0000" {
        return None;
    }
    let ponder = if parts.next() == Some("ponder") {
        parts.next().map(|s| s.to_string())
    } else {
        None
    };
    Some((mv, ponder))
}

/// Computes effort parameters for opponent strength (500–2500).
/// Uses native UCI_Elo when >= engine minimum (1320 for Stockfish 19),
/// otherwise smooth node-capped Skill Level 0 play.
pub fn opponent_go_params(elo: u32, min_elo: u32, max_elo: u32) -> (bool, Option<u32>, u32, String) {
    let clamped = elo.clamp(500, 2500);
    if clamped >= min_elo {
        let target = clamped.min(max_elo);
        (true, Some(target), 20, "go movetime 850".to_string())
    } else {
        let ratio = (clamped - 500) as f64 / (min_elo.saturating_sub(500).max(1)) as f64;
        let nodes = (64.0 * 400.0_f64.powf(ratio)).round() as u32;
        (false, None, 0, format!("go nodes {}", nodes.max(64)))
    }
}

pub fn resolve_stockfish_path(preferred: Option<&str>) -> Option<PathBuf> {
    if let Some(p) = preferred.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(p);
        if path.is_file() {
            return Some(path);
        }
    }
    if let Ok(env_path) = std::env::var("AMUSNAW_STOCKFISH_PATH") {
        let p = PathBuf::from(env_path.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    #[cfg(target_os = "android")]
    {
        if let Ok(maps) = std::fs::read_to_string("/proc/self/maps") {
            for line in maps.lines() {
                if let Some(idx) = line.find('/') {
                    let mapped = line[idx..].trim();
                    if mapped.ends_with("libamusnaw_lib.so") {
                        if let Some(dir) = Path::new(mapped).parent() {
                            let candidate = dir.join("libstockfish.so");
                            if candidate.is_file() {
                                return Some(candidate);
                            }
                        }
                    }
                }
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in [
                "amusnaw-stockfish",
                "stockfish",
                "libstockfish.so",
                "stockfish-linux-x86-64-universal",
            ] {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    let default_path = Path::new(DEFAULT_STOCKFISH_PATH);
    if default_path.is_file() {
        return Some(default_path.to_path_buf());
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("stockfish");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Replays `moves_uci` onto `fen` so analysis/PV conversion always uses the true current position.
pub fn resolve_position(fen: &str, moves_uci: &[String]) -> (String, bool) {
    if let Ok(mut pos) = parse_fen(fen) {
        let mut replayed_ok = true;
        for uci in moves_uci {
            match apply_uci(&pos, uci) {
                Ok((_, next)) => pos = next,
                Err(_) => {
                    replayed_ok = false;
                    break;
                }
            }
        }
        if replayed_ok {
            let cur_fen = pos_to_fen(&pos);
            let wtm = cur_fen.split_whitespace().nth(1).unwrap_or("w") == "w";
            return (cur_fen, wtm);
        }
    }
    let wtm = fen.split_whitespace().nth(1).unwrap_or("w") == "w";
    (fen.to_string(), wtm)
}

struct ActiveSearch {
    epoch: u64,
    mode: SearchMode,
    fen: String,
    white_to_move: bool,
}

#[derive(Default)]
struct EngineMeta {
    name: Option<String>,
    min_elo: u32,
    max_elo: u32,
}

pub struct EngineActor {
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    reader: Mutex<Option<JoinHandle<()>>>,
    cmd_lock: Mutex<()>,
    epoch: Arc<AtomicU64>,
    shutting_down: Arc<AtomicBool>,
    ready_seq: Arc<(Mutex<u64>, Condvar)>,
    active: Arc<Mutex<ActiveSearch>>,
    meta: Arc<Mutex<EngineMeta>>,
    pub active_path: Mutex<Option<String>>,
    threads: Mutex<u32>,
    hash_mb: Mutex<u32>,
    on_info: Arc<dyn Fn(EngineInfoEvent) + Send + Sync>,
    on_bestmove: Arc<dyn Fn(EngineBestMoveEvent) + Send + Sync>,
    on_state: Arc<dyn Fn(EngineStateEvent) + Send + Sync>,
}

impl EngineActor {
    pub fn new(
        on_info: impl Fn(EngineInfoEvent) + Send + Sync + 'static,
        on_bestmove: impl Fn(EngineBestMoveEvent) + Send + Sync + 'static,
        on_state: impl Fn(EngineStateEvent) + Send + Sync + 'static,
    ) -> Self {
        Self {
            child: Mutex::new(None),
            stdin: Mutex::new(None),
            reader: Mutex::new(None),
            cmd_lock: Mutex::new(()),
            epoch: Arc::new(AtomicU64::new(0)),
            shutting_down: Arc::new(AtomicBool::new(false)),
            ready_seq: Arc::new((Mutex::new(0), Condvar::new())),
            active: Arc::new(Mutex::new(ActiveSearch {
                epoch: 0,
                mode: SearchMode::Idle,
                fen: String::new(),
                white_to_move: true,
            })),
            meta: Arc::new(Mutex::new(EngineMeta {
                name: None,
                min_elo: 1320,
                max_elo: 3190,
            })),
            active_path: Mutex::new(None),
            threads: Mutex::new(2),
            hash_mb: Mutex::new(64),
            on_info: Arc::new(on_info),
            on_bestmove: Arc::new(on_bestmove),
            on_state: Arc::new(on_state),
        }
    }

    pub fn is_running(&self) -> bool {
        self.child
            .lock()
            .ok()
            .and_then(|g| g.is_some().then_some(()))
            .is_some()
    }

    pub fn start(&self, preferred_path: Option<&str>, threads: u32, hash_mb: u32) -> Result<String, String> {
        self.shutdown();
        self.shutting_down.store(false, Ordering::SeqCst);

        let threads = threads.clamp(1, 6);
        let hash_mb = hash_mb.clamp(16, 512);
        *self.threads.lock().unwrap() = threads;
        *self.hash_mb.lock().unwrap() = hash_mb;

        let Some(path) = resolve_stockfish_path(preferred_path) else {
            let msg = "Stockfish binary not found. Set its path in Settings.".to_string();
            (self.on_state)(EngineStateEvent {
                status: "error".into(),
                engine_name: None,
                path: None,
                message: Some(msg.clone()),
            });
            return Err(msg);
        };

        let path_str = path.to_string_lossy().to_string();
        (self.on_state)(EngineStateEvent {
            status: "starting".into(),
            engine_name: None,
            path: Some(path_str.clone()),
            message: Some("Starting Stockfish...".into()),
        });

        let mut child = Command::new(&path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| {
                let msg = format!("Failed to launch Stockfish at {path_str}: {e}");
                (self.on_state)(EngineStateEvent {
                    status: "error".into(),
                    engine_name: None,
                    path: Some(path_str.clone()),
                    message: Some(msg.clone()),
                });
                msg
            })?;

        let stdin = child.stdin.take().ok_or("Missing Stockfish stdin")?;
        let stdout = child.stdout.take().ok_or("Missing Stockfish stdout")?;

        *self.stdin.lock().unwrap() = Some(stdin);
        *self.child.lock().unwrap() = Some(child);
        *self.active_path.lock().unwrap() = Some(path_str.clone());

        let epoch_ref = Arc::clone(&self.epoch);
        let shutting_ref = Arc::clone(&self.shutting_down);
        let ready_ref = Arc::clone(&self.ready_seq);
        let active_ref = Arc::clone(&self.active);
        let meta_ref = Arc::clone(&self.meta);
        let on_info = Arc::clone(&self.on_info);
        let on_bestmove = Arc::clone(&self.on_bestmove);
        let on_state = Arc::clone(&self.on_state);
        let path_clone = path_str.clone();

        let handle = thread::Builder::new()
            .name("amusnaw-uci".into())
            .spawn(move || {
                let reader = BufReader::new(stdout);
                let mut last_emit = Instant::now() - Duration::from_millis(200);
                let mut pending_lines: Vec<EngineInfoEvent> = Vec::new();
                let throttle = Duration::from_millis(80); // ~12.5 Hz max IPC rate

                for line_res in reader.lines() {
                    let Ok(line) = line_res else { break };
                    let line = line.trim();
                    if line.is_empty() {
                        continue;
                    }

                    if let Some(name) = line.strip_prefix("id name ") {
                        if let Ok(mut m) = meta_ref.lock() {
                            m.name = Some(name.trim().to_string());
                        }
                        continue;
                    }

                    if line.starts_with("option name UCI_Elo ") {
                        let toks: Vec<&str> = line.split_whitespace().collect();
                        let mut min_v = None;
                        let mut max_v = None;
                        for w in toks.windows(2) {
                            if w[0] == "min" {
                                min_v = w[1].parse().ok();
                            } else if w[0] == "max" {
                                max_v = w[1].parse().ok();
                            }
                        }
                        if let (Some(mn), Some(mx)) = (min_v, max_v) {
                            if let Ok(mut m) = meta_ref.lock() {
                                m.min_elo = mn;
                                m.max_elo = mx;
                            }
                        }
                        continue;
                    }

                    if line == "uciok" {
                        let name = meta_ref.lock().ok().and_then(|m| m.name.clone());
                        on_state(EngineStateEvent {
                            status: "ready".into(),
                            engine_name: name,
                            path: Some(path_clone.clone()),
                            message: None,
                        });
                        continue;
                    }

                    if line == "readyok" {
                        if let Ok(mut seq) = ready_ref.0.lock() {
                            *seq = seq.wrapping_add(1);
                            ready_ref.1.notify_all();
                        }
                        continue;
                    }

                    if line.starts_with("info ") {
                        let (cur_epoch, cur_mode, cur_fen, wtm) = {
                            let a = active_ref.lock().unwrap();
                            (a.epoch, a.mode, a.fen.clone(), a.white_to_move)
                        };
                        if cur_epoch != epoch_ref.load(Ordering::SeqCst)
                            || cur_mode != SearchMode::Analyze
                        {
                            continue;
                        }
                        if let Some(parsed) = parse_uci_info(line, wtm) {
                            let pv_san = pv_uci_to_san(&cur_fen, &parsed.pv_uci, 8);
                            let ev = EngineInfoEvent {
                                epoch: cur_epoch,
                                depth: parsed.depth,
                                multipv: parsed.multipv,
                                score_cp: parsed.score_cp,
                                mate: parsed.mate,
                                wdl: parsed.wdl,
                                nodes: parsed.nodes,
                                nps: parsed.nps,
                                pv_uci: parsed.pv_uci,
                                pv_san,
                                fen: cur_fen,
                            };
                            if let Some(slot) = pending_lines
                                .iter_mut()
                                .find(|e| e.multipv == ev.multipv && e.epoch == ev.epoch)
                            {
                                *slot = ev;
                            } else {
                                pending_lines.retain(|e| e.epoch == cur_epoch);
                                pending_lines.push(ev);
                            }
                            if last_emit.elapsed() >= throttle {
                                for item in pending_lines.drain(..) {
                                    on_info(item);
                                }
                                last_emit = Instant::now();
                            }
                        }
                        continue;
                    }

                    if line.starts_with("bestmove ") {
                        let (cur_epoch, cur_mode, cur_fen) = {
                            let a = active_ref.lock().unwrap();
                            (a.epoch, a.mode, a.fen.clone())
                        };
                        let live_epoch = epoch_ref.load(Ordering::SeqCst);
                        // Flush any remaining latest info for the finished analysis search.
                        if cur_epoch == live_epoch && cur_mode == SearchMode::Analyze {
                            for item in pending_lines.drain(..) {
                                if item.epoch == live_epoch {
                                    on_info(item);
                                }
                            }
                        } else {
                            pending_lines.clear();
                        }
                        if cur_epoch == live_epoch && cur_mode != SearchMode::Idle {
                            if let Some((uci, ponder)) = parse_uci_bestmove(line) {
                                let legal_play = cur_mode != SearchMode::Play
                                    || parse_fen(&cur_fen)
                                        .and_then(|p| apply_uci(&p, &uci))
                                        .is_ok();
                                if legal_play {
                                    on_bestmove(EngineBestMoveEvent {
                                        epoch: cur_epoch,
                                        uci,
                                        ponder,
                                        mode: if cur_mode == SearchMode::Play {
                                            "play".into()
                                        } else {
                                            "analyze".into()
                                        },
                                    });
                                } else {
                                    // Notify UI instead of silently hanging in "thinking..."
                                    on_bestmove(EngineBestMoveEvent {
                                        epoch: cur_epoch,
                                        uci: "(none)".into(),
                                        ponder: None,
                                        mode: "play".into(),
                                    });
                                }
                            } else {
                                on_bestmove(EngineBestMoveEvent {
                                    epoch: cur_epoch,
                                    uci: "(none)".into(),
                                    ponder: None,
                                    mode: if cur_mode == SearchMode::Play {
                                        "play".into()
                                    } else {
                                        "analyze".into()
                                    },
                                });
                            }
                            if let Ok(mut a) = active_ref.lock() {
                                if a.epoch == live_epoch {
                                    a.mode = SearchMode::Idle;
                                }
                            }
                            let name = meta_ref.lock().ok().and_then(|m| m.name.clone());
                            on_state(EngineStateEvent {
                                status: "ready".into(),
                                engine_name: name,
                                path: Some(path_clone.clone()),
                                message: None,
                            });
                        }
                    }
                }

                if !shutting_ref.load(Ordering::SeqCst) {
                    on_state(EngineStateEvent {
                        status: "error".into(),
                        engine_name: None,
                        path: Some(path_clone),
                        message: Some("Stockfish process exited unexpectedly.".into()),
                    });
                }
            })
            .map_err(|e| format!("Failed to spawn UCI reader thread: {e}"))?;

        *self.reader.lock().unwrap() = Some(handle);

        self.send_raw("uci")?;
        self.send_raw(&format!("setoption name Threads value {threads}"))?;
        self.send_raw(&format!("setoption name Hash value {hash_mb}"))?;
        self.send_raw("setoption name UCI_ShowWDL value true")?;
        self.wait_ready(Duration::from_secs(5));

        Ok(path_str)
    }

    fn send_raw(&self, cmd: &str) -> Result<(), String> {
        let mut guard = self.stdin.lock().unwrap();
        let Some(stdin) = guard.as_mut() else {
            return Err("Stockfish is not running".to_string());
        };
        writeln!(stdin, "{cmd}").map_err(|e| format!("UCI write failed: {e}"))?;
        stdin.flush().map_err(|e| format!("UCI flush failed: {e}"))?;
        Ok(())
    }

    fn wait_ready(&self, timeout: Duration) {
        let cur_seq = match self.ready_seq.0.lock() {
            Ok(g) => *g,
            Err(_) => return,
        };
        if self.send_raw("isready").is_err() {
            return;
        }
        if let Ok(guard) = self.ready_seq.0.lock() {
            let _ = self.ready_seq.1.wait_timeout_while(
                guard,
                timeout,
                |seq| *seq == cur_seq && !self.shutting_down.load(Ordering::SeqCst),
            );
        }
    }

    /// Sends `stop` + `isready` and waits up to 3s for `readyok` so any stale
    /// `bestmove` from the previous search is flushed before starting the next epoch.
    fn sync_stop(&self) {
        let cur_seq = match self.ready_seq.0.lock() {
            Ok(g) => *g,
            Err(_) => return,
        };
        if self.send_raw("stop").is_err() || self.send_raw("isready").is_err() {
            return;
        }
        if let Ok(guard) = self.ready_seq.0.lock() {
            let _ = self.ready_seq.1.wait_timeout_while(
                guard,
                Duration::from_secs(3),
                |seq| *seq == cur_seq && !self.shutting_down.load(Ordering::SeqCst),
            );
        }
    }

    pub fn stop(&self) {
        let _cmd_guard = self.cmd_lock.lock().unwrap();
        self.epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut a) = self.active.lock() {
            a.mode = SearchMode::Idle;
        }
        let _ = self.send_raw("stop");
    }

    pub fn analyze(&self, fen: &str, moves_uci: &[String], multipv: u32, depth: u32) -> Result<u64, String> {
        let _cmd_guard = self.cmd_lock.lock().unwrap();
        if !self.is_running() {
            return Err("Stockfish is not running".to_string());
        }
        let new_epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut a = self.active.lock().unwrap();
            a.mode = SearchMode::Idle;
        }
        self.sync_stop();

        let (cur_fen, white_to_move) = resolve_position(fen, moves_uci);
        {
            let mut a = self.active.lock().unwrap();
            a.epoch = new_epoch;
            a.mode = SearchMode::Analyze;
            a.fen = cur_fen;
            a.white_to_move = white_to_move;
        }

        self.send_raw(&format!("setoption name MultiPV value {}", multipv.clamp(1, 4)))?;
        self.send_raw("setoption name UCI_LimitStrength value false")?;
        self.send_raw("setoption name Skill Level value 20")?;

        let pos_cmd = if moves_uci.is_empty() {
            format!("position fen {fen}")
        } else {
            format!("position fen {fen} moves {}", moves_uci.join(" "))
        };
        self.send_raw(&pos_cmd)?;
        self.send_raw(&format!("go depth {}", depth.clamp(8, 28)))?;

        let name = self.meta.lock().ok().and_then(|m| m.name.clone());
        let path = self.active_path.lock().ok().and_then(|p| p.clone());
        (self.on_state)(EngineStateEvent {
            status: "thinking".into(),
            engine_name: name,
            path,
            message: Some("Analyzing...".into()),
        });
        Ok(new_epoch)
    }

    pub fn best_move(&self, fen: &str, moves_uci: &[String], elo: u32) -> Result<u64, String> {
        let _cmd_guard = self.cmd_lock.lock().unwrap();
        if !self.is_running() {
            return Err("Stockfish is not running".to_string());
        }
        let new_epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut a = self.active.lock().unwrap();
            a.mode = SearchMode::Idle;
        }
        self.sync_stop();

        let (cur_fen, white_to_move) = resolve_position(fen, moves_uci);
        let (min_elo, max_elo) = {
            let m = self.meta.lock().unwrap();
            (m.min_elo, m.max_elo)
        };
        let (limited, target_elo, skill, go_cmd) = opponent_go_params(elo, min_elo, max_elo);

        {
            let mut a = self.active.lock().unwrap();
            a.epoch = new_epoch;
            a.mode = SearchMode::Play;
            a.fen = cur_fen;
            a.white_to_move = white_to_move;
        }

        self.send_raw("setoption name MultiPV value 1")?;
        self.send_raw(&format!("setoption name UCI_LimitStrength value {limited}"))?;
        if let Some(e) = target_elo {
            self.send_raw(&format!("setoption name UCI_Elo value {e}"))?;
        } else {
            self.send_raw(&format!("setoption name Skill Level value {skill}"))?;
        }
        let pos_cmd = if moves_uci.is_empty() {
            format!("position fen {fen}")
        } else {
            format!("position fen {fen} moves {}", moves_uci.join(" "))
        };
        self.send_raw(&pos_cmd)?;
        self.send_raw(&go_cmd)?;

        let name = self.meta.lock().ok().and_then(|m| m.name.clone());
        let path = self.active_path.lock().ok().and_then(|p| p.clone());
        (self.on_state)(EngineStateEvent {
            status: "thinking".into(),
            engine_name: name,
            path,
            message: Some("Thinking...".into()),
        });
        Ok(new_epoch)
    }

    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        self.epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut seq) = self.ready_seq.0.lock() {
            *seq = seq.wrapping_add(1);
            self.ready_seq.1.notify_all();
        }

        // Send quit gracefully first
        if let Ok(mut guard) = self.stdin.lock() {
            if let Some(mut stdin) = guard.take() {
                let _ = writeln!(stdin, "stop");
                let _ = writeln!(stdin, "quit");
                let _ = stdin.flush();
            }
        }

        // Wait up to 200ms before force-killing
        if let Ok(mut child_guard) = self.child.lock() {
            if let Some(mut child) = child_guard.take() {
                let deadline = Instant::now() + Duration::from_millis(200);
                while Instant::now() < deadline {
                    if let Ok(Some(_)) = child.try_wait() {
                        break;
                    }
                    thread::sleep(Duration::from_millis(15));
                }
                let _ = child.kill();
                let _ = child.wait();
            }
        }

        if let Ok(mut r) = self.reader.lock() {
            if let Some(handle) = r.take() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for EngineActor {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_info_line_white_and_black_normalized() {
        let line = "info depth 18 multipv 2 score cp -42 wdl 120 680 200 nodes 451234 nps 900000 pv e7e5 g1f3";
        let white = parse_uci_info(line, true).unwrap();
        assert_eq!(white.depth, 18);
        assert_eq!(white.multipv, 2);
        assert_eq!(white.score_cp, Some(-42));
        assert_eq!(white.wdl, Some([120, 680, 200]));
        assert_eq!(white.pv_uci, vec!["e7e5", "g1f3"]);

        let black = parse_uci_info(line, false).unwrap();
        assert_eq!(black.score_cp, Some(42));
        assert_eq!(black.wdl, Some([200, 680, 120]));
    }

    #[test]
    fn parses_bestmove_with_ponder() {
        let (mv, ponder) = parse_uci_bestmove("bestmove e2e4 ponder e7e5").unwrap();
        assert_eq!(mv, "e2e4");
        assert_eq!(ponder.as_deref(), Some("e7e5"));
        assert!(parse_uci_bestmove("bestmove (none)").is_none());
    }

    #[test]
    fn computes_opponent_profiles() {
        let (lim_hi, elo_hi, _, cmd_hi) = opponent_go_params(1600, 1320, 3190);
        assert!(lim_hi);
        assert_eq!(elo_hi, Some(1600));
        assert!(cmd_hi.contains("movetime"));

        let (lim_lo, elo_lo, skill_lo, cmd_lo) = opponent_go_params(800, 1320, 3190);
        assert!(!lim_lo);
        assert_eq!(elo_lo, None);
        assert_eq!(skill_lo, 0);
        assert!(cmd_lo.starts_with("go nodes "));
    }

    #[test]
    fn resolves_current_fen_and_side_to_move_after_replay() {
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let (cur_fen, wtm) = resolve_position(start, &["e2e4".to_string()]);
        assert!(!wtm);
        assert!(cur_fen.contains(" b "));
        let pv = pv_uci_to_san(&cur_fen, &["e7e5".to_string(), "g1f3".to_string()], 4);
        assert_eq!(pv, vec!["e5", "Nf3"]);

        // Custom FEN replay preserves the custom position instead of startpos.
        let custom = "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1";
        let (after_custom, custom_wtm) = resolve_position(custom, &["e2e4".to_string()]);
        assert!(!custom_wtm);
        assert!(after_custom.contains("4P3") || after_custom.contains("4k3"));
        assert!(after_custom.contains(" b "));
    }

    #[test]
    fn plays_full_game_against_real_stockfish_without_stalling() {
        use std::sync::mpsc;
        if !Path::new(DEFAULT_STOCKFISH_PATH).is_file() {
            return;
        }
        let (tx, rx) = mpsc::channel::<EngineBestMoveEvent>();
        let actor = EngineActor::new(
            |_info| {},
            move |bm| {
                let _ = tx.send(bm);
            },
            |_st| {},
        );
        actor
            .start(Some(DEFAULT_STOCKFISH_PATH), 2, 64)
            .expect("start stockfish");

        // Game 1: Human as White, Stockfish as Black (Elo 1200 -> 1400), alternating grading cutoffs
        let mut session = crate::chess_core::GameSession::from_fen(None).unwrap();
        let mut moves_played = 0usize;
        let mut castles = 0usize;
        let mut captures = 0usize;

        for turn in 0..80 {
            let snap = session.snapshot();
            if snap.status != "active" {
                eprintln!(
                    "Game 1 ended at ply {} status={} winner={:?} moves_played={} castles={} captures={}",
                    snap.ply, snap.status, snap.winner, moves_played, castles, captures
                );
                break;
            }
            let moves_uci: Vec<String> = snap.history.iter().map(|m| m.uci.clone()).collect();

            if snap.turn == 'w' {
                // Simulate background analysis interrupted by a fast human move
                let _ = actor.analyze(&snap.initial_fen, &moves_uci, 2, 18);
                thread::sleep(Duration::from_millis(if turn % 3 == 0 { 15 } else { 45 }));

                // Pick a legal move preferring castle, capture, developing/center, else first
                let chosen = snap
                    .legal_moves
                    .iter()
                    .find(|m| m.san.starts_with("O-O"))
                    .or_else(|| snap.legal_moves.iter().find(|m| m.san.contains('x')))
                    .or_else(|| snap.legal_moves.iter().find(|m| m.san == "e4" || m.san == "d4" || m.san == "Nf3" || m.san == "Bc4"))
                    .or_else(|| snap.legal_moves.first())
                    .expect("at least one legal move");
                session.play_uci(&chosen.uci).expect("human move legal");
                if let Some(lm) = session.snapshot().last_move {
                    if lm.is_castle {
                        castles += 1;
                    }
                    if lm.is_capture {
                        captures += 1;
                    }
                }
                moves_played += 1;

                // Simulate post-move depth-12 coach grading (just like App.tsx)
                let after = session.snapshot();
                if after.status != "active" {
                    eprintln!("Game 1 ended on White move at ply {} status={}", after.ply, after.status);
                    break;
                }
                let after_uci: Vec<String> = after.history.iter().map(|m| m.uci.clone()).collect();
                let grade_epoch = actor
                    .analyze(&after.initial_fen, &after_uci, 2, 12)
                    .expect("grade analyze");
                if turn % 2 == 0 {
                    thread::sleep(Duration::from_millis(20));
                } else {
                    let deadline = Instant::now() + Duration::from_secs(6);
                    loop {
                        let rem = deadline.saturating_duration_since(Instant::now());
                        match rx.recv_timeout(rem) {
                            Ok(bm) if bm.epoch == grade_epoch && bm.mode == "analyze" => break,
                            Ok(_) => continue,
                            Err(_) => panic!("grade analyze stalled on turn {turn}"),
                        }
                    }
                }
            } else {
                let elo = if turn < 24 { 1200 } else { 1400 };
                let play_epoch = actor
                    .best_move(&snap.initial_fen, &moves_uci, elo)
                    .expect("best_move");
                let deadline = Instant::now() + Duration::from_secs(6);
                let bm = loop {
                    let rem = deadline.saturating_duration_since(Instant::now());
                    match rx.recv_timeout(rem) {
                        Ok(bm) if bm.epoch == play_epoch && bm.mode == "play" => break bm,
                        Ok(_) => continue,
                        Err(_) => panic!(
                            "Stockfish stalled on turn {turn} (ply {}, elo {elo}, fen {})",
                            snap.ply, snap.fen
                        ),
                    }
                };
                assert_ne!(bm.uci, "(none)", "Stockfish returned (none) on active pos {}", snap.fen);
                session
                    .play_uci(&bm.uci)
                    .unwrap_or_else(|e| panic!("Stockfish returned illegal move {}: {e}", bm.uci));
                if let Some(lm) = session.snapshot().last_move {
                    if lm.is_castle {
                        castles += 1;
                    }
                    if lm.is_capture {
                        captures += 1;
                    }
                }
                moves_played += 1;
            }
        }

        // Game 2: Human plays Black — Stockfish makes move 1 immediately after new_game()
        let mut g2 = crate::chess_core::GameSession::from_fen(None).unwrap();
        actor.stop();
        let g2_snap = g2.snapshot();
        let ep1 = actor
            .best_move(&g2_snap.initial_fen, &[], 1200)
            .expect("stockfish as white move 1");
        let bm1 = loop {
            match rx.recv_timeout(Duration::from_secs(5)) {
                Ok(bm) if bm.epoch == ep1 && bm.mode == "play" => break bm,
                Ok(_) => continue,
                Err(_) => panic!("Stockfish as White stalled on move 1"),
            }
        };
        g2.play_uci(&bm1.uci).expect("stockfish white move 1 legal");

        // Stress rapid start/stop/best_move on a near-start position
        let stress_fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        for i in 0..10 {
            let _ = actor.analyze(stress_fen, &[], 2, 20);
            if i % 2 == 0 {
                actor.stop();
            }
            let ep = actor.best_move(stress_fen, &[], 1200).expect("stress best_move");
            let deadline = Instant::now() + Duration::from_secs(4);
            loop {
                let rem = deadline.saturating_duration_since(Instant::now());
                match rx.recv_timeout(rem) {
                    Ok(bm) if bm.epoch == ep && bm.mode == "play" => {
                        assert_ne!(bm.uci, "(none)");
                        break;
                    }
                    Ok(_) => continue,
                    Err(_) => panic!("Stockfish stalled in rapid stress loop iteration {i}"),
                }
            }
        }

        actor.shutdown();
        eprintln!(
            "Summary: game1_plies={} castles={} captures={} g2_sf_opening={}",
            moves_played, castles, captures, bm1.uci
        );
        assert!(moves_played >= 14, "expected meaningful game length, got {moves_played}");
    }
}
