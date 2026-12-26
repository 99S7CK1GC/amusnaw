use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedGame {
    pub id: i64,
    pub title: String,
    pub white: String,
    pub black: String,
    pub result: String,
    pub eco: Option<String>,
    pub pgn: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PuzzleStats {
    pub attempted: u32,
    pub solved: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryGameSummary {
    pub id: i64,
    pub source: String,
    pub event: String,
    pub year: Option<i32>,
    pub date: Option<String>,
    pub white: String,
    pub black: String,
    pub white_elo: Option<i32>,
    pub black_elo: Option<i32>,
    pub result: String,
    pub eco: Option<String>,
    pub opening: Option<String>,
    pub ply_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryGame {
    pub id: i64,
    pub source: String,
    pub event: String,
    pub year: Option<i32>,
    pub date: Option<String>,
    pub white: String,
    pub black: String,
    pub white_elo: Option<i32>,
    pub black_elo: Option<i32>,
    pub result: String,
    pub eco: Option<String>,
    pub opening: Option<String>,
    pub ply_count: usize,
    pub pgn: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibrarySourceCount {
    pub source: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LibraryQuery {
    pub search: Option<String>,
    pub eco_group: Option<String>,
    pub source: Option<String>,
    pub result: Option<String>,
    pub page: usize,
    pub page_size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryPage {
    pub items: Vec<LibraryGameSummary>,
    pub total: usize,
    pub page: usize,
    pub page_size: usize,
    pub sources: Vec<LibrarySourceCount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportSummary {
    pub imported: usize,
    pub skipped: usize,
    pub errors: usize,
}

pub const BUILTIN_2025_SOURCE: &str = "2025-tournaments";

pub struct GameStore {
    conn: Mutex<Connection>,
    pub db_path: String,
}

impl GameStore {
    pub fn open_default() -> Self {
        Self::open_at(default_db_path())
    }

    pub fn open_at(path: PathBuf) -> Self {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match Connection::open(&path) {
            Ok(conn) => {
                let store = Self {
                    conn: Mutex::new(conn),
                    db_path: path.to_string_lossy().to_string(),
                };
                let _ = store.init_schema();
                store
            }
            Err(_) => {
                let conn = Connection::open_in_memory().expect("in-memory sqlite");
                let store = Self {
                    conn: Mutex::new(conn),
                    db_path: ":memory:".to_string(),
                };
                let _ = store.init_schema();
                store
            }
        }
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Self {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        let store = Self {
            conn: Mutex::new(conn),
            db_path: ":memory:".to_string(),
        };
        store.init_schema().unwrap();
        store
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS games (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                white TEXT NOT NULL,
                black TEXT NOT NULL,
                result TEXT NOT NULL,
                eco TEXT,
                pgn TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS puzzle_progress (
                puzzle_id TEXT PRIMARY KEY,
                attempts INTEGER NOT NULL DEFAULT 0,
                solved INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS library_games (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source TEXT NOT NULL,
                event TEXT NOT NULL,
                year INTEGER,
                date TEXT,
                white TEXT NOT NULL,
                black TEXT NOT NULL,
                white_elo INTEGER,
                black_elo INTEGER,
                result TEXT NOT NULL,
                eco TEXT,
                opening TEXT,
                ply_count INTEGER NOT NULL DEFAULT 0,
                pgn TEXT NOT NULL,
                dedup_hash TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_library_eco ON library_games(eco);
            CREATE INDEX IF NOT EXISTS idx_library_year ON library_games(year);
            CREATE INDEX IF NOT EXISTS idx_library_source ON library_games(source);
            CREATE INDEX IF NOT EXISTS idx_library_result ON library_games(result);
            CREATE INDEX IF NOT EXISTS idx_library_elo ON library_games(white_elo, black_elo);
            "#,
        )
        .map_err(|e| format!("DB init failed: {e}"))?;
        Ok(())
    }

    pub fn save_game(&self, title: &str, white: &str, black: &str, result: &str, eco: Option<&str>, pgn: &str) -> Result<i64, String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO games (title, white, black, result, eco, pgn) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![title, white, black, result, eco, pgn],
        )
        .map_err(|e| format!("Failed to save game: {e}"))?;
        Ok(conn.last_insert_rowid())
    }

    pub fn list_games(&self) -> Result<Vec<SavedGame>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT id, title, white, black, result, eco, pgn, created_at FROM games ORDER BY id DESC LIMIT 100")
            .map_err(|e| format!("Failed to query games: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(SavedGame {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    white: row.get(2)?,
                    black: row.get(3)?,
                    result: row.get(4)?,
                    eco: row.get(5)?,
                    pgn: row.get(6)?,
                    created_at: row.get(7)?,
                })
            })
            .map_err(|e| format!("Failed to map games: {e}"))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn delete_game(&self, id: i64) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM games WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete game: {e}"))?;
        Ok(())
    }

    pub fn record_puzzle(&self, puzzle_id: &str, solved: bool) -> Result<PuzzleStats, String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            r#"
            INSERT INTO puzzle_progress (puzzle_id, attempts, solved, updated_at)
            VALUES (?1, 1, ?2, datetime('now'))
            ON CONFLICT(puzzle_id) DO UPDATE SET
                attempts = attempts + 1,
                solved = MAX(solved, ?2),
                updated_at = datetime('now')
            "#,
            params![puzzle_id, if solved { 1 } else { 0 }],
        )
        .map_err(|e| format!("Failed to record puzzle: {e}"))?;
        drop(conn);
        self.puzzle_stats()
    }

    pub fn puzzle_stats(&self) -> Result<PuzzleStats, String> {
        let conn = self.conn.lock().unwrap();
        let (attempted, solved): (u32, u32) = conn
            .query_row(
                "SELECT COALESCE(SUM(attempts), 0), COALESCE(SUM(solved), 0) FROM puzzle_progress",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("Failed to load puzzle stats: {e}"))?;
        Ok(PuzzleStats { attempted, solved })
    }

    pub fn get_settings(&self) -> Result<HashMap<String, String>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT key, value FROM settings")
            .map_err(|e| format!("Failed to query settings: {e}"))?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        for r in rows {
            let (k, v) = r.map_err(|e| e.to_string())?;
            map.insert(k, v);
        }
        Ok(map)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2",
            params![key, value],
        )
        .map_err(|e| format!("Failed to save setting: {e}"))?;
        Ok(())
    }

    pub fn seed_builtin_library(&self, source: &str, raw_pgn: &str) -> Result<usize, String> {
        let existing: usize = {
            let conn = self.conn.lock().unwrap();
            conn.query_row(
                "SELECT COUNT(*) FROM library_games WHERE source = ?1",
                params![source],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to count builtin library: {e}"))?
        };
        if existing > 0 {
            return Ok(0);
        }
        let summary = self.bulk_import_pgn(source, raw_pgn)?;
        Ok(summary.imported)
    }

    pub fn bulk_import_pgn(&self, source: &str, raw_pgn: &str) -> Result<ImportSummary, String> {
        let chunks = split_pgn_chunks(raw_pgn);
        if chunks.is_empty() {
            return Err("No games found in PGN input".to_string());
        }
        let src = if source.trim().is_empty() {
            "imported"
        } else {
            source.trim()
        };

        let mut conn = self.conn.lock().unwrap();
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin import transaction: {e}"))?;

        let mut imported = 0usize;
        let mut skipped = 0usize;
        let mut errors = 0usize;

        {
            let mut stmt = tx
                .prepare_cached(
                    r#"
                    INSERT OR IGNORE INTO library_games
                        (source, event, year, date, white, black, white_elo, black_elo, result, eco, opening, ply_count, pgn, dedup_hash)
                    VALUES
                        (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                    "#,
                )
                .map_err(|e| format!("Failed to prepare import statement: {e}"))?;

            for chunk in chunks {
                let Some(meta) = extract_pgn_meta(&chunk) else {
                    errors += 1;
                    continue;
                };
                if meta.ply_count == 0 {
                    errors += 1;
                    continue;
                }
                if meta.is_nonstandard_variant {
                    skipped += 1;
                    continue;
                }
                let changed = stmt
                    .execute(params![
                        src,
                        meta.event,
                        meta.year,
                        meta.date,
                        meta.white,
                        meta.black,
                        meta.white_elo,
                        meta.black_elo,
                        meta.result,
                        meta.eco,
                        meta.opening,
                        meta.ply_count as i64,
                        chunk,
                        meta.dedup_hash,
                    ])
                    .map_err(|e| format!("Failed to insert game: {e}"))?;
                if changed > 0 {
                    imported += 1;
                } else {
                    skipped += 1;
                }
            }
        }

        tx.commit()
            .map_err(|e| format!("Failed to commit import transaction: {e}"))?;

        Ok(ImportSummary {
            imported,
            skipped,
            errors,
        })
    }

    pub fn query_library(&self, q: &LibraryQuery) -> Result<LibraryPage, String> {
        let page_size = q.page_size.clamp(1, 100);
        let page = q.page;
        let offset = page * page_size;

        let mut clauses: Vec<String> = Vec::new();
        let mut bound: Vec<String> = Vec::new();

        if let Some(src) = q.source.as_deref().map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
            bound.push(src.to_string());
            clauses.push(format!("source = ?{}", bound.len()));
        }

        if let Some(res) = q.result.as_deref().map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
            bound.push(res.to_string());
            clauses.push(format!("result = ?{}", bound.len()));
        }

        if let Some(group) = q.eco_group.as_deref().map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
            let expr = match group {
                "caro-kann" => Some("eco LIKE 'B1%'"),
                "queens-gambit" => Some("(eco >= 'D06' AND eco <= 'D69')"),
                "sicilian" => Some("(eco >= 'B20' AND eco <= 'B99')"),
                "french" => Some("(eco >= 'C00' AND eco <= 'C19')"),
                "e4-open" => Some("(eco >= 'C20' AND eco <= 'C99')"),
                "indian" => Some("(eco >= 'E00' AND eco <= 'E99')"),
                "other" => Some(
                    "(eco IS NULL OR (eco NOT LIKE 'B1%' AND NOT (eco >= 'D06' AND eco <= 'D69') AND NOT (eco >= 'B20' AND eco <= 'B99') AND NOT (eco >= 'C00' AND eco <= 'C99') AND NOT (eco >= 'E00' AND eco <= 'E99')))",
                ),
                _ => None,
            };
            if let Some(e) = expr {
                clauses.push(e.to_string());
            }
        }

        if let Some(search) = q.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let pat = format!("%{}%", search.to_lowercase());
            bound.push(pat);
            let idx = bound.len();
            clauses.push(format!(
                "(LOWER(white) LIKE ?{idx} OR LOWER(black) LIKE ?{idx} OR LOWER(event) LIKE ?{idx} OR LOWER(COALESCE(eco, '')) LIKE ?{idx} OR LOWER(COALESCE(opening, '')) LIKE ?{idx})"
            ));
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };

        let conn = self.conn.lock().unwrap();
        let params_refs: Vec<&dyn rusqlite::ToSql> =
            bound.iter().map(|s| s as &dyn rusqlite::ToSql).collect();

        let count_sql = format!("SELECT COUNT(*) FROM library_games {where_sql}");
        let total: usize = conn
            .query_row(&count_sql, params_refs.as_slice(), |row| {
                row.get::<_, i64>(0)
            })
            .map_err(|e| format!("Failed to count library games: {e}"))? as usize;

        let list_sql = format!(
            "SELECT id, source, event, year, date, white, black, white_elo, black_elo, result, eco, opening, ply_count \
             FROM library_games {where_sql} \
             ORDER BY COALESCE(year, 0) DESC, (COALESCE(white_elo, 0) + COALESCE(black_elo, 0)) DESC, id DESC \
             LIMIT {page_size} OFFSET {offset}"
        );
        let mut stmt = conn
            .prepare(&list_sql)
            .map_err(|e| format!("Failed to query library games: {e}"))?;
        let rows = stmt
            .query_map(params_refs.as_slice(), |row| {
                Ok(LibraryGameSummary {
                    id: row.get(0)?,
                    source: row.get(1)?,
                    event: row.get(2)?,
                    year: row.get(3)?,
                    date: row.get(4)?,
                    white: row.get(5)?,
                    black: row.get(6)?,
                    white_elo: row.get(7)?,
                    black_elo: row.get(8)?,
                    result: row.get(9)?,
                    eco: row.get(10)?,
                    opening: row.get(11)?,
                    ply_count: row.get::<_, i64>(12)? as usize,
                })
            })
            .map_err(|e| format!("Failed to map library games: {e}"))?;
        let mut items = Vec::new();
        for r in rows {
            items.push(r.map_err(|e| e.to_string())?);
        }

        let mut s_stmt = conn
            .prepare("SELECT source, COUNT(*) FROM library_games GROUP BY source ORDER BY source = ?1 DESC, source ASC")
            .map_err(|e| format!("Failed to list library sources: {e}"))?;
        let s_rows = s_stmt
            .query_map(params![BUILTIN_2025_SOURCE], |row| {
                Ok(LibrarySourceCount {
                    source: row.get(0)?,
                    count: row.get::<_, i64>(1)? as usize,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut sources = Vec::new();
        for r in s_rows {
            sources.push(r.map_err(|e| e.to_string())?);
        }

        Ok(LibraryPage {
            items,
            total,
            page,
            page_size,
            sources,
        })
    }

    pub fn get_library_game(&self, id: i64) -> Result<LibraryGame, String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, source, event, year, date, white, black, white_elo, black_elo, result, eco, opening, ply_count, pgn \
             FROM library_games WHERE id = ?1",
            params![id],
            |row| {
                Ok(LibraryGame {
                    id: row.get(0)?,
                    source: row.get(1)?,
                    event: row.get(2)?,
                    year: row.get(3)?,
                    date: row.get(4)?,
                    white: row.get(5)?,
                    black: row.get(6)?,
                    white_elo: row.get(7)?,
                    black_elo: row.get(8)?,
                    result: row.get(9)?,
                    eco: row.get(10)?,
                    opening: row.get(11)?,
                    ply_count: row.get::<_, i64>(12)? as usize,
                    pgn: row.get(13)?,
                })
            },
        )
        .map_err(|e| format!("Library game not found: {e}"))
    }

    pub fn delete_library_source(&self, source: &str) -> Result<usize, String> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM library_games WHERE source = ?1", params![source])
            .map_err(|e| format!("Failed to delete library source: {e}"))
    }
}

struct PgnMeta {
    event: String,
    year: Option<i32>,
    date: Option<String>,
    white: String,
    black: String,
    white_elo: Option<i32>,
    black_elo: Option<i32>,
    result: String,
    eco: Option<String>,
    opening: Option<String>,
    ply_count: usize,
    is_nonstandard_variant: bool,
    dedup_hash: String,
}

pub fn split_pgn_chunks(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut chunks = Vec::new();
    let mut current = String::new();
    let mut saw_movetext = false;
    for line in trimmed.lines() {
        let l = line.trim();
        if l.starts_with("[Event ") && saw_movetext && !current.trim().is_empty() {
            chunks.push(current.trim().to_string());
            current.clear();
            saw_movetext = false;
        }
        if !l.is_empty() && !l.starts_with('[') {
            saw_movetext = true;
        }
        current.push_str(line);
        current.push('\n');
    }
    if !current.trim().is_empty() {
        chunks.push(current.trim().to_string());
    }
    chunks
}

fn fnv1a_hex(s: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn extract_pgn_meta(chunk: &str) -> Option<PgnMeta> {
    let mut headers = HashMap::new();
    let mut movetext = String::new();
    for line in chunk.lines() {
        let l = line.trim();
        if l.starts_with('[') && l.ends_with(']') {
            let inner = &l[1..l.len() - 1];
            if let Some(space) = inner.find(' ') {
                let key = inner[..space].trim();
                let val = inner[space + 1..]
                    .trim()
                    .trim_matches('"')
                    .replace("\\\"", "\"");
                headers.insert(key.to_string(), val);
            }
        } else if !l.is_empty() {
            movetext.push_str(l);
            movetext.push(' ');
        }
    }

    if movetext.trim().is_empty() {
        return None;
    }

    // Fast ply counting & normalized move signature (skips comments and nested variations).
    let mut ply_count = 0usize;
    let mut sig = String::with_capacity(200);
    let bytes = movetext.as_bytes();
    let mut i = 0usize;
    let mut paren_depth = 0usize;
    let mut tok = String::new();

    let flush = |t: &mut String, ply: &mut usize, sig: &mut String| {
        if t.is_empty() {
            return;
        }
        let s = t.as_str();
        if !matches!(s, "1-0" | "0-1" | "1/2-1/2" | "*")
            && !s.starts_with('$')
            && !s.ends_with('.')
            && !s.chars().all(|c| c.is_ascii_digit() || c == '.')
        {
            let san = s
                .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.')
                .trim_end_matches(|c: char| c == '!' || c == '?');
            if !san.is_empty() {
                *ply += 1;
                if sig.len() < 180 {
                    if !sig.is_empty() {
                        sig.push(' ');
                    }
                    sig.push_str(san);
                }
            }
        }
        t.clear();
    };

    while i < bytes.len() {
        let ch = bytes[i] as char;
        if ch == '{' {
            flush(&mut tok, &mut ply_count, &mut sig);
            i += 1;
            while i < bytes.len() && bytes[i] != b'}' {
                i += 1;
            }
            i += 1;
            continue;
        }
        if ch == '(' {
            flush(&mut tok, &mut ply_count, &mut sig);
            paren_depth += 1;
            i += 1;
            continue;
        }
        if ch == ')' {
            paren_depth = paren_depth.saturating_sub(1);
            i += 1;
            continue;
        }
        if paren_depth > 0 {
            i += 1;
            continue;
        }
        if ch == ';' {
            flush(&mut tok, &mut ply_count, &mut sig);
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            i += 1;
            continue;
        }
        if ch.is_ascii_whitespace() {
            flush(&mut tok, &mut ply_count, &mut sig);
        } else {
            tok.push(ch);
        }
        i += 1;
    }
    flush(&mut tok, &mut ply_count, &mut sig);

    let event = headers
        .get("Event")
        .cloned()
        .filter(|s| !s.is_empty() && s != "?")
        .unwrap_or_else(|| "Imported Game".to_string());
    let white = headers
        .get("White")
        .cloned()
        .filter(|s| !s.is_empty() && s != "?")
        .unwrap_or_else(|| "White".to_string());
    let black = headers
        .get("Black")
        .cloned()
        .filter(|s| !s.is_empty() && s != "?")
        .unwrap_or_else(|| "Black".to_string());
    let result = headers
        .get("Result")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "*".to_string());
    let date = headers
        .get("Date")
        .cloned()
        .filter(|s| !s.is_empty() && s != "????.??.??");
    let year = date
        .as_deref()
        .and_then(|d| d.get(0..4))
        .and_then(|y| y.parse::<i32>().ok())
        .filter(|y| (1500..=2100).contains(y));
    let white_elo = headers
        .get("WhiteElo")
        .and_then(|s| s.parse::<i32>().ok())
        .filter(|e| *e > 0);
    let black_elo = headers
        .get("BlackElo")
        .and_then(|s| s.parse::<i32>().ok())
        .filter(|e| *e > 0);
    let eco = headers
        .get("ECO")
        .cloned()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty() && s != "?");
    let opening = headers
        .get("Opening")
        .cloned()
        .filter(|s| !s.is_empty() && s != "?");
    let is_nonstandard_variant = headers
        .get("Variant")
        .map(|v| {
            let low = v.trim().to_lowercase();
            !low.is_empty() && low != "standard"
        })
        .unwrap_or(false);

    let dedup_key = format!(
        "{}|{}|{}|{}|{}",
        white.to_lowercase(),
        black.to_lowercase(),
        date.as_deref().unwrap_or(""),
        result,
        sig
    );
    let dedup_hash = fnv1a_hex(&dedup_key);

    Some(PgnMeta {
        event,
        year,
        date,
        white,
        black,
        white_elo,
        black_elo,
        result,
        eco,
        opening,
        ply_count,
        is_nonstandard_variant,
        dedup_hash,
    })
}

fn default_db_path() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("amusnaw").join("coach.db")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_roundtrip_games_and_settings() {
        let store = GameStore::open_in_memory();
        let id = store
            .save_game("Test", "White", "Black", "*", Some("C50"), "1. e4 e5 *")
            .unwrap();
        let games = store.list_games().unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].id, id);

        store.set_setting("elo", "1400").unwrap();
        assert_eq!(store.get_settings().unwrap().get("elo").map(String::as_str), Some("1400"));

        let stats = store.record_puzzle("back-rank-mate-1", true).unwrap();
        assert_eq!(stats.attempted, 1);
        assert_eq!(stats.solved, 1);

        store.delete_game(id).unwrap();
        assert!(store.list_games().unwrap().is_empty());
    }

    #[test]
    fn builtin_2025_tournaments_pack_validates_and_queries() {
        let raw = include_str!("../../data/tournaments_2025.pgn");
        let chunks = split_pgn_chunks(raw);
        let studies = crate::chess_core::parse_pgn_studies(raw).unwrap();
        assert_eq!(
            studies.len(),
            chunks.len(),
            "Every bundled 2025 game must parse cleanly via shakmaty"
        );
        assert!(studies.len() >= 400);
        for s in &studies {
            assert!(s.moves.len() >= 16, "Game too short: {}", s.title);
        }

        let store = GameStore::open_in_memory();
        let inserted = store.seed_builtin_library(BUILTIN_2025_SOURCE, raw).unwrap();
        assert_eq!(inserted, studies.len());
        // Second seed is idempotent.
        assert_eq!(store.seed_builtin_library(BUILTIN_2025_SOURCE, raw).unwrap(), 0);

        let all = store
            .query_library(&LibraryQuery {
                page: 0,
                page_size: 25,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(all.total, studies.len());
        assert_eq!(all.items.len(), 25);
        assert_eq!(all.sources.len(), 1);
        assert_eq!(all.sources[0].source, BUILTIN_2025_SOURCE);

        let ck = store
            .query_library(&LibraryQuery {
                eco_group: Some("caro-kann".to_string()),
                page: 0,
                page_size: 50,
                ..Default::default()
            })
            .unwrap();
        assert!(ck.total >= 20, "Expected >=20 Caro-Kann games, got {}", ck.total);

        let qg = store
            .query_library(&LibraryQuery {
                eco_group: Some("queens-gambit".to_string()),
                page: 0,
                page_size: 100,
                ..Default::default()
            })
            .unwrap();
        assert!(qg.total >= 60, "Expected >=60 Queen's Gambit games, got {}", qg.total);

        let one = store.get_library_game(all.items[0].id).unwrap();
        assert!(one.pgn.contains("[Event "));

        // User bulk import preserves comments and deduplicates on re-import.
        let sample = "[Event \"My Study\"]\n[Date \"2025.06.01\"]\n[White \"Alice\"]\n[Black \"Bob\"]\n[Result \"1-0\"]\n[ECO \"B12\"]\n\n1. e4 {Strong center} c6 2. d4 d5 1-0\n";
        let first_imp = store.bulk_import_pgn("user-pgn", sample).unwrap();
        assert_eq!(first_imp.imported, 1);
        let second_imp = store.bulk_import_pgn("user-pgn", sample).unwrap();
        assert_eq!(second_imp.imported, 0);
        assert_eq!(second_imp.skipped, 1);

        let user_page = store
            .query_library(&LibraryQuery {
                source: Some("user-pgn".to_string()),
                page: 0,
                page_size: 10,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(user_page.total, 1);
        let fetched = store.get_library_game(user_page.items[0].id).unwrap();
        assert!(fetched.pgn.contains("{Strong center}"));

        assert_eq!(store.delete_library_source("user-pgn").unwrap(), 1);
    }
}
