use serde::{Deserialize, Serialize};

const PUZZLES_JSON: &str = include_str!("../../data/puzzles.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Puzzle {
    pub id: String,
    pub title: String,
    pub rating: u32,
    pub themes: Vec<String>,
    pub fen: String,
    pub solution: Vec<String>,
    pub prompt: String,
}

pub struct PuzzleBank {
    pub puzzles: Vec<Puzzle>,
}

impl Default for PuzzleBank {
    fn default() -> Self {
        Self::load()
    }
}

impl PuzzleBank {
    pub fn load() -> Self {
        let puzzles: Vec<Puzzle> = serde_json::from_str(PUZZLES_JSON).unwrap_or_default();
        Self { puzzles }
    }

    pub fn themes(&self) -> Vec<String> {
        let mut set = std::collections::BTreeSet::new();
        for p in &self.puzzles {
            for t in &p.themes {
                set.insert(t.clone());
            }
        }
        set.into_iter().collect()
    }

    pub fn pick(&self, theme: Option<&str>, index: usize) -> Option<Puzzle> {
        let filtered: Vec<&Puzzle> = match theme.map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
            Some(t) => self.puzzles.iter().filter(|p| p.themes.iter().any(|pt| pt == t)).collect(),
            None => self.puzzles.iter().collect(),
        };
        if filtered.is_empty() {
            return self.puzzles.first().cloned();
        }
        Some(filtered[index % filtered.len()].clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess_core::{apply_uci, parse_fen};

    #[test]
    fn all_puzzles_have_legal_solutions() {
        let bank = PuzzleBank::load();
        assert!(bank.puzzles.len() >= 10);
        for p in &bank.puzzles {
            let mut pos = parse_fen(&p.fen)
                .unwrap_or_else(|e| panic!("Invalid FEN in puzzle {}: {e}", p.id));
            assert!(!p.solution.is_empty(), "Puzzle {} has empty solution", p.id);
            for uci in &p.solution {
                let (_, next) = apply_uci(&pos, uci)
                    .unwrap_or_else(|e| panic!("Illegal solution move {uci} in puzzle {}: {e}", p.id));
                pos = next;
            }
        }
    }
}
