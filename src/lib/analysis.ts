import type { MoveExplanation, MoveRecordDto, OpeningInfo } from './ipc.ts';

export type MoveClassification = MoveExplanation['classification'];

export interface ClassificationMeta {
  key: MoveClassification;
  label: string;
  notation: string;
  description: string;
  colorVar: string;
  rank: number;
}

export const CLASSIFICATION_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'missed_win',
  'blunder',
];

export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta> = {
  brilliant: {
    key: 'brilliant',
    label: 'Brilliant',
    notation: '!!',
    description: 'Finds a winning tactical sequence or forced mate.',
    colorVar: 'var(--brilliant)',
    rank: 1,
  },
  great: {
    key: 'great',
    label: 'Great',
    notation: '!',
    description: 'A decisive move that swings the game sharply in your favor.',
    colorVar: 'var(--great)',
    rank: 2,
  },
  best: {
    key: 'best',
    label: 'Best',
    notation: '✓',
    description: 'Matches or comes within 2% win chance of Stockfish’s top choice.',
    colorVar: 'var(--best)',
    rank: 3,
  },
  excellent: {
    key: 'excellent',
    label: 'Excellent',
    notation: '★',
    description: 'Nearly optimal — loses no more than 5% win chance.',
    colorVar: 'var(--excellent)',
    rank: 4,
  },
  good: {
    key: 'good',
    label: 'Good',
    notation: '!',
    description: 'Solid move that keeps the position playable (<= 9% loss).',
    colorVar: 'var(--good)',
    rank: 5,
  },
  book: {
    key: 'book',
    label: 'Book',
    notation: 'B',
    description: 'Established opening theory from the local opening book.',
    colorVar: 'var(--book)',
    rank: 6,
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: 'Inaccuracy',
    notation: '?!',
    description: 'Gives up a noticeable edge (9–15% win chance lost).',
    colorVar: 'var(--inacc)',
    rank: 7,
  },
  mistake: {
    key: 'mistake',
    label: 'Mistake',
    notation: '?',
    description: 'Worsens your position significantly (15–25% win chance lost).',
    colorVar: 'var(--mistake)',
    rank: 8,
  },
  missed_win: {
    key: 'missed_win',
    label: 'Missed win',
    notation: '×',
    description: 'Missed a forced checkmate or let a winning advantage slip.',
    colorVar: 'var(--missed-win)',
    rank: 9,
  },
  blunder: {
    key: 'blunder',
    label: 'Blunder',
    notation: '??',
    description: 'Major error dropping over 25% win chance or allowing mate.',
    colorVar: 'var(--blunder)',
    rank: 10,
  },
  pending: {
    key: 'pending',
    label: 'Unanalyzed',
    notation: '·',
    description: 'Waiting for Stockfish evaluation.',
    colorVar: 'var(--text-faint)',
    rank: 99,
  },
};

export interface StoredEval {
  cp: number | null;
  mate: number | null;
  depth?: number;
  bestUci: string | null;
  bestSan: string | null;
  altUci?: string | null;
  altSan?: string | null;
  pvSan?: string[];
  altPvSan?: string[];
  pvUci?: string[];
  altPvUci?: string[];
}

export interface CriticalMoment {
  ply: number;
  moveNum: number;
  color: 'w' | 'b';
  san: string;
  classification: MoveClassification;
  wpLoss: number;
  headline: string;
  evalBefore: string;
  evalAfter: string;
  bestSan: string | null;
}

export interface SideCounts {
  brilliant: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  book: number;
  inaccuracy: number;
  mistake: number;
  missed_win: number;
  blunder: number;
  pending: number;
}

export interface GameSummary {
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteAnalyzed: number;
  blackAnalyzed: number;
  totalAnalyzed: number;
  counts: { w: SideCounts; b: SideCounts };
  criticalMoments: CriticalMoment[];
  opening: OpeningInfo | null;
  bookPlies: number;
}

export function emptyCounts(): SideCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    missed_win: 0,
    blunder: 0,
    pending: 0,
  };
}

/**
 * Standard Lichess accuracy formula from verified win-probability loss (0..100).
 * Returns null when input is invalid/unavailable.
 */
export function computeMoveAccuracy(wpLoss: number): number {
  const safeLoss = Math.max(0, Number.isFinite(wpLoss) ? wpLoss : 0);
  const raw = 103.1668 * Math.exp(-0.04354 * safeLoss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function formatEval(cp: number | null | undefined, mate: number | null | undefined): string {
  if (mate !== null && mate !== undefined) {
    if (mate === 0) return 'M0';
    return `${mate > 0 ? '+' : '-'}M${Math.abs(mate)}`;
  }
  if (cp === null || cp === undefined) return '—';
  const rounded = Math.round(cp / 10) / 10;
  if (Math.abs(rounded) < 0.05) return '0.0';
  return `${rounded > 0 ? '+' : ''}${Math.abs(rounded) >= 10 ? rounded.toFixed(0) : rounded.toFixed(1)}`;
}

/**
 * Formats evaluation swing from the mover's perspective (negative = worse for mover).
 */
export function formatEvalChange(
  before: { cp: number | null; mate: number | null } | undefined,
  after: { cp: number | null; mate: number | null } | undefined,
  moverColor: 'w' | 'b',
): string | null {
  if (!before || !after) return null;
  if (before.mate !== null || after.mate !== null) {
    if (before.mate === after.mate) return '0.0';
    return `${formatEval(before.cp, before.mate)} → ${formatEval(after.cp, after.mate)}`;
  }
  if (before.cp === null || after.cp === null) return null;
  const deltaWhite = (after.cp - before.cp) / 100;
  const deltaMover = moverColor === 'w' ? deltaWhite : -deltaWhite;
  if (Math.abs(deltaMover) < 0.05) return '0.0';
  return `${deltaMover > 0 ? '+' : ''}${deltaMover.toFixed(1)}`;
}

export function evalToGraphY(cp: number | null | undefined, mate: number | null | undefined): number {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 4 : mate < 0 ? 40 : 22;
  }
  if (cp === null || cp === undefined) return 22;
  const clamped = Math.max(-600, Math.min(600, cp));
  return 22 - (clamped / 600) * 18;
}

export function computeGameSummary(
  history: Pick<MoveRecordDto, 'san'>[],
  analysisByPly: Record<number, MoveExplanation>,
  evalByPly: Record<number, StoredEval>,
  opening: OpeningInfo | null,
): GameSummary {
  const counts = { w: emptyCounts(), b: emptyCounts() };
  const accW: number[] = [];
  const accB: number[] = [];
  const criticalMoments: CriticalMoment[] = [];
  let bookPlies = 0;

  for (let i = 0; i < history.length; i++) {
    const ply = i + 1;
    const color: 'w' | 'b' = i % 2 === 0 ? 'w' : 'b';
    const exp = analysisByPly[ply];
    if (!exp || exp.classification === 'pending') {
      counts[color].pending += 1;
      continue;
    }

    counts[color][exp.classification] += 1;
    if (exp.classification === 'book') {
      bookPlies += 1;
      continue;
    }

    const acc = computeMoveAccuracy(exp.win_prob_loss);
    if (color === 'w') accW.push(acc);
    else accB.push(acc);

    const isCritical =
      exp.classification === 'brilliant' ||
      exp.classification === 'great' ||
      exp.classification === 'missed_win' ||
      exp.classification === 'blunder' ||
      exp.classification === 'mistake' ||
      exp.win_prob_loss >= 15;

    if (isCritical) {
      const before = evalByPly[ply - 1];
      const after = evalByPly[ply];
      criticalMoments.push({
        ply,
        moveNum: Math.floor(i / 2) + 1,
        color,
        san: history[i].san,
        classification: exp.classification,
        wpLoss: exp.win_prob_loss,
        headline: exp.headline,
        evalBefore: formatEval(before?.cp, before?.mate),
        evalAfter: formatEval(after?.cp, after?.mate),
        bestSan: before?.bestSan ?? null,
      });
    }
  }

  const avg = (arr: number[]) =>
    arr.length > 0 ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null;

  return {
    whiteAccuracy: avg(accW),
    blackAccuracy: avg(accB),
    whiteAnalyzed: accW.length,
    blackAnalyzed: accB.length,
    totalAnalyzed: accW.length + accB.length,
    counts,
    criticalMoments,
    opening,
    bookPlies,
  };
}

export function isSevereClassification(cls: MoveClassification | undefined): boolean {
  return cls === 'blunder' || cls === 'mistake' || cls === 'missed_win' || cls === 'inaccuracy';
}

export function isBrilliantOrGreat(cls: MoveClassification | undefined): boolean {
  return cls === 'brilliant' || cls === 'great';
}
