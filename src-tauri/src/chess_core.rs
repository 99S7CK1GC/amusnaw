use serde::{Deserialize, Serialize};
use shakmaty::san::{San, SanPlus};
use shakmaty::uci::UciMove;
use shakmaty::{fen::Fen, CastlingMode, Chess, Color, Move, Outcome, Position, Role, Square};
use std::str::FromStr;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PieceDto {
    pub role: char,  // p, n, b, r, q, k
    pub color: char, // w, b
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegalMoveDto {
    pub uci: String,
    pub from: String,
    pub to: String,
    pub promotion: Option<char>,
    pub san: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoveRecordDto {
    pub uci: String,
    pub san: String,
    pub from: String,
    pub to: String,
    pub is_capture: bool,
    pub is_castle: bool,
    pub is_check: bool,
    pub is_promotion: bool,
    pub before_fen: String,
    pub after_fen: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PositionSnapshot {
    pub fen: String,
    pub initial_fen: String,
    pub turn: char,
    pub ply: usize,
    pub total_plies: usize,
    pub board: Vec<Option<PieceDto>>,
    pub last_move: Option<MoveRecordDto>,
    pub history: Vec<MoveRecordDto>,
    pub legal_moves: Vec<LegalMoveDto>,
    pub in_check: bool,
    pub check_square: Option<String>,
    pub status: String, // "active" | "checkmate" | "stalemate" | "draw"
    pub winner: Option<char>,
    pub material_white: i32,
    pub material_black: i32,
    pub captured_by_white: Vec<char>,
    pub captured_by_black: Vec<char>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PgnStudyMove {
    pub uci: String,
    pub san: String,
    pub comment: Option<String>,
    pub after_fen: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PgnStudy {
    pub title: String,
    pub white: String,
    pub black: String,
    pub event: String,
    pub result: String,
    pub eco: Option<String>,
    pub initial_fen: String,
    pub moves: Vec<PgnStudyMove>,
    pub pgn: String,
}

#[derive(Debug, Clone)]
pub struct GameSession {
    pub initial_fen: String,
    pub records: Vec<MoveRecordDto>,
    pub positions: Vec<Chess>,
    pub cursor: usize,
}

impl Default for GameSession {
    fn default() -> Self {
        Self::new_default()
    }
}

pub fn role_char(role: Role) -> char {
    match role {
        Role::Pawn => 'p',
        Role::Knight => 'n',
        Role::Bishop => 'b',
        Role::Rook => 'r',
        Role::Queen => 'q',
        Role::King => 'k',
    }
}

pub fn role_value(role: Role) -> i32 {
    match role {
        Role::Pawn => 1,
        Role::Knight => 3,
        Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 0,
    }
}

pub fn color_char(color: Color) -> char {
    match color {
        Color::White => 'w',
        Color::Black => 'b',
    }
}

pub fn pos_to_fen(pos: &Chess) -> String {
    Fen::from_position(pos.clone(), shakmaty::EnPassantMode::Legal).to_string()
}

pub fn parse_fen(fen: &str) -> Result<Chess, String> {
    let parsed: Fen = Fen::from_str(fen.trim()).map_err(|e| format!("Invalid FEN: {e}"))?;
    parsed
        .into_position(CastlingMode::Standard)
        .map_err(|e| format!("Illegal position: {e}"))
}

pub fn apply_uci(pos: &Chess, uci_str: &str) -> Result<(Move, Chess), String> {
    let uci = UciMove::from_ascii(uci_str.trim().as_bytes())
        .map_err(|_| format!("Invalid UCI move: {uci_str}"))?;
    let mv = uci
        .to_move(pos)
        .map_err(|_| format!("Illegal move: {uci_str}"))?;
    let next = pos
        .clone()
        .play(&mv)
        .map_err(|e| format!("Failed to play move {uci_str}: {e}"))?;
    Ok((mv, next))
}

fn uci_endpoints(uci: &str, mv: &Move) -> (String, String) {
    // Standard UCI encodes castling as king-destination (e1g1, e1c1, e8g8, e8c8),
    // whereas shakmaty's Move::to() returns the rook square (h1, a1, h8, a8).
    if mv.is_castle() && uci.len() >= 4 {
        return (uci[0..2].to_string(), uci[2..4].to_string());
    }
    (
        mv.from().map(|s| s.to_string()).unwrap_or_default(),
        mv.to().to_string(),
    )
}

pub fn build_move_record(before: &Chess, mv: &Move, after: &Chess) -> MoveRecordDto {
    let uci = UciMove::from_standard(mv).to_string();
    let san_plus = SanPlus::from_move_and_play_unchecked(&mut before.clone(), mv);
    let (from, to) = uci_endpoints(&uci, mv);
    MoveRecordDto {
        uci,
        san: san_plus.to_string(),
        from,
        to,
        is_capture: mv.is_capture(),
        is_castle: mv.is_castle(),
        is_check: after.is_check(),
        is_promotion: mv.promotion().is_some(),
        before_fen: pos_to_fen(before),
        after_fen: pos_to_fen(after),
    }
}

pub fn board_squares_from_a8(pos: &Chess) -> Vec<Option<PieceDto>> {
    let mut out = Vec::with_capacity(64);
    let board = pos.board();
    for rank in (0u8..8).rev() {
        for file in 0u8..8 {
            let sq = Square::from_coords(
                shakmaty::File::new(file as u32),
                shakmaty::Rank::new(rank as u32),
            );
            out.push(board.piece_at(sq).map(|p| PieceDto {
                role: role_char(p.role),
                color: color_char(p.color),
            }));
        }
    }
    out
}

pub fn compute_material_and_captures(pos: &Chess) -> (i32, i32, Vec<char>, Vec<char>) {
    let start_counts = [
        (Role::Queen, 1i32),
        (Role::Rook, 2),
        (Role::Bishop, 2),
        (Role::Knight, 2),
        (Role::Pawn, 8),
    ];
    let board = pos.board();
    let mut mw = 0;
    let mut mb = 0;
    let mut cw = Vec::new();
    let mut cb = Vec::new();

    for &(role, expected) in &start_counts {
        let wc = board.by_color(Color::White).intersect(board.by_role(role)).count() as i32;
        let bc = board.by_color(Color::Black).intersect(board.by_role(role)).count() as i32;
        mw += wc * role_value(role);
        mb += bc * role_value(role);
        for _ in 0..(expected - bc).max(0) {
            cw.push(role_char(role));
        }
        for _ in 0..(expected - wc).max(0) {
            cb.push(role_char(role));
        }
    }
    (mw, mb, cw, cb)
}

impl GameSession {
    pub fn new_default() -> Self {
        let pos = Chess::default();
        let initial_fen = pos_to_fen(&pos);
        Self {
            initial_fen,
            records: Vec::new(),
            positions: vec![pos],
            cursor: 0,
        }
    }

    pub fn from_fen(fen: Option<&str>) -> Result<Self, String> {
        let Some(raw) = fen.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(Self::new_default());
        };
        let pos = parse_fen(raw)?;
        Ok(Self {
            initial_fen: pos_to_fen(&pos),
            records: Vec::new(),
            positions: vec![pos],
            cursor: 0,
        })
    }

    pub fn from_moves(initial_fen: Option<&str>, uci_moves: &[String]) -> Result<Self, String> {
        let mut session = Self::from_fen(initial_fen)?;
        for uci in uci_moves {
            session.play_uci(uci)?;
        }
        Ok(session)
    }

    pub fn current_pos(&self) -> &Chess {
        &self.positions[self.cursor]
    }

    pub fn play_uci(&mut self, uci_str: &str) -> Result<MoveRecordDto, String> {
        let before = self.positions[self.cursor].clone();
        let (mv, after) = apply_uci(&before, uci_str)?;
        let record = build_move_record(&before, &mv, &after);

        // If playing from an earlier ply, truncate future branch cleanly.
        self.records.truncate(self.cursor);
        self.positions.truncate(self.cursor + 1);
        self.records.push(record.clone());
        self.positions.push(after);
        self.cursor += 1;
        Ok(record)
    }

    pub fn navigate(&mut self, ply: usize) {
        self.cursor = ply.min(self.records.len());
    }

    pub fn to_pgn(&self, white: &str, black: &str, event: &str) -> String {
        let outcome = match self.positions.last().and_then(|p| p.outcome()) {
            Some(Outcome::Decisive {
                winner: Color::White,
            }) => "1-0",
            Some(Outcome::Decisive {
                winner: Color::Black,
            }) => "0-1",
            Some(Outcome::Draw) => "1/2-1/2",
            None => "*",
        };
        let mut out = format!(
            "[Event \"{event}\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n[Result \"{outcome}\"]\n"
        );
        let default_fen = pos_to_fen(&Chess::default());
        if self.initial_fen != default_fen {
            out.push_str(&format!("[SetUp \"1\"]\n[FEN \"{}\"]\n", self.initial_fen));
        }
        out.push('\n');

        let mut parts = Vec::new();
        for (i, rec) in self.records.iter().enumerate() {
            if i % 2 == 0 {
                parts.push(format!("{}.", i / 2 + 1));
            }
            parts.push(rec.san.clone());
        }
        parts.push(outcome.to_string());
        out.push_str(&parts.join(" "));
        out
    }

    pub fn snapshot(&self) -> PositionSnapshot {
        let pos = self.current_pos();
        let in_check = pos.is_check();
        let check_square = if in_check {
            pos.board().king_of(pos.turn()).map(|s| s.to_string())
        } else {
            None
        };
        let (status, winner) = match pos.outcome() {
            Some(Outcome::Decisive { winner }) => ("checkmate".to_string(), Some(color_char(winner))),
            Some(Outcome::Draw) => {
                let s = if pos.is_stalemate() {
                    "stalemate"
                } else {
                    "draw"
                };
                (s.to_string(), None)
            }
            None => ("active".to_string(), None),
        };
        let legal_moves = pos
            .legal_moves()
            .into_iter()
            .map(|mv| {
                let uci = UciMove::from_standard(&mv).to_string();
                let (from, to) = uci_endpoints(&uci, &mv);
                let san = SanPlus::from_move_and_play_unchecked(&mut pos.clone(), &mv).to_string();
                LegalMoveDto {
                    uci,
                    from,
                    to,
                    promotion: mv.promotion().map(role_char),
                    san,
                }
            })
            .collect();
        let (material_white, material_black, captured_by_white, captured_by_black) =
            compute_material_and_captures(pos);
        let last_move = if self.cursor > 0 {
            Some(self.records[self.cursor - 1].clone())
        } else {
            None
        };
        PositionSnapshot {
            fen: pos_to_fen(pos),
            initial_fen: self.initial_fen.clone(),
            turn: color_char(pos.turn()),
            ply: self.cursor,
            total_plies: self.records.len(),
            board: board_squares_from_a8(pos),
            last_move,
            history: self.records.clone(),
            legal_moves,
            in_check,
            check_square,
            status,
            winner,
            material_white,
            material_black,
            captured_by_white,
            captured_by_black,
        }
    }
}

/// Parses one or more PGN games / annotated book chapters, preserving `{comments}` per move.
pub fn parse_pgn_studies(raw: &str) -> Result<Vec<PgnStudy>, String> {
    let mut studies = Vec::new();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("PGN input is empty".to_string());
    }

    // Split multiple games cleanly at `[Event ` boundaries after content.
    let mut chunks: Vec<String> = Vec::new();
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

    for chunk in chunks {
        if let Ok(study) = parse_single_pgn(&chunk) {
            studies.push(study);
        }
    }
    if studies.is_empty() {
        return Err("No valid PGN games found".to_string());
    }
    Ok(studies)
}

fn parse_single_pgn(chunk: &str) -> Result<PgnStudy, String> {
    let mut headers = std::collections::HashMap::new();
    let mut movetext = String::new();

    for line in chunk.lines() {
        let l = line.trim();
        if l.starts_with('[') && l.ends_with(']') {
            let inner = &l[1..l.len() - 1];
            if let Some(space) = inner.find(' ') {
                let key = inner[..space].trim().to_string();
                let val = inner[space + 1..]
                    .trim()
                    .trim_matches('"')
                    .replace("\\\"", "\"");
                headers.insert(key, val);
            }
        } else if !l.is_empty() {
            movetext.push_str(l);
            movetext.push('\n');
        }
    }

    let initial_fen = headers
        .get("FEN")
        .cloned()
        .unwrap_or_else(|| pos_to_fen(&Chess::default()));
    let mut pos = parse_fen(&initial_fen)?;
    let mut moves: Vec<PgnStudyMove> = Vec::new();

    let chars: Vec<char> = movetext.chars().collect();
    let mut i = 0;
    let mut paren_depth = 0usize;
    let mut token = String::new();

    let flush_token = |tok: &mut String, pos: &mut Chess, moves: &mut Vec<PgnStudyMove>| {
        let t = tok.trim().to_string();
        tok.clear();
        if t.is_empty() {
            return;
        }
        // Skip results, move numbers, NAGs.
        if matches!(t.as_str(), "1-0" | "0-1" | "1/2-1/2" | "*")
            || t.starts_with('$')
            || t.ends_with('.')
            || t.chars().all(|c| c.is_ascii_digit() || c == '.')
        {
            return;
        }
        // Strip leading move numbers like "1.e4" or "12...Nf6"
        let san_str = t
            .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.')
            .trim_end_matches(|c: char| c == '!' || c == '?');
        if san_str.is_empty() {
            return;
        }
        if let Ok(san) = San::from_ascii(san_str.as_bytes()) {
            if let Ok(mv) = san.to_move(pos) {
                let before = pos.clone();
                if let Ok(next) = before.clone().play(&mv) {
                    let rec = build_move_record(&before, &mv, &next);
                    *pos = next;
                    moves.push(PgnStudyMove {
                        uci: rec.uci,
                        san: rec.san,
                        comment: None,
                        after_fen: rec.after_fen,
                    });
                }
            }
        }
    };

    while i < chars.len() {
        let ch = chars[i];
        if ch == '(' {
            flush_token(&mut token, &mut pos, &mut moves);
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
            if ch == '{' {
                while i < chars.len() && chars[i] != '}' {
                    i += 1;
                }
            }
            i += 1;
            continue;
        }
        if ch == '{' {
            flush_token(&mut token, &mut pos, &mut moves);
            i += 1;
            let mut comment = String::new();
            while i < chars.len() && chars[i] != '}' {
                comment.push(chars[i]);
                i += 1;
            }
            let c = comment.split_whitespace().collect::<Vec<_>>().join(" ");
            if !c.is_empty() {
                if let Some(last) = moves.last_mut() {
                    last.comment = Some(match &last.comment {
                        Some(prev) => format!("{prev} {c}"),
                        None => c,
                    });
                }
            }
            i += 1;
            continue;
        }
        if ch == ';' {
            flush_token(&mut token, &mut pos, &mut moves);
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }
        if ch.is_whitespace() {
            flush_token(&mut token, &mut pos, &mut moves);
        } else {
            token.push(ch);
        }
        i += 1;
    }
    flush_token(&mut token, &mut pos, &mut moves);

    let white = headers
        .get("White")
        .cloned()
        .unwrap_or_else(|| "White".to_string());
    let black = headers
        .get("Black")
        .cloned()
        .unwrap_or_else(|| "Black".to_string());
    let event = headers
        .get("Event")
        .cloned()
        .unwrap_or_else(|| "Imported Study".to_string());
    let result = headers
        .get("Result")
        .cloned()
        .unwrap_or_else(|| "*".to_string());
    let eco = headers.get("ECO").cloned();
    let title = if event != "Imported Study" && event != "?" {
        format!("{event}: {white} vs {black}")
    } else {
        format!("{white} vs {black}")
    };

    Ok(PgnStudy {
        title,
        white,
        black,
        event,
        result,
        eco,
        initial_fen,
        moves,
        pgn: chunk.to_string(),
    })
}

pub fn pv_uci_to_san(fen: &str, pv_uci: &[String], max_len: usize) -> Vec<String> {
    let Ok(mut pos) = parse_fen(fen) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(pv_uci.len().min(max_len));
    for uci in pv_uci.iter().take(max_len) {
        let Ok((mv, _)) = apply_uci(&pos, uci) else {
            break;
        };
        let san = SanPlus::from_move_and_play_unchecked(&mut pos, &mv).to_string();
        out.push(san);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plays_scholars_mate_and_reports_checkmate() {
        let mut s = GameSession::new_default();
        for u in ["e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7"] {
            s.play_uci(u).unwrap();
        }
        let snap = s.snapshot();
        assert_eq!(snap.status, "checkmate");
        assert_eq!(snap.winner, Some('w'));
        assert!(snap.in_check);
        assert_eq!(snap.ply, 7);
    }

    #[test]
    fn parses_annotated_pgn_comments() {
        let pgn = r#"[Event "Italian Study"]
[White "White"]
[Black "Black"]
[Result "*"]

1. e4 {Control the center.} e5 2. Nf3 Nc6 3. Bc4 {Eyeing f7!} *"#;
        let studies = parse_pgn_studies(pgn).unwrap();
        assert_eq!(studies.len(), 1);
        assert_eq!(studies[0].moves.len(), 5);
        assert_eq!(
            studies[0].moves[0].comment.as_deref(),
            Some("Control the center.")
        );
        assert_eq!(studies[0].moves[4].comment.as_deref(), Some("Eyeing f7!"));
    }

    #[test]
    fn navigation_and_branching_work() {
        let mut s = GameSession::new_default();
        s.play_uci("e2e4").unwrap();
        s.play_uci("e7e5").unwrap();
        s.navigate(1);
        assert_eq!(s.snapshot().ply, 1);
        assert_eq!(s.snapshot().total_plies, 2);
        s.play_uci("c7c5").unwrap();
        assert_eq!(s.snapshot().ply, 2);
        assert_eq!(s.snapshot().last_move.unwrap().san, "c5");
    }

    #[test]
    fn parses_semicolon_single_line_comments_without_skipping_game() {
        let pgn = "[Event \"Semicolon Test\"]\n[White \"W\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 ; center pawn\ne5 2. Nf3 Nc6 *";
        let studies = parse_pgn_studies(pgn).unwrap();
        assert_eq!(studies.len(), 1);
        let sans: Vec<&str> = studies[0].moves.iter().map(|m| m.san.as_str()).collect();
        assert_eq!(sans, vec!["e4", "e5", "Nf3", "Nc6"]);
    }

    #[test]
    fn castling_uses_king_destination_square_not_rook() {
        let mut s = GameSession::from_fen(Some("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1")).unwrap();
        let snap_before = s.snapshot();
        let oo = snap_before.legal_moves.iter().find(|m| m.san == "O-O").unwrap();
        assert_eq!(oo.uci, "e1g1");
        assert_eq!(oo.from, "e1");
        assert_eq!(oo.to, "g1");

        let ooo = snap_before.legal_moves.iter().find(|m| m.san == "O-O-O").unwrap();
        assert_eq!(ooo.uci, "e1c1");
        assert_eq!(ooo.from, "e1");
        assert_eq!(ooo.to, "c1");

        let rec = s.play_uci("e1g1").unwrap();
        assert!(rec.is_castle);
        assert_eq!(rec.from, "e1");
        assert_eq!(rec.to, "g1");
    }
}
