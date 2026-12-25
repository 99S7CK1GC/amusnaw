import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boardIndexFromA8,
  computeBoardTransition,
  computeHumanThinkDelayMs,
  squareCoords,
} from '../src/lib/boardMotion.ts';

test('skips animation on initial mount', () => {
  const t = computeBoardTransition(null, null, 0, 'w', null, 'tok');
  assert.equal(t.slides.size, 0);
});

test('computes white and black orientation offsets', () => {
  const white = computeBoardTransition(0, 'w', 1, 'w', { from: 'e2', to: 'e4', is_capture: false, is_castle: false }, 'm1');
  assert.deepEqual(
    { dx: white.slides.get('e4')?.dx, dy: white.slides.get('e4')?.dy },
    { dx: 0, dy: 200 },
  );
  const black = computeBoardTransition(0, 'b', 1, 'b', { from: 'e2', to: 'e4', is_capture: false, is_castle: false }, 'm1');
  assert.deepEqual(
    { dx: black.slides.get('e4')?.dx, dy: black.slides.get('e4')?.dy },
    { dx: 0, dy: -200 },
  );
});

test('animates both king and rook on castling', () => {
  const t = computeBoardTransition(6, 'w', 7, 'w', { from: 'e1', to: 'g1', is_capture: false, is_castle: true }, 'c1');
  assert.equal(t.slides.size, 2);
  assert.equal(t.slides.get('g1')?.dx, -200);
  assert.equal(t.slides.get('f1')?.dx, 200);
});

test('guards against jumps and flips', () => {
  assert.equal(computeBoardTransition(5, 'w', 2, 'w', { from: 'e2', to: 'e4', is_capture: false, is_castle: false }, 'j').slides.size, 0);
  assert.equal(computeBoardTransition(1, 'w', 2, 'b', { from: 'e2', to: 'e4', is_capture: false, is_castle: false }, 'f').slides.size, 0);
  assert.deepEqual(squareCoords('a8', 'w'), { col: 0, row: 0 });
  assert.deepEqual(squareCoords('a8', 'b'), { col: 7, row: 7 });
});

test('maps file/rank to board_squares_from_a8 indices', () => {
  assert.equal(boardIndexFromA8(0, 7), 0); // a8
  assert.equal(boardIndexFromA8(7, 7), 7); // h8
  assert.equal(boardIndexFromA8(4, 1), 52); // e2 (White pawn)
  assert.equal(boardIndexFromA8(4, 6), 12); // e7 (Black pawn)
  assert.equal(boardIndexFromA8(0, 0), 56); // a1
  assert.equal(boardIndexFromA8(7, 0), 63); // h1
});

test('computes human-like think delays faster for book/forced than middlegame', () => {
  const book = computeHumanThinkDelayMs({ ply: 4, inBook: true, isCapture: false, isCastle: false, legalMoveCount: 28, random: 0.5 });
  const forced = computeHumanThinkDelayMs({ ply: 24, inBook: false, isCapture: false, isCastle: false, legalMoveCount: 2, random: 0.5 });
  const opening = computeHumanThinkDelayMs({ ply: 8, inBook: false, isCapture: false, isCastle: false, legalMoveCount: 30, random: 0.5 });
  const middlegame = computeHumanThinkDelayMs({ ply: 26, inBook: false, isCapture: false, isCastle: false, legalMoveCount: 38, random: 0.5 });
  assert.ok(forced < opening);
  assert.ok(book < middlegame);
  assert.ok(opening < middlegame);
});
