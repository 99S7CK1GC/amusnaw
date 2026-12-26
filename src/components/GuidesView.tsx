import { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, BookOpen, ChevronLeft, ChevronRight, Lightbulb, Play, RefreshCw } from 'lucide-react';
import { boardIndexFromA8 } from '../lib/boardMotion';
import { api, type GuideDoc, type GuideSummary, type PositionSnapshot } from '../lib/ipc';
import { playSound } from '../lib/sound';
import { Board, type BoardArrow } from './Board';

interface GuidesViewProps {
  guides: GuideSummary[];
  onPlayFen: (fen: string) => void;
  soundEnabled?: boolean;
}

type CategoryFilter = 'all' | 'opening' | 'middlegame' | 'endgame';
type MobilePane = 'chapters' | 'board' | 'lesson';
type QuizStatus = 'idle' | 'wrong' | 'solved' | 'revealed';

/** Parses piece placement from FEN into 64-element row-major (a8..h1) array matching backend PositionSnapshot.board. */
function fenToBoard(fen: string) {
  const out: ({ role: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'; color: 'w' | 'b' } | null)[] = new Array(64).fill(null);
  const placement = fen.split(' ')[0] ?? '';
  const ranks = placement.split('/');
  for (let r = 0; r < Math.min(8, ranks.length); r++) {
    const rankIdx = 7 - r;
    let file = 0;
    for (const ch of ranks[r]) {
      if (ch >= '1' && ch <= '8') {
        file += parseInt(ch, 10);
      } else {
        const lower = ch.toLowerCase() as 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        if (file < 8) out[boardIndexFromA8(file, rankIdx)] = { role: lower, color };
        file += 1;
      }
    }
  }
  return out;
}

export function GuidesView({ guides, onPlayFen, soundEnabled = false }: GuidesViewProps) {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(guides[0]?.id ?? '');
  const [doc, setDoc] = useState<GuideDoc | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobilePane>('board');
  const [flipped, setFlipped] = useState(false);
  const [quizSnap, setQuizSnap] = useState<PositionSnapshot | null>(null);
  const [quizStatus, setQuizStatus] = useState<QuizStatus>('idle');
  const [showHint, setShowHint] = useState(false);

  const filtered = useMemo(
    () => (filter === 'all' ? guides : guides.filter((g) => g.category === filter)),
    [guides, filter],
  );

  useEffect(() => {
    if (!filtered.some((g) => g.id === selectedId) && filtered[0]) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setError(null);
    api
      .guideGet(selectedId)
      .then((loaded) => {
        if (!cancelled) {
          setDoc(loaded);
          setStepIdx(0);
          setFlipped((loaded.orientation ?? 'w') === 'b');
        }
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const step = doc?.steps[stepIdx] ?? null;
  const activeQuiz = step?.quiz ?? null;
  const stepTurn: 'w' | 'b' = step?.fen.split(' ')[1] === 'b' ? 'b' : 'w';

  useEffect(() => {
    setQuizStatus('idle');
    setShowHint(false);
    setQuizSnap(null);
    if (!step?.quiz) return;
    let cancelled = false;
    setFlipped(stepTurn === 'b');
    api
      .fenSnapshot(step.fen)
      .then((snap) => {
        if (!cancelled) setQuizSnap(snap);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [step?.fen, step?.quiz, stepTurn]);

  const staticBoard = useMemo(() => (step ? fenToBoard(step.fen) : new Array(64).fill(null)), [step]);
  const board = quizSnap ? quizSnap.board : staticBoard;

  const arrows: BoardArrow[] = useMemo(() => {
    if (!step) return [];
    if (activeQuiz) {
      const expected = activeQuiz.solution;
      if (expected.length < 4) return [];
      if (quizStatus === 'solved' || quizStatus === 'revealed') {
        return [{ from: expected.slice(0, 2), to: expected.slice(2, 4), color: 'rgba(52,211,153,0.92)' }];
      }
      if (showHint) {
        return [{ from: expected.slice(0, 2), to: expected.slice(2, 4), color: 'rgba(251,191,36,0.92)' }];
      }
      return [];
    }
    return (step.arrows ?? []).map(([from, to]) => ({ from, to, color: 'rgba(52,211,153,0.9)' }));
  }, [step, activeQuiz, quizStatus, showHint]);

  const handleQuizMove = async (uci: string) => {
    if (!step || !activeQuiz || quizStatus === 'solved' || quizStatus === 'revealed') return;
    const expected = activeQuiz.solution;
    if (uci === expected || uci.startsWith(expected)) {
      try {
        const solvedSnap = await api.fenSnapshot(step.fen, expected);
        setQuizSnap(solvedSnap);
        setQuizStatus('solved');
        if (soundEnabled) playSound('success');
      } catch (e) {
        setError(String(e));
      }
    } else {
      setQuizStatus('wrong');
      if (soundEnabled) playSound('error');
    }
  };

  const handleRetryQuiz = async () => {
    if (!step || !activeQuiz) return;
    setQuizStatus('idle');
    setShowHint(false);
    try {
      const snap = await api.fenSnapshot(step.fen);
      setQuizSnap(snap);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleRevealQuiz = async () => {
    if (!step || !activeQuiz) return;
    try {
      const solvedSnap = await api.fenSnapshot(step.fen, activeQuiz.solution);
      setQuizSnap(solvedSnap);
      setQuizStatus('revealed');
    } catch (e) {
      setError(String(e));
    }
  };

  const orientation: 'w' | 'b' = flipped ? 'b' : 'w';

  return (
    <div className="workspace workspace--guides">
      <div className="mobile-subtabs" role="tablist" aria-label="Guides view">
        {(['chapters', 'board', 'lesson'] as MobilePane[]).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={mobileTab === tab}
            className={`mobile-subtab ${mobileTab === tab ? 'is-active' : ''}`}
            onClick={() => setMobileTab(tab)}
          >
            {tab[0].toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {/* Chapter List */}
      <aside className={`panel ${mobileTab !== 'chapters' ? 'is-mobile-hidden' : ''}`}>
        <div className="card">
          <div className="card__title">
            <BookOpen size={13} />
            Academy Guides
          </div>
          <div className="chip-row">
            {(['all', 'opening', 'middlegame', 'endgame'] as CategoryFilter[]).map((cat) => (
              <button
                key={cat}
                type="button"
                className={`chip ${filter === cat ? 'is-active' : ''}`}
                onClick={() => setFilter(cat)}
              >
                {cat[0].toUpperCase() + cat.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {filtered.map((g, idx) => (
            <button
              key={g.id}
              type="button"
              className={`list-item ${g.id === selectedId ? 'is-active' : ''}`}
              onClick={() => {
                setSelectedId(g.id);
                setMobileTab('board');
              }}
            >
              <span className="list-item__row">
                <span className="list-item__num">{String(idx + 1).padStart(2, '0')}</span>
                <span className="list-item__title">{g.title}</span>
              </span>
              <span className="list-item__meta">
                <span className="badge">{g.category}</span>
                <span>{g.level}</span>
                <span>{g.step_count} steps</span>
                {g.quiz_count > 0 && (
                  <span className="badge badge--accent">
                    {g.quiz_count} {g.quiz_count === 1 ? 'quiz' : 'quizzes'}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Guide Board */}
      <main className={`stage ${mobileTab !== 'board' ? 'is-mobile-hidden' : ''}`}>
        <div className="match-column">
          <Board
            board={board}
            orientation={orientation}
            ply={quizSnap ? quizSnap.ply : stepIdx}
            lastMove={quizSnap ? quizSnap.last_move : null}
            checkSquare={quizSnap ? quizSnap.check_square : null}
            legalMoves={quizSnap ? quizSnap.legal_moves : []}
            turn={quizSnap ? quizSnap.turn : stepTurn}
            interactive={Boolean(activeQuiz && quizSnap && quizStatus !== 'solved' && quizStatus !== 'revealed')}
            canMoveColor={activeQuiz ? stepTurn : 'none'}
            arrows={arrows}
            highlights={activeQuiz && quizStatus !== 'solved' && quizStatus !== 'revealed' ? [] : (step?.highlight ?? [])}
            soundEnabled={soundEnabled}
            isCheck={quizSnap ? quizSnap.in_check : false}
            onMove={activeQuiz ? handleQuizMove : undefined}
          />
          {doc && step && (
            <div className="board-actions">
              <div className="board-actions__group">
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={stepIdx === 0}
                  onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={14} /> Prev
                </button>
                <span className="muted mono" style={{ padding: '0 4px', fontSize: 12 }}>
                  {stepIdx + 1}/{doc.steps.length}
                </span>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={stepIdx >= doc.steps.length - 1}
                  onClick={() => setStepIdx((i) => Math.min(doc.steps.length - 1, i + 1))}
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
              <div className="board-actions__group">
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setFlipped((f) => !f)}
                  aria-label="Flip board"
                >
                  <ArrowUpDown size={13} /> Flip
                </button>
                <button type="button" className="btn btn--sm btn--primary" onClick={() => onPlayFen(step.fen)}>
                  <Play size={12} /> Play
                </button>
              </div>
            </div>
          )}
          {activeQuiz && quizStatus === 'solved' && (
            <div className="status-banner is-success">Correct! {activeQuiz.explanation}</div>
          )}
          {activeQuiz && quizStatus === 'revealed' && (
            <div className="status-banner is-accent">Solution shown: {activeQuiz.explanation}</div>
          )}
          {activeQuiz && quizStatus === 'wrong' && (
            <div className="status-banner is-error">
              {activeQuiz.wrong_feedback || 'Not the best move — try again or use a hint.'}
            </div>
          )}
        </div>
      </main>

      {/* Lesson Copy */}
      <aside className={`panel ${mobileTab !== 'lesson' ? 'is-mobile-hidden' : ''}`}>
        <div className="card">
          {error && <div className="status-banner is-error">{error}</div>}
          {doc && step ? (
            <>
              <div className="row-between">
                <span className="badge badge--accent">{doc.category}</span>
                <span className="badge">{doc.level}</span>
              </div>
              <h2 style={{ margin: '4px 0 0', fontSize: 16, fontWeight: 800, letterSpacing: '-0.02em' }}>{doc.title}</h2>
              <p className="muted" style={{ margin: 0 }}>
                {doc.summary}
              </p>
              <hr style={{ border: 0, borderTop: '1px solid var(--border)', width: '100%' }} />
              <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>{step.heading}</h3>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>{step.body}</p>
              {activeQuiz && (
                <>
                  <hr style={{ border: 0, borderTop: '1px solid var(--border)', width: '100%' }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="row-between">
                      <span className="badge badge--accent">Interactive Quiz</span>
                      <span className="badge">{stepTurn === 'w' ? 'White to move' : 'Black to move'}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>{activeQuiz.prompt}</p>
                    {showHint && quizStatus !== 'solved' && quizStatus !== 'revealed' && (
                      <div className="status-banner is-accent">{activeQuiz.hint}</div>
                    )}
                    {quizStatus === 'solved' && (
                      <div className="status-banner is-success">{activeQuiz.explanation}</div>
                    )}
                    {quizStatus === 'revealed' && (
                      <div className="status-banner is-accent">{activeQuiz.explanation}</div>
                    )}
                    {quizStatus === 'wrong' && (
                      <div className="status-banner is-error">
                        {activeQuiz.wrong_feedback || 'Not the best move — try again or use a hint.'}
                      </div>
                    )}
                    <div className="board-actions__group" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn--sm"
                        disabled={quizStatus === 'solved' || quizStatus === 'revealed'}
                        onClick={() => setShowHint(true)}
                      >
                        <Lightbulb size={13} /> Hint
                      </button>
                      <button type="button" className="btn btn--sm" onClick={handleRetryQuiz}>
                        <RefreshCw size={13} /> Retry
                      </button>
                      <button
                        type="button"
                        className="btn btn--sm"
                        disabled={quizStatus === 'solved' || quizStatus === 'revealed'}
                        onClick={handleRevealQuiz}
                      >
                        Show Solution
                      </button>
                    </div>
                  </div>
                </>
              )}
              <div className="chip-row" style={{ marginTop: 6 }}>
                {doc.steps.map((s, idx) => (
                  <button
                    key={s.heading}
                    type="button"
                    className={`chip ${idx === stepIdx ? 'is-active' : ''}`}
                    onClick={() => {
                      setStepIdx(idx);
                      setMobileTab('board');
                    }}
                  >
                    {idx + 1}{s.quiz ? ' •' : ''}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="muted">Select a guide chapter to start learning.</div>
          )}
        </div>
      </aside>
    </div>
  );
}
