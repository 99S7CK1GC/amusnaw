import { useCallback, useEffect, useRef, useState } from 'react';
import { Lightbulb, RefreshCw, SkipForward, Trophy } from 'lucide-react';
import { api, type PositionSnapshot, type Puzzle, type PuzzleStats } from '../lib/ipc';
import { playSound } from '../lib/sound';
import { Board, type BoardArrow } from './Board';

interface PuzzleViewProps {
  themes: string[];
  stats: PuzzleStats;
  onStatsChange: (s: PuzzleStats) => void;
  soundEnabled: boolean;
}

type PuzzleStatus = 'idle' | 'wrong' | 'solved';
type MobilePane = 'board' | 'puzzle';

const THEME_LABELS: Record<string, string> = {
  caroKann: 'Caro-Kann',
  queensGambit: "Queen's Gambit",
  climbing1400: '1100→1400',
  openingTrap: 'Opening Trap',
  opening: 'Opening',
  defense: 'Defense',
  backRankMate: 'Back Rank',
  smotheredMate: 'Smothered Mate',
  mateIn1: 'Mate in 1',
  deflection: 'Deflection',
  fork: 'Fork',
  pin: 'Pin',
  skewer: 'Skewer',
  endgame: 'Endgame',
  tactics: 'Tactics',
};

function themeLabel(theme: string): string {
  return THEME_LABELS[theme] ?? theme;
}

export function PuzzleView({ themes, stats, onStatsChange, soundEnabled }: PuzzleViewProps) {
  const [theme, setTheme] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [pos, setPos] = useState<PositionSnapshot | null>(null);
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<PuzzleStatus>('idle');
  const [hintArrow, setHintArrow] = useState<BoardArrow[]>([]);
  const [recorded, setRecorded] = useState(false);
  const [waitingReply, setWaitingReply] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobilePane>('board');
  const replyTimerRef = useRef<number | null>(null);
  const loadGenRef = useRef(0);

  const clearReplyTimer = useCallback(() => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      loadGenRef.current += 1;
      clearReplyTimer();
    };
  }, [clearReplyTimer]);

  const loadPuzzle = useCallback(async (selectedTheme: string | null, idx: number) => {
    const gen = ++loadGenRef.current;
    clearReplyTimer();
    setWaitingReply(false);
    const p = await api.puzzlePick(selectedTheme, idx);
    const snap = await api.newGame(p.fen);
    if (gen !== loadGenRef.current) return;
    setPuzzle(p);
    setPos(snap);
    setStep(0);
    setStatus('idle');
    setHintArrow([]);
    setRecorded(false);
  }, [clearReplyTimer]);

  useEffect(() => {
    loadPuzzle(theme, index).catch(() => {});
  }, [theme, index, loadPuzzle]);

  const handleMove = async (uci: string) => {
    if (!puzzle || !pos || status === 'solved' || waitingReply) return;
    const expected = puzzle.solution[step];
    if (!expected) return;

    if (uci === expected || uci.startsWith(expected)) {
      const gen = loadGenRef.current;
      const next = await api.playMove(expected);
      if (gen !== loadGenRef.current) return;
      setPos(next);
      setHintArrow([]);
      const nextStep = step + 1;

      if (nextStep >= puzzle.solution.length) {
        setStatus('solved');
        if (soundEnabled) playSound('success');
        if (!recorded) {
          setRecorded(true);
          const s = await api.puzzleRecord(puzzle.id, true);
          onStatsChange(s);
        }
      } else {
        // Auto-play opponent's forced reply
        setStatus('idle');
        setWaitingReply(true);
        const reply = puzzle.solution[nextStep];
        clearReplyTimer();
        replyTimerRef.current = window.setTimeout(async () => {
          replyTimerRef.current = null;
          if (gen !== loadGenRef.current) return;
          try {
            const afterReply = await api.playMove(reply);
            if (gen !== loadGenRef.current) return;
            setPos(afterReply);
            setStep(nextStep + 1);
          } catch {
            // ignore if puzzle was switched
          } finally {
            if (gen === loadGenRef.current) setWaitingReply(false);
          }
        }, 260);
      }
    } else {
      setStatus('wrong');
      if (soundEnabled) playSound('error');
      if (!recorded) {
        setRecorded(true);
        const s = await api.puzzleRecord(puzzle.id, false);
        onStatsChange(s);
      }
    }
  };

  const handleHint = () => {
    if (!puzzle) return;
    const expected = puzzle.solution[step];
    if (!expected || expected.length < 4) return;
    setHintArrow([{ from: expected.slice(0, 2), to: expected.slice(2, 4), color: 'rgba(251,191,36,0.92)' }]);
  };

  const orientation = pos?.initial_fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const solvePct = stats.attempted > 0 ? Math.round((stats.solved / stats.attempted) * 100) : 0;

  return (
    <div className="workspace workspace--puzzles">
      <div className="mobile-subtabs" role="tablist" aria-label="Puzzle view">
        {(['board', 'puzzle'] as MobilePane[]).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={mobileTab === tab}
            className={`mobile-subtab ${mobileTab === tab ? 'is-active' : ''}`}
            onClick={() => setMobileTab(tab)}
          >
            {tab === 'board' ? 'Board' : 'Puzzle'}
          </button>
        ))}
      </div>

      <main className={`stage ${mobileTab !== 'board' ? 'is-mobile-hidden' : ''}`}>
        <div className="match-column">
          {puzzle && (
            <div className="player-strip">
              <div className="player-strip__left">
                <span className={`player-strip__side-swatch is-${orientation}`} aria-hidden="true" />
                <span className="player-strip__name">{puzzle.title}</span>
              </div>
              <div className="player-strip__right">
                <span className="badge mono">{puzzle.rating}</span>
              </div>
            </div>
          )}
          {pos && (
            <Board
              board={pos.board}
              orientation={orientation}
              ply={pos.ply}
              lastMove={pos.last_move}
              checkSquare={pos.check_square}
              legalMoves={pos.legal_moves}
              turn={pos.turn}
              interactive={status !== 'solved' && !waitingReply}
              canMoveColor={orientation}
              arrows={hintArrow}
              soundEnabled={soundEnabled}
              isCheck={pos.in_check}
              onMove={handleMove}
            />
          )}
          <div className="board-actions">
            <div className="board-actions__group">
              <button
                type="button"
                className="btn btn--sm"
                onClick={handleHint}
                disabled={!puzzle || status === 'solved'}
              >
                <Lightbulb size={13} /> Hint
              </button>
              <button type="button" className="btn btn--sm" onClick={() => loadPuzzle(theme, index)}>
                <RefreshCw size={13} /> Retry
              </button>
            </div>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => setIndex((i) => i + 1)}>
              <SkipForward size={13} /> Next
            </button>
          </div>
          {status !== 'idle' && (
            <div className={`status-banner ${status === 'solved' ? 'is-success' : 'is-error'}`}>
              {status === 'solved' ? 'Solved! Great vision.' : 'Not the best move — try again or use a hint.'}
            </div>
          )}
        </div>
      </main>

      <aside className={`panel ${mobileTab !== 'puzzle' ? 'is-mobile-hidden' : ''}`}>
        <div className="card">
          <div className="row-between">
            <span className="card__title">
              <Trophy size={13} />
              Puzzle Progress
            </span>
            <span className="badge badge--accent mono">
              {stats.solved}/{stats.attempted}
            </span>
          </div>
          <div className="progress-track" aria-label={`Accuracy ${solvePct}%`}>
            <div className="progress-fill" style={{ width: `${solvePct}%` }} />
          </div>
          <div className="row-between">
            <span className="muted">Accuracy</span>
            <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>{solvePct}%</span>
          </div>
          <div className="chip-row">
            <button
              type="button"
              className={`chip ${theme === null ? 'is-active' : ''}`}
              onClick={() => { setTheme(null); setIndex(0); }}
            >
              All
            </button>
            {themes.map((t) => (
              <button
                key={t}
                type="button"
                className={`chip ${theme === t ? 'is-active' : ''}`}
                onClick={() => { setTheme(t); setIndex(0); }}
              >
                {themeLabel(t)}
              </button>
            ))}
          </div>
        </div>

        {puzzle && (
          <div className="card">
            <div className="row-between">
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, letterSpacing: '-0.02em' }}>{puzzle.title}</h2>
              <span className="badge mono">{puzzle.rating}</span>
            </div>
            <p style={{ margin: 0 }}>{puzzle.prompt}</p>
            <div className="chip-row">
              {puzzle.themes.map((t) => (
                <span key={t} className="badge">
                  {themeLabel(t)}
                </span>
              ))}
            </div>
            {status === 'solved' && <div className="status-banner is-success">Solved! Great vision.</div>}
            {status === 'wrong' && (
              <div className="status-banner is-error">Not the best move — try again or use a hint.</div>
            )}
            {status === 'idle' && (
              <div className="status-banner is-accent">
                {orientation === 'w' ? 'White' : 'Black'} to move
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
