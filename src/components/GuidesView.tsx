import { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Play } from 'lucide-react';
import { boardIndexFromA8 } from '../lib/boardMotion';
import { api, type GuideDoc, type GuideSummary } from '../lib/ipc';
import { Board, type BoardArrow } from './Board';

interface GuidesViewProps {
  guides: GuideSummary[];
  onPlayFen: (fen: string) => void;
}

type CategoryFilter = 'all' | 'opening' | 'middlegame' | 'endgame';
type MobilePane = 'chapters' | 'board' | 'lesson';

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

export function GuidesView({ guides, onPlayFen }: GuidesViewProps) {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(guides[0]?.id ?? '');
  const [doc, setDoc] = useState<GuideDoc | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobilePane>('board');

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
  const board = useMemo(() => (step ? fenToBoard(step.fen) : new Array(64).fill(null)), [step]);
  const arrows: BoardArrow[] = useMemo(
    () => (step?.arrows ?? []).map(([from, to]) => ({ from, to, color: 'rgba(52,211,153,0.9)' })),
    [step],
  );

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
            orientation="w"
            ply={stepIdx}
            lastMove={null}
            checkSquare={null}
            legalMoves={[]}
            turn="w"
            interactive={false}
            arrows={arrows}
            highlights={step?.highlight ?? []}
            soundEnabled={false}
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
              <button type="button" className="btn btn--sm btn--primary" onClick={() => onPlayFen(step.fen)}>
                <Play size={12} /> Play
              </button>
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
                    {idx + 1}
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
