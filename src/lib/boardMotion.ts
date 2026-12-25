export type Orientation = 'w' | 'b';

export interface PieceSlide {
  dx: number; // % of square width
  dy: number; // % of square height
  key: string;
}

export interface BoardTransition {
  slides: ReadonlyMap<string, PieceSlide>;
  captureSquare: string | null;
  isCastle: boolean;
  isCapture: boolean;
}

export const EMPTY_TRANSITION: BoardTransition = {
  slides: new Map(),
  captureSquare: null,
  isCastle: false,
  isCapture: false,
};

export function boardIndexFromA8(file: number, rank: number): number {
  return (7 - rank) * 8 + file;
}

export function squareCoords(square: string, orientation: Orientation): { col: number; row: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10) - 1;
  return orientation === 'w'
    ? { col: file, row: 7 - rank }
    : { col: 7 - file, row: rank };
}

export function squareCenterPct(square: string, orientation: Orientation): { x: number; y: number } {
  const { col, row } = squareCoords(square, orientation);
  return { x: (col + 0.5) * 12.5, y: (row + 0.5) * 12.5 };
}

function slideOffset(from: string, to: string, orientation: Orientation, key: string): PieceSlide {
  const start = squareCoords(from, orientation);
  const end = squareCoords(to, orientation);
  return {
    dx: (start.col - end.col) * 100,
    dy: (start.row - end.row) * 100,
    key,
  };
}

function castleRook(from: string, to: string): { from: string; to: string } | null {
  if (from === 'e1' && to === 'g1') return { from: 'h1', to: 'f1' };
  if (from === 'e1' && to === 'c1') return { from: 'a1', to: 'd1' };
  if (from === 'e8' && to === 'g8') return { from: 'h8', to: 'f8' };
  if (from === 'e8' && to === 'c8') return { from: 'a8', to: 'd8' };
  return null;
}

export interface MoveHint {
  from: string;
  to: string;
  is_capture: boolean;
  is_castle: boolean;
}

export function computeBoardTransition(
  prevPly: number | null,
  prevOrientation: Orientation | null,
  nextPly: number,
  nextOrientation: Orientation,
  lastMove: MoveHint | null,
  token: string,
): BoardTransition {
  if (prevPly === null || prevOrientation !== nextOrientation || nextPly !== prevPly + 1 || !lastMove) {
    return EMPTY_TRANSITION;
  }
  const slides = new Map<string, PieceSlide>();
  slides.set(lastMove.to, slideOffset(lastMove.from, lastMove.to, nextOrientation, `${token}-${lastMove.to}`));

  if (lastMove.is_castle) {
    const rook = castleRook(lastMove.from, lastMove.to);
    if (rook) {
      slides.set(rook.to, slideOffset(rook.from, rook.to, nextOrientation, `${token}-${rook.to}`));
    }
  }

  return {
    slides,
    captureSquare: lastMove.is_capture ? lastMove.to : null,
    isCastle: lastMove.is_castle,
    isCapture: lastMove.is_capture,
  };
}

export interface HumanPaceInput {
  ply: number;
  inBook: boolean;
  isCapture: boolean;
  isCastle: boolean;
  legalMoveCount: number;
  random?: number; // 0..1 for deterministic tests
}

/** Computes a natural, human-like think delay (ms) so Stockfish doesn't snap back instantaneously. */
export function computeHumanThinkDelayMs(input: HumanPaceInput): number {
  const r = Math.min(1, Math.max(0, input.random ?? Math.random()));
  if (input.inBook) {
    return Math.round(650 + r * 450); // 0.65s – 1.1s
  }
  if (input.legalMoveCount <= 3) {
    return Math.round(500 + r * 450); // 0.5s – 0.95s forced/easy reply
  }
  if (input.ply <= 10) {
    return Math.round(950 + r * 700); // 0.95s – 1.65s opening
  }
  if (input.isCapture || input.isCastle) {
    return Math.round(1050 + r * 950); // 1.05s – 2.0s recapture / castling response
  }
  const complexityBoost = Math.min(700, Math.max(0, (input.legalMoveCount - 20) * 30));
  return Math.round(1450 + complexityBoost + r * 1200); // 1.45s – 3.35s middlegame/endgame
}
