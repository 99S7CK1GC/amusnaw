use serde::{Deserialize, Serialize};
use shakmaty::{Bitboard, Color, Position, Role, Square};

use crate::chess_core::{parse_fen, role_value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoveExplanation {
    pub classification: String, // "brilliant" | "great" | "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder" | "missed_win" | "book" | "pending"
    pub symbol: String,         // "!!" | "!" | "✓" | "★" | "?!" | "?" | "??" | "×" | "B" | "#" | "·"
    pub win_prob_before: f64,
    pub win_prob_after: f64,
    pub win_prob_loss: f64,
    pub cp_loss: Option<i32>,
    pub tags: Vec<String>,
    pub headline: String,
    pub detail: String,
}

/// Lichess empirical centipawn-to-win-probability curve (returns 0.0..=100.0).
pub fn cp_to_win_prob(cp: i32) -> f64 {
    let clamped = (cp as f64).clamp(-2000.0, 2000.0);
    50.0 + 50.0 * (2.0 / (1.0 + (-0.00368208 * clamped).exp()) - 1.0)
}

pub fn mate_to_win_prob(mate_in: i32) -> f64 {
    if mate_in > 0 {
        99.9
    } else if mate_in < 0 {
        0.1
    } else {
        50.0
    }
}

pub fn classify_win_prob_loss(loss: f64) -> (&'static str, &'static str) {
    if loss <= 2.0 {
        ("best", "✓")
    } else if loss <= 5.0 {
        ("excellent", "★")
    } else if loss <= 9.0 {
        ("good", "!")
    } else if loss <= 15.0 {
        ("inaccuracy", "?!")
    } else if loss <= 25.0 {
        ("mistake", "?")
    } else {
        ("blunder", "??")
    }
}

fn role_label(role: Role) -> &'static str {
    match role {
        Role::Pawn => "pawn",
        Role::Knight => "knight",
        Role::Bishop => "bishop",
        Role::Rook => "rook",
        Role::Queen => "queen",
        Role::King => "king",
    }
}

/// Detects deterministic tactical motifs created by moving to `to_sq` in `after_fen`.
pub fn detect_tactical_tags(after_fen: &str, mover_color: char, to_sq: &str, is_capture: bool, is_castle: bool) -> (Vec<String>, Vec<String>) {
    let mut tags = Vec::new();
    let mut notes = Vec::new();

    if is_castle {
        tags.push("castle".to_string());
        notes.push("Tucks the king into safety and activates the rook.".to_string());
    }
    if is_capture {
        tags.push("capture".to_string());
    }

    let Ok(pos) = parse_fen(after_fen) else {
        return (tags, notes);
    };
    let mover = if mover_color == 'w' { Color::White } else { Color::Black };
    let opp = !mover;
    let board = pos.board();

    if pos.is_checkmate() {
        tags.push("checkmate".to_string());
        notes.push("Delivers checkmate — game over!".to_string());
        return (tags, notes);
    }
    if pos.is_check() {
        tags.push("check".to_string());
        notes.push("Puts the enemy king in check, forcing a response.".to_string());
    }

    // Check if the moved piece forks 2+ valuable or undefended enemy pieces.
    if let Ok(sq) = to_sq.parse::<Square>() {
        if let Some(moved_piece) = board.piece_at(sq) {
            let attacks = board.attacks_from(sq).intersect(board.by_color(opp));
            let moved_val = role_value(moved_piece.role);
            let mut targets: Vec<(Square, Role)> = Vec::new();
            for target_sq in attacks {
                if let Some(target_piece) = board.piece_at(target_sq) {
                    let target_val = role_value(target_piece.role);
                    let defended = !board.attacks_to(target_sq, opp, board.occupied()).is_empty();
                    if target_piece.role == Role::King || target_val > moved_val || (!defended && target_val >= 3) {
                        targets.push((target_sq, target_piece.role));
                    }
                }
            }
            if targets.len() >= 2 {
                tags.push("fork".to_string());
                let names: Vec<String> = targets
                    .iter()
                    .take(3)
                    .map(|(s, r)| format!("{} on {s}", role_label(*r)))
                    .collect();
                notes.push(format!("Creates a fork attacking {}.", names.join(" and ")));
            }
        }
    }

    // Detect own hanging pieces (excluding pawns & king) left undefended under attack.
    let mut hanging_own: Vec<String> = Vec::new();
    let own_pieces: Bitboard = board.by_color(mover);
    for sq in own_pieces {
        if let Some(p) = board.piece_at(sq) {
            if matches!(p.role, Role::Pawn | Role::King) {
                continue;
            }
            let attackers = board.attacks_to(sq, opp, board.occupied());
            let defenders = board.attacks_to(sq, mover, board.occupied());
            if !attackers.is_empty() && defenders.is_empty() {
                hanging_own.push(format!("{} on {sq}", role_label(p.role)));
            }
        }
    }
    if !hanging_own.is_empty() {
        tags.push("hanging".to_string());
        notes.push(format!("Watch out: your {} is undefended and attacked.", hanging_own.join(", ")));
    }

    (tags, notes)
}

pub fn explain_move(
    after_fen: &str,
    mover_color: char,
    played_san: &str,
    to_sq: &str,
    is_capture: bool,
    is_castle: bool,
    best_san: Option<&str>,
    cp_before_white: Option<i32>,
    cp_after_white: Option<i32>,
    mate_before_white: Option<i32>,
    mate_after_white: Option<i32>,
    in_book: bool,
) -> MoveExplanation {
    let white_moved = mover_color == 'w';
    let win_prob = |cp_w: Option<i32>, mate_w: Option<i32>| -> Option<f64> {
        let base = if let Some(m) = mate_w {
            mate_to_win_prob(m)
        } else if let Some(cp) = cp_w {
            cp_to_win_prob(cp)
        } else {
            return None;
        };
        Some(if white_moved { base } else { 100.0 - base })
    };

    let (mut tags, notes) = detect_tactical_tags(after_fen, mover_color, to_sq, is_capture, is_castle);

    if in_book {
        tags.insert(0, "book".to_string());
        let wp_before = win_prob(cp_before_white, mate_before_white).unwrap_or(50.0);
        let wp_after = win_prob(cp_after_white, mate_after_white).unwrap_or(wp_before);
        return MoveExplanation {
            classification: "book".to_string(),
            symbol: "B".to_string(),
            win_prob_before: wp_before,
            win_prob_after: wp_after,
            win_prob_loss: 0.0,
            cp_loss: Some(0),
            tags,
            headline: format!("{played_san} is a book move"),
            detail: notes.first().cloned().unwrap_or_else(|| "Follows established opening theory.".to_string()),
        };
    }

    if tags.iter().any(|t| t == "checkmate") {
        let wp_before = win_prob(cp_before_white, mate_before_white).unwrap_or(99.9);
        return MoveExplanation {
            classification: "best".to_string(),
            symbol: "#".to_string(),
            win_prob_before: wp_before,
            win_prob_after: 100.0,
            win_prob_loss: 0.0,
            cp_loss: Some(0),
            tags,
            headline: format!("{played_san} delivers checkmate"),
            detail: notes.join(" "),
        };
    }

    let (Some(wp_before), Some(wp_after)) = (
        win_prob(cp_before_white, mate_before_white),
        win_prob(cp_after_white, mate_after_white),
    ) else {
        let detail = if !notes.is_empty() {
            notes.join(" ")
        } else if cp_after_white.is_none() && mate_after_white.is_none() {
            "Waiting for Stockfish evaluation before grading this move.".to_string()
        } else {
            "Move played — no prior evaluation available for grading.".to_string()
        };
        return MoveExplanation {
            classification: "pending".to_string(),
            symbol: "·".to_string(),
            win_prob_before: win_prob(cp_before_white, mate_before_white).unwrap_or(50.0),
            win_prob_after: win_prob(cp_after_white, mate_after_white).unwrap_or(50.0),
            win_prob_loss: 0.0,
            cp_loss: None,
            tags,
            headline: format!("{played_san} played"),
            detail,
        };
    };

    let wp_loss = (wp_before - wp_after).max(0.0);

    let cp_loss = match (cp_before_white, cp_after_white) {
        (Some(b), Some(a)) => {
            let delta = if white_moved { b - a } else { a - b };
            Some(delta.max(0))
        }
        _ => None,
    };

    let mate_before_mover = mate_before_white.map(|m| if white_moved { m } else { -m });
    let mate_after_mover = mate_after_white.map(|m| if white_moved { m } else { -m });
    let missed_mate = mate_before_mover.is_some_and(|m| m > 0)
        && !mate_after_mover.is_some_and(|m| m > 0);
    let blundered_mate = mate_after_mover.is_some_and(|m| m < 0)
        && !mate_before_mover.is_some_and(|m| m < 0);

    let is_turnaround = (wp_before < 42.0 && wp_after >= 60.0)
        || (wp_before < 52.0 && wp_after >= 70.0);
    let missed_winning_pos = wp_before >= 70.0 && wp_after <= 52.0 && wp_loss >= 18.0;
    let found_new_mate = mate_after_mover.is_some_and(|m| m > 0)
        && !mate_before_mover.is_some_and(|m| m > 0);

    let (cls, sym) = if blundered_mate {
        ("blunder", "??")
    } else if missed_mate {
        if mate_after_mover.is_some_and(|m| m < 0) {
            ("blunder", "??")
        } else {
            ("missed_win", "×")
        }
    } else if found_new_mate {
        ("brilliant", "!!")
    } else if wp_loss <= 2.0 && is_turnaround {
        ("great", "!")
    } else if missed_winning_pos && wp_loss <= 28.0 {
        ("missed_win", "×")
    } else {
        classify_win_prob_loss(wp_loss)
    };

    let headline = if blundered_mate {
        format!("{played_san} allows a forced mate")
    } else if missed_mate {
        format!("{played_san} missed a forced mate")
    } else {
        match cls {
            "brilliant" => format!("{played_san} is brilliant"),
            "great" => format!("{played_san} is a great move"),
            "best" => format!("{played_san} is the best move"),
            "excellent" => format!("{played_san} is excellent"),
            "good" => format!("{played_san} is good"),
            "inaccuracy" => format!("{played_san} is an inaccuracy"),
            "mistake" => format!("{played_san} is a mistake"),
            "missed_win" => format!("{played_san} missed a win"),
            _ => format!("{played_san} is a blunder"),
        }
    };

    let mut detail_parts = notes;
    if blundered_mate {
        if let Some(best) = best_san.filter(|s| *s != played_san) {
            detail_parts.insert(0, format!("Allows mate! Engine preferred {best}."));
        } else {
            detail_parts.insert(0, "Allows a forced checkmate for your opponent.".to_string());
        }
    } else if missed_mate {
        if let Some(best) = best_san.filter(|s| *s != played_san) {
            detail_parts.insert(0, format!("There was a forced mate with {best}."));
        } else {
            detail_parts.insert(0, "Gave up a forced checkmate sequence.".to_string());
        }
    } else if cls == "missed_win" {
        if let Some(best) = best_san.filter(|s| *s != played_san) {
            detail_parts.insert(0, format!("Had a winning advantage — {best} kept the win (dropped {:.1}% win chance).", wp_loss));
        } else {
            detail_parts.insert(0, format!("Let a winning advantage slip (dropped {:.1}% win chance).", wp_loss));
        }
    } else if matches!(cls, "inaccuracy" | "mistake" | "blunder") {
        if let Some(best) = best_san.filter(|s| *s != played_san) {
            detail_parts.insert(0, format!("Engine preferred {best} (dropped {:.1}% win chance).", wp_loss));
        } else {
            detail_parts.insert(0, format!("This dropped {:.1}% win chance.", wp_loss));
        }
    } else if detail_parts.is_empty() {
        detail_parts.push("Maintains or improves your position cleanly.".to_string());
    }

    MoveExplanation {
        classification: cls.to_string(),
        symbol: sym.to_string(),
        win_prob_before: wp_before,
        win_prob_after: wp_after,
        win_prob_loss: wp_loss,
        cp_loss,
        tags,
        headline,
        detail: detail_parts.join(" "),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_win_prob_loss_accurately() {
        assert_eq!(classify_win_prob_loss(0.5), ("best", "✓"));
        assert_eq!(classify_win_prob_loss(4.0), ("excellent", "★"));
        assert_eq!(classify_win_prob_loss(7.5), ("good", "!"));
        assert_eq!(classify_win_prob_loss(12.0), ("inaccuracy", "?!"));
        assert_eq!(classify_win_prob_loss(20.0), ("mistake", "?"));
        assert_eq!(classify_win_prob_loss(32.0), ("blunder", "??"));
    }

    #[test]
    fn detects_royal_knight_fork() {
        // After 1. Nc5-e6+ checking f8 king and attacking d4 queen
        let (tags, notes) = detect_tactical_tags("5k2/8/4N3/8/3q4/8/8/4K3 b - - 1 1", 'w', "e6", false, false);
        assert!(tags.contains(&"fork".to_string()));
        assert!(tags.contains(&"check".to_string()));
        assert!(!notes.is_empty());
    }

    #[test]
    fn returns_pending_instead_of_fake_score_when_eval_missing() {
        let exp = explain_move(
            "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
            'w',
            "e4",
            "e4",
            false,
            false,
            Some("d4"),
            Some(400),
            None,
            None,
            None,
            false,
        );
        assert_eq!(exp.classification, "pending");
        assert_eq!(exp.cp_loss, None);
    }

    #[test]
    fn flags_missed_and_blundered_forced_mates() {
        let fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        let missed = explain_move(fen, 'w', "a3", "a3", false, false, Some("Qh5"), None, Some(150), Some(3), None, false);
        assert_eq!(missed.classification, "missed_win");
        assert_eq!(missed.symbol, "×");
        assert!(missed.headline.contains("missed a forced mate"));

        let missed_eval_win = explain_move(fen, 'w', "h3", "h3", false, false, Some("Qxf7"), Some(320), Some(0), None, None, false);
        assert_eq!(missed_eval_win.classification, "missed_win");
        assert!(missed_eval_win.detail.contains("Qxf7"));

        let blundered = explain_move(fen, 'b', "g5", "g5", false, false, Some("e5"), Some(0), None, None, Some(2), false);
        assert_eq!(blundered.classification, "blunder");
        assert!(blundered.headline.contains("forced mate"));

        let brilliant = explain_move(fen, 'w', "Qh5", "h5", false, false, Some("Qh5"), Some(120), None, None, Some(3), false);
        assert_eq!(brilliant.classification, "brilliant");
        assert_eq!(brilliant.symbol, "!!");
    }
}
