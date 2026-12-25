use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

const OPENINGS_TSV: &str = include_str!("../../data/openings.tsv");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpeningInfo {
    pub eco: String,
    pub name: String,
    pub pgn: String,
    pub plies: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookContinuation {
    pub san: String,
    pub eco: String,
    pub name: String,
    pub count: usize,
}

pub struct OpeningBook {
    by_moves: HashMap<String, OpeningInfo>,
    next_moves: HashMap<String, BTreeMap<String, BookContinuation>>,
}

fn strip_pgn_move_numbers(pgn: &str) -> Vec<String> {
    pgn.split_whitespace()
        .filter(|tok| !tok.ends_with('.') && !tok.chars().all(|c| c.is_ascii_digit() || c == '.'))
        .map(|s| s.to_string())
        .collect()
}

impl Default for OpeningBook {
    fn default() -> Self {
        Self::load()
    }
}

impl OpeningBook {
    pub fn load() -> Self {
        let mut by_moves: HashMap<String, OpeningInfo> = HashMap::new();
        let mut next_moves: HashMap<String, BTreeMap<String, BookContinuation>> = HashMap::new();

        for line in OPENINGS_TSV.lines().skip(1) {
            let mut cols = line.split('\t');
            let (Some(eco), Some(name), Some(pgn)) = (cols.next(), cols.next(), cols.next()) else {
                continue;
            };
            let tokens = strip_pgn_move_numbers(pgn);
            if tokens.is_empty() {
                continue;
            }
            let key = tokens.join(" ");
            let info = OpeningInfo {
                eco: eco.to_string(),
                name: name.to_string(),
                pgn: pgn.to_string(),
                plies: tokens.len(),
            };
            by_moves.insert(key, info);

            // Record every prefix -> next move transition for interactive opening explorer.
            for idx in 0..tokens.len() {
                let prefix = tokens[..idx].join(" ");
                let next_san = tokens[idx].clone();
                let entry = next_moves
                    .entry(prefix)
                    .or_default()
                    .entry(next_san.clone())
                    .or_insert_with(|| BookContinuation {
                        san: next_san,
                        eco: eco.to_string(),
                        name: name.to_string(),
                        count: 0,
                    });
                entry.count += 1;
            }
        }

        Self {
            by_moves,
            next_moves,
        }
    }

    /// Finds the deepest matching opening for the given SAN move list.
    pub fn lookup(&self, san_moves: &[String]) -> Option<OpeningInfo> {
        for len in (1..=san_moves.len()).rev() {
            let key = san_moves[..len].join(" ");
            if let Some(found) = self.by_moves.get(&key) {
                return Some(found.clone());
            }
        }
        None
    }

    pub fn continuations(&self, san_moves: &[String]) -> Vec<BookContinuation> {
        let key = san_moves.join(" ");
        let Some(map) = self.next_moves.get(&key) else {
            return Vec::new();
        };
        let mut list: Vec<BookContinuation> = map.values().cloned().collect();
        list.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.san.cmp(&b.san)));
        list.truncate(8);
        list
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_italian_game_and_continuations() {
        let book = OpeningBook::load();
        let moves: Vec<String> = ["e4", "e5", "Nf3", "Nc6", "Bc4"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let found = book.lookup(&moves).expect("Italian Game should be found");
        assert_eq!(found.eco, "C50");
        assert_eq!(found.plies, moves.len());
        assert!(found.name.contains("Italian"));
        let next = book.continuations(&moves);
        assert!(!next.is_empty());

        let out_of_book: Vec<String> = ["e4", "e5", "Nf3", "Nc6", "Bc4", "a6", "h4", "b5", "Bd5", "f6", "a4", "Rb8"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let deep = book.lookup(&out_of_book).expect("falls back to deepest named opening");
        assert!(deep.plies < out_of_book.len());
        assert!(book.continuations(&out_of_book).is_empty());
    }
}
