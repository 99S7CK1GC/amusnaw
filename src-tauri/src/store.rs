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
}
