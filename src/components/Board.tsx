import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  boardIndexFromA8,
  computeBoardTransition,
  squareCenterPct,
  squareCoords,
  type MoveHint,
  type Orientation,
} from '../lib/boardMotion';
import type { LegalMoveDto, MoveExplanation, PieceDto } from '../lib/ipc';
import { playSound } from '../lib/sound';
import { ClassificationIcon } from './ClassificationIcon';
import { PieceGlyph } from './Pieces';

export interface BoardArrow {
  from: string;
  to: string;
  color?: string;
  secondary?: boolean;
}

export interface MoveBadge {
  square: string;
  ply: number;
  classification: MoveExplanation['classification'];
  symbol: string;
  headline?: string;
}

interface BoardProps {
  board: (PieceDto | null)[];
  orientation: Orientation;
  ply: number;
  lastMove: MoveHint | null;
  checkSquare: string | null;
  legalMoves: LegalMoveDto[];
  turn: 'w' | 'b';
  interactive?: boolean;
  canMoveColor?: 'w' | 'b' | 'both' | 'none';
  arrows?: BoardArrow[];
  highlights?: string[];
  moveBadge?: MoveBadge | null;
  showAnnotations?: boolean;
  onMove?: (uci: string) => void;
  soundEnabled?: boolean;
  isCheck?: boolean;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PROMOS: ('q' | 'r' | 'b' | 'n')[] = ['q', 'r', 'b', 'n'];

function sqName(file: number, rank: number): string {
  return `${FILES[file]}${rank + 1}`;
}

export function Board({
  board,
  orientation,
  ply,
  lastMove,
  checkSquare,
  legalMoves,
  turn,
  interactive = true,
  canMoveColor = 'both',
  arrows = [],
  highlights = [],
  moveBadge = null,
  showAnnotations = true,
  onMove,
  soundEnabled = true,
  isCheck = false,
}: BoardProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null);
  const [userMarks, setUserMarks] = useState<string[]>([]);
  const [userArrows, setUserArrows] = useState<BoardArrow[]>([]);
  const rightDragFrom = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingPromo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingPromo(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingPromo]);

  const [drag, setDrag] = useState<{
    pointerId: number;
    from: string;
    piece: PieceDto;
    startX: number;
    startY: number;
    x: number;
    y: number;
    size: number;
    moved: boolean;
  } | null>(null);
  const dragRef = useRef<typeof drag>(null);
  const droppedMoveRef = useRef<{ from: string; to: string } | null>(null);

  const boardRef = useRef<HTMLDivElement>(null);
  const prevState = useRef<{ ply: number | null; orientation: Orientation | null }>({
    ply: null,
    orientation: null,
  });
  const tokenRef = useRef(0);

  // Compute GPU slide transition synchronously from previous render ref.
  const transition = useMemo(() => {
    tokenRef.current += 1;
    const raw = computeBoardTransition(
      prevState.current.ply,
      prevState.current.orientation,
      ply,
      orientation,
      lastMove,
      `t${tokenRef.current}`,
    );
    const dropped = droppedMoveRef.current;
    if (dropped && lastMove && lastMove.from === dropped.from && lastMove.to === dropped.to) {
      droppedMoveRef.current = null;
      const slides = new Map(raw.slides);
      slides.delete(lastMove.to);
      return { ...raw, slides };
    }
    return raw;
  }, [ply, orientation, lastMove]);

  useEffect(() => {
    const movedForward =
      prevState.current.ply !== null &&
      ply === prevState.current.ply + 1 &&
      prevState.current.orientation === orientation &&
      lastMove !== null;

    prevState.current = { ply, orientation };
    setSelected(null);
    setPendingPromo(null);
    setUserMarks([]);
    setUserArrows([]);

    if (movedForward && soundEnabled && lastMove) {
      window.setTimeout(() => {
        if (isCheck) playSound('check');
        else if (lastMove.is_castle) playSound('castle');
        else if (lastMove.is_capture) playSound('capture');
        else playSound('move');
      }, 0);
    }
  }, [ply, orientation, lastMove, soundEnabled, isCheck]);

  const legalFromSelected = useMemo(() => {
    if (!selected) return new Map<string, LegalMoveDto[]>();
    const map = new Map<string, LegalMoveDto[]>();
    for (const m of legalMoves) {
      if (m.from === selected) {
        const list = map.get(m.to) ?? [];
        list.push(m);
        map.set(m.to, list);
      }
    }
    return map;
  }, [selected, legalMoves]);

  const isColorAllowed = (color: 'w' | 'b') =>
    interactive && (canMoveColor === 'both' || canMoveColor === color) && color === turn;

  const commitMove = (from: string, to: string, viaDrag = false) => {
    const matches = legalMoves.filter((m) => m.from === from && m.to === to);
    if (matches.length === 0) return false;
    if (matches.some((m) => m.promotion !== null)) {
      setPendingPromo({ from, to, color: turn });
      return true;
    }
    if (viaDrag) {
      droppedMoveRef.current = { from, to };
    }
    onMove?.(matches[0].uci);
    setSelected(null);
    return true;
  };

  const commitMoveRef = useRef(commitMove);
  commitMoveRef.current = commitMove;

  const squareAtPoint = (clientX: number, clientY: number): string | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }
    const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
    const file = orientation === 'w' ? col : 7 - col;
    const rank = orientation === 'w' ? 7 - row : row;
    return sqName(file, rank);
  };

  const squareAtPointRef = useRef(squareAtPoint);
  squareAtPointRef.current = squareAtPoint;

  const isDragging = drag !== null;

  useEffect(() => {
    if (!isDragging) return;

    const onWinMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      const moved = d.moved || dx * dx + dy * dy > 16;
      const next = { ...d, x: e.clientX, y: e.clientY, moved };
      dragRef.current = next;
      if (moved) {
        setDrag(next);
      }
    };

    const onWinUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      setDrag(null);
      if (d.moved) {
        const to = squareAtPointRef.current(e.clientX, e.clientY);
        if (to && to !== d.from) {
          commitMoveRef.current(d.from, to, true);
        }
      }
    };

    const onWinCancel = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      setDrag(null);
    };

    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinCancel);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinCancel);
    };
  }, [isDragging]);

  const handlePointerDown = (e: ReactPointerEvent, sq: string, piece: PieceDto | null) => {
    if (e.button === 2) {
      rightDragFrom.current = sq;
      return;
    }
    if (e.button !== 0) return;

    // Prevent WebKitGTK/Android text selection from aborting pointer events.
    e.preventDefault();

    if (userMarks.length > 0 || userArrows.length > 0) {
      setUserMarks([]);
      setUserArrows([]);
    }

    if (selected && legalFromSelected.has(sq)) {
      commitMove(selected, sq, false);
      return;
    }

    if (piece && isColorAllowed(piece.color)) {
      setSelected(sq);
      const rect = boardRef.current?.getBoundingClientRect();
      const size = rect ? rect.width / 8 : 64;
      const nextDrag = {
        pointerId: e.pointerId,
        from: sq,
        piece,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        size,
        moved: false,
      };
      dragRef.current = nextDrag;
      setDrag(nextDrag);
    } else {
      setSelected(null);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent) => {
    if (e.button === 2 && rightDragFrom.current) {
      const from = rightDragFrom.current;
      rightDragFrom.current = null;
      const to = squareAtPoint(e.clientX, e.clientY);
      if (!to) return;
      if (to === from) {
        setUserMarks((prev) => (prev.includes(to) ? prev.filter((s) => s !== to) : [...prev, to]));
      } else {
        setUserArrows((prev) => {
          const idx = prev.findIndex((a) => a.from === from && a.to === to);
          if (idx >= 0) return prev.filter((_, i) => i !== idx);
          return [...prev, { from, to, color: '#f59e0b' }];
        });
      }
    }
  };

  const allArrows = useMemo(
    () => (showAnnotations ? [...arrows, ...userArrows] : userArrows),
    [showAnnotations, arrows, userArrows],
  );
  const activeBadge =
    showAnnotations && moveBadge && moveBadge.ply === ply && moveBadge.classification !== 'pending'
      ? moveBadge
      : null;
  const guideHighlightSet = useMemo(() => new Set(highlights), [highlights]);
  const userMarkSet = useMemo(() => new Set(userMarks), [userMarks]);

  // Layer 1: static 8x8 grid of squares (no piece DOM nodes -> zero layout jitter)
  const squares = [];
  // Layer 2: GPU-positioned pieces decoupled from grid cells
  const pieceNodes = [];

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const file = orientation === 'w' ? col : 7 - col;
      const rank = orientation === 'w' ? 7 - row : row;
      const sq = sqName(file, rank);
      const boardIdx = boardIndexFromA8(file, rank);
      const piece = board[boardIdx] ?? null;
      const isDark = (file + rank) % 2 === 0;
      const isLast = lastMove ? lastMove.from === sq || lastMove.to === sq : false;
      const isSel = selected === sq;
      const isChk = checkSquare === sq;
      const isMarked = userMarkSet.has(sq);
      const isGuideHl = guideHighlightSet.has(sq);
      const isTarget = legalFromSelected.has(sq);
      const isDraggable = piece !== null && isColorAllowed(piece.color);
      const badgeTone =
        activeBadge && activeBadge.square === sq
          ? activeBadge.classification === 'blunder' ||
            activeBadge.classification === 'mistake' ||
            activeBadge.classification === 'missed_win' ||
            activeBadge.classification === 'inaccuracy' ||
            activeBadge.classification === 'brilliant' ||
            activeBadge.classification === 'great'
            ? `is-cls-${activeBadge.classification}`
            : ''
          : '';

      const classes = [
        'square',
        isDark ? 'is-dark' : 'is-light',
        isLast ? 'is-last' : '',
        badgeTone,
        isSel ? 'is-selected' : '',
        isChk ? 'is-check' : '',
        isGuideHl ? 'is-guide-hl' : '',
        isMarked ? 'is-marked' : '',
        isDraggable ? 'is-draggable' : '',
      ]
        .filter(Boolean)
        .join(' ');

      squares.push(
        <div
          key={sq}
          className={classes}
          data-square={sq}
          onPointerDown={(e) => handlePointerDown(e, sq, piece)}
        >
          {col === 0 && <span className="coord coord--rank">{rank + 1}</span>}
          {row === 7 && <span className="coord coord--file">{FILES[file]}</span>}
          {transition.captureSquare === sq && <span key={`cap-${tokenRef.current}`} className="capture-impact" />}
          {isTarget && (piece ? <span className="legal-ring" /> : <span className="legal-dot" />)}
        </div>,
      );

      if (piece) {
        const slide = transition.slides.get(sq);
        const isDraggingThis = drag?.moved && drag.from === sq;
        const toX = `${col * 100}%`;
        const toY = `${row * 100}%`;
        const fromX = slide ? `${col * 100 + slide.dx}%` : toX;
        const fromY = slide ? `${row * 100 + slide.dy}%` : toY;

        const pieceStyle: CSSProperties = {
          transform: `translate3d(${toX}, ${toY}, 0)`,
          opacity: isDraggingThis ? 0 : 1,
          ...(slide
            ? ({
                '--from-x': fromX,
                '--from-y': fromY,
                '--to-x': toX,
                '--to-y': toY,
              } as CSSProperties)
            : {}),
        };

        pieceNodes.push(
          <div
            key={slide ? slide.key : `${sq}-${piece.color}-${piece.role}`}
            className={`piece-node ${slide ? 'piece-glide' : ''}`}
            style={pieceStyle}
          >
            <PieceGlyph role={piece.role} color={piece.color} />
          </div>,
        );
      }
    }
  }

  // Layer 3: move badge anchored inside the target square (never clipped on edges)
  const badgeCoords = activeBadge ? squareCoords(activeBadge.square, orientation) : null;

  return (
    <div
      className={`board-wrap ${drag?.moved ? 'is-dragging' : ''}`}
      ref={boardRef}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onMouseDown={(e) => {
        if (e.button === 0) e.preventDefault();
      }}
      onPointerUp={handlePointerUp}
    >
      <div className="board">{squares}</div>

      <div className="pieces-layer" aria-hidden="true">
        {pieceNodes}
      </div>

      {allArrows.length > 0 && (
        <svg className="arrow-overlay" viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <marker id="arrow-head-amber" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="3.8" markerHeight="3.8" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(245,158,11,0.94)" />
            </marker>
            <marker id="arrow-head-green" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="3.8" markerHeight="3.8" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(22,163,74,0.94)" />
            </marker>
            <marker id="arrow-head-blue" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="3.8" markerHeight="3.8" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(37,99,235,0.94)" />
            </marker>
            <marker id="arrow-head-red" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="3.8" markerHeight="3.8" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(220,38,38,0.94)" />
            </marker>
            <marker id="arrow-head-teal" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(13,148,136,0.72)" />
            </marker>
          </defs>
          {allArrows.map((a, i) => {
            const p1 = squareCenterPct(a.from, orientation);
            const p2 = squareCenterPct(a.to, orientation);
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy) || 1;
            const x1 = p1.x + (dx / len) * 2.0;
            const y1 = p1.y + (dy / len) * 2.0;
            const x2 = p2.x - (dx / len) * 2.2;
            const y2 = p2.y - (dy / len) * 2.2;
            const stroke = a.color ?? (a.secondary ? 'rgba(13,148,136,0.68)' : 'rgba(22,163,74,0.9)');
            const markerId =
              stroke.includes('239,68,68') || stroke.includes('220,38,38') || stroke === '#ef4444'
                ? 'url(#arrow-head-red)'
                : stroke.includes('251,191,36') || stroke.includes('245,158,11') || stroke === '#fbbf24' || stroke === '#f97316'
                  ? 'url(#arrow-head-amber)'
                  : stroke.includes('133,189,237') || stroke.includes('37,99,235')
                    ? 'url(#arrow-head-blue)'
                    : stroke.includes('13,148,136')
                      ? 'url(#arrow-head-teal)'
                      : 'url(#arrow-head-green)';
            return (
              <line
                key={`${a.from}-${a.to}-${i}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={stroke}
                strokeWidth={a.secondary ? '1.35' : '2.15'}
                strokeDasharray={a.secondary ? '2.4 2.0' : undefined}
                strokeOpacity={a.secondary ? 0.72 : 0.86}
                strokeLinecap="round"
                markerEnd={markerId}
              />
            );
          })}
        </svg>
      )}

      {badgeCoords && activeBadge && (
        <div
          className="badge-anchor"
          style={{
            transform: `translate3d(${badgeCoords.col * 100}%, ${badgeCoords.row * 100}%, 0)`,
          }}
        >
          <span
            key={`badge-${ply}-${activeBadge.classification}`}
            className={`move-badge move-badge--icon is-${activeBadge.classification}`}
          >
            <ClassificationIcon
              classification={activeBadge.classification}
              size={22}
              labelOverride={activeBadge.headline ?? activeBadge.classification}
            />
          </span>
        </div>
      )}

      {drag?.moved &&
        createPortal(
          <div
            className="piece-ghost"
            style={{
              width: drag.size * 1.02,
              height: drag.size * 1.02,
              transform: `translate3d(${drag.x}px, ${drag.y}px, 0) translate(-50%, -50%) scale(1.06)`,
            }}
          >
            <PieceGlyph role={drag.piece.role} color={drag.piece.color} />
          </div>,
          document.body,
        )}

      {pendingPromo && (
        <div
          className="promo-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingPromo(null);
          }}
        >
          <div className="promo-box" role="dialog" aria-modal="true" aria-label="Choose promotion piece">
            {PROMOS.map((r) => (
              <button
                key={r}
                className="promo-choice"
                aria-label={`Promote to ${r}`}
                onClick={() => {
                  onMove?.(`${pendingPromo.from}${pendingPromo.to}${r}`);
                  setPendingPromo(null);
                  setSelected(null);
                }}
              >
                <PieceGlyph role={r} color={pendingPromo.color} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
