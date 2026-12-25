import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASSIFICATION_META,
  computeGameSummary,
  computeMoveAccuracy,
  formatEval,
  formatEvalChange,
} from '../src/lib/analysis.ts';
import type { MoveExplanation } from '../src/lib/ipc.ts';

const mkExp = (
  classification: MoveExplanation['classification'],
  wpLoss: number,
  headline = `${classification} move`,
): MoveExplanation => ({
  classification,
  symbol: CLASSIFICATION_META[classification].notation,
  win_prob_before: 60,
  win_prob_after: 60 - wpLoss,
  win_prob_loss: wpLoss,
  cp_loss: null,
  tags: [],
  headline,
  detail: '',
});

test('computeMoveAccuracy maps loss monotonically and clamps to [0, 100]', () => {
  assert.ok(computeMoveAccuracy(0) >= 99.5 && computeMoveAccuracy(0) <= 100);
  assert.ok(computeMoveAccuracy(5) > computeMoveAccuracy(15));
  assert.ok(computeMoveAccuracy(15) > computeMoveAccuracy(30));
  assert.equal(computeMoveAccuracy(200), 0);
});

test('computeGameSummary computes real accuracy and excludes book/pending moves', () => {
  const history = [{ san: 'e4' }, { san: 'e5' }, { san: 'Nf3' }, { san: 'f6' }];
  const analysisByPly: Record<number, MoveExplanation> = {
    1: mkExp('book', 0),
    2: mkExp('book', 0),
    3: mkExp('best', 0.5),
    4: mkExp('blunder', 30, 'f6 is a blunder'),
  };
  const evalByPly = {
    0: { cp: 20, mate: null, bestUci: 'e2e4', bestSan: 'e4' },
    1: { cp: 20, mate: null, bestUci: 'e7e5', bestSan: 'e5' },
    2: { cp: 20, mate: null, bestUci: 'g1f3', bestSan: 'Nf3' },
    3: { cp: 35, mate: null, bestUci: 'b8c6', bestSan: 'Nc6' },
    4: { cp: 380, mate: null, bestUci: 'd2d4', bestSan: 'd4' },
  };

  const summary = computeGameSummary(history, analysisByPly, evalByPly, {
    eco: 'C20',
    name: "King's Pawn",
    pgn: '1. e4 e5',
    plies: 2,
  });

  assert.equal(summary.bookPlies, 2);
  assert.equal(summary.whiteAnalyzed, 1);
  assert.equal(summary.blackAnalyzed, 1);
  assert.ok(summary.whiteAccuracy !== null && summary.whiteAccuracy > 95);
  assert.ok(summary.blackAccuracy !== null && summary.blackAccuracy < 30);
  assert.equal(summary.counts.b.blunder, 1);
  assert.equal(summary.criticalMoments.length, 1);
  assert.equal(summary.criticalMoments[0].ply, 4);
  assert.equal(summary.criticalMoments[0].bestSan, 'Nc6');
});

test('computeGameSummary returns null accuracy when nothing is analyzed yet', () => {
  const summary = computeGameSummary([{ san: 'e4' }], {}, {}, null);
  assert.equal(summary.whiteAccuracy, null);
  assert.equal(summary.blackAccuracy, null);
  assert.equal(summary.totalAnalyzed, 0);
});

test('formatEval and formatEvalChange handle centipawns and mates', () => {
  assert.equal(formatEval(0, null), '0.0');
  assert.equal(formatEval(145, null), '+1.5');
  assert.equal(formatEval(-230, null), '-2.3');
  assert.equal(formatEval(null, 3), '+M3');
  assert.equal(formatEval(null, -2), '-M2');
  assert.equal(formatEvalChange({ cp: 100, mate: null }, { cp: -50, mate: null }, 'w'), '-1.5');
  assert.equal(formatEvalChange({ cp: 100, mate: null }, { cp: -50, mate: null }, 'b'), '+1.5');
});
