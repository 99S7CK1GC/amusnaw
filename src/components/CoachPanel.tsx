import { useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FileSearch,
  Lightbulb,
  RotateCcw,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  CLASSIFICATION_META,
  evalToGraphY,
  formatEval,
  formatEvalChange,
  type StoredEval,
} from '../lib/analysis';
import type {
  BookContinuation,
  EngineInfoEvent,
  MoveExplanation,
  MoveRecordDto,
  OllamaStatus,
  OpeningInfo,
} from '../lib/ipc';
import { ClassificationIcon } from './ClassificationIcon';

export interface BlunderPrompt {
  afterFen: string;
  playedSan: string;
  headline: string;
  reason: string;
  bestSan: string | null;
  bestUci: string | null;
  refutationSan: string[];
}

export interface EvalPoint {
  ply: number;
  cp: number;
}

interface CoachPanelProps {
  opening: OpeningInfo | null;
  continuations: BookContinuation[];
  explanation: MoveExplanation | null;
  analysisByPly?: Record<number, MoveExplanation>;
  evalByPly?: Record<number, StoredEval>;
  blunderPrompt?: BlunderPrompt | null;
  onTakeBackBlunder?: () => void;
  onContinueBlunder?: () => void;
  lines: EngineInfoEvent[];
  evalHistory?: EvalPoint[];
  history: MoveRecordDto[];
  ply: number;
  onNavigatePly: (ply: number) => void;
  onHint: () => void;
  onPlayContinuation?: (san: string) => void;
  showAnnotations?: boolean;
  onToggleAnnotations?: () => void;
  onOpenReview?: () => void;
  ollamaStatus: OllamaStatus;
  onAskOllama: (model: string, prompt: string) => Promise<string>;
  embedded?: boolean;
}

function formatScore(line: EngineInfoEvent): string {
  return formatEval(line.score_cp, line.mate);
}

function EvalSparkline({
  points,
  activePly,
  onSelectPly,
  analysisByPly,
}: {
  points: EvalPoint[];
  activePly: number;
  onSelectPly?: (ply: number) => void;
  analysisByPly?: Record<number, MoveExplanation>;
}) {
  if (points.length < 2) return null;
  const maxPly = Math.max(points[points.length - 1].ply, 1);
  const coords = points.map((pt) => {
    const x = (pt.ply / maxPly) * 100;
    const y = evalToGraphY(pt.cp, null);
    return { x, y, ply: pt.ply };
  });
  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`).join(' ');
  const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(2)} 22 L ${coords[0].x.toFixed(2)} 22 Z`;
  const active = coords.find((c) => c.ply === activePly) ?? coords[coords.length - 1];

  return (
    <div className="sparkline-wrap" aria-label="Game evaluation history">
      <svg viewBox="-4 -2 108 48" preserveAspectRatio="none" className="sparkline-svg">
        <line x1="-4" y1="22" x2="104" y2="22" stroke="var(--border-strong)" strokeWidth="0.6" strokeDasharray="2 2" />
        <path d={areaD} fill="var(--ink)" fillOpacity="0.12" />
        <path d={lineD} fill="none" stroke="var(--ink)" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
        {coords.map((c) => {
          const cls = analysisByPly?.[c.ply]?.classification;
          if (!cls || (cls !== 'blunder' && cls !== 'mistake' && cls !== 'missed_win' && cls !== 'brilliant')) {
            return null;
          }
          return (
            <circle
              key={`dot-${c.ply}`}
              cx={c.x}
              cy={c.y}
              r="2.2"
              fill={CLASSIFICATION_META[cls].colorVar}
              style={{ cursor: onSelectPly ? 'pointer' : 'default' }}
              onClick={() => onSelectPly?.(c.ply)}
            />
          );
        })}
        <circle cx={active.x} cy={active.y} r="2.5" fill="var(--ink)" />
      </svg>
    </div>
  );
}

function SectionHeader({
  title,
  icon,
  open,
  onToggle,
  right,
}: {
  title: string;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  right?: React.ReactNode;
}) {
  return (
    <div className="card__header">
      <button
        type="button"
        className="section-toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {icon}
        <span>{title}</span>
      </button>
      {right}
    </div>
  );
}

export function CoachPanel({
  opening,
  continuations,
  explanation,
  analysisByPly = {},
  evalByPly = {},
  blunderPrompt = null,
  onTakeBackBlunder,
  onContinueBlunder,
  lines,
  evalHistory = [],
  history,
  ply,
  onNavigatePly,
  onHint,
  onPlayContinuation,
  showAnnotations = true,
  onToggleAnnotations,
  onOpenReview,
  ollamaStatus,
  onAskOllama,
  embedded = false,
}: CoachPanelProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const [openInsight, setOpenInsight] = useState(true);
  const [openEngine, setOpenEngine] = useState(true);
  const [openBook, setOpenBook] = useState(false);
  const [expandedPv, setExpandedPv] = useState<number | null>(null);

  const currentMove = ply > 0 ? history[ply - 1] : null;
  const activeExp = (ply > 0 ? analysisByPly[ply] : null) ?? explanation;
  const evalBefore = ply > 0 ? evalByPly[ply - 1] : undefined;
  const evalAfter = evalByPly[ply];
  const moverColor: 'w' | 'b' = ply % 2 === 1 ? 'w' : 'b';
  const evalDelta = currentMove ? formatEvalChange(evalBefore, evalAfter, moverColor) : null;
  const bestAltSan = evalBefore?.bestSan && currentMove && evalBefore.bestSan !== currentMove.san ? evalBefore.bestSan : null;

  const pairs: { moveNum: number; w?: MoveRecordDto; b?: MoveRecordDto; wPly: number; bPly: number }[] = [];
  for (let i = 0; i < history.length; i += 2) {
    pairs.push({
      moveNum: i / 2 + 1,
      w: history[i],
      b: history[i + 1],
      wPly: i + 1,
      bPly: i + 2,
    });
  }

  const handleAsk = async () => {
    const q = question.trim();
    if (!q || !ollamaStatus.models[0]) return;
    setAsking(true);
    setAnswer(null);
    try {
      const res = await onAskOllama(ollamaStatus.models[0], q);
      setAnswer(res);
    } catch (e) {
      setAnswer(`Ollama error: ${String(e)}`);
    } finally {
      setAsking(false);
    }
  };

  const renderMoveCell = (move: MoveRecordDto | undefined, targetPly: number) => {
    if (!move) {
      return <span className="move-empty" aria-hidden="true" />;
    }
    const exp = analysisByPly[targetPly];
    const cls = exp?.classification;
    const hasBadge = cls && cls !== 'pending';
    const isTone =
      cls === 'blunder' || cls === 'mistake' || cls === 'missed_win' || cls === 'inaccuracy' || cls === 'brilliant';

    return (
      <button
        type="button"
        className={`move-btn ${ply === targetPly ? 'is-active' : ''} ${isTone ? `is-tone-${cls}` : ''}`}
        onClick={() => onNavigatePly(targetPly)}
        title={
          hasBadge
            ? `${move.san} — ${CLASSIFICATION_META[cls].label}: ${exp.headline}`
            : move.san
        }
      >
        <span className="move-btn__san">{move.san}</span>
        {hasBadge && <ClassificationIcon classification={cls} size={14} showTooltip={false} />}
      </button>
    );
  };

  const content = (
    <>
      {/* Quick Analysis Controls Row */}
      {(onToggleAnnotations || onOpenReview) && (
        <div className="analysis-toolbar">
          {onToggleAnnotations && (
            <button
              type="button"
              className={`btn btn--sm ${showAnnotations ? 'is-pressed' : ''}`}
              onClick={onToggleAnnotations}
              title={showAnnotations ? 'Hide board arrows and badges' : 'Show board arrows and badges'}
              aria-pressed={showAnnotations}
            >
              {showAnnotations ? <Eye size={13} /> : <EyeOff size={13} />}
              {showAnnotations ? 'Annotations' : 'Hidden'}
            </button>
          )}
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn--sm" onClick={onHint} title="Highlight Stockfish best move">
              <Lightbulb size={13} /> Hint
            </button>
            {onOpenReview && history.length > 0 && (
              <button type="button" className="btn btn--sm btn--primary" onClick={onOpenReview}>
                <FileSearch size={13} /> Review
              </button>
            )}
          </div>
        </div>
      )}

      {/* Current Move & Coaching Explanation */}
      <div className="card">
        <SectionHeader
          title="Move Analysis"
          icon={<Sparkles size={13} />}
          open={openInsight}
          onToggle={() => setOpenInsight((v) => !v)}
          right={
            currentMove && activeExp ? (
              <span className={`cls-pill is-${activeExp.classification}`}>
                {CLASSIFICATION_META[activeExp.classification].label}
              </span>
            ) : null
          }
        />

        {openInsight && (
          <>
            {blunderPrompt ? (
              <div className="blunder-prompt" role="alert">
                <div className="blunder-prompt__head">
                  <ClassificationIcon classification="blunder" size={20} showTooltip={false} />
                  <span>{blunderPrompt.headline}</span>
                </div>
                <div className="coach-card__detail">{blunderPrompt.reason}</div>
                {blunderPrompt.refutationSan.length > 0 && (
                  <div className="blunder-prompt__line mono">
                    Threat: {blunderPrompt.refutationSan.join(' ')}
                  </div>
                )}
                <div className="blunder-prompt__actions">
                  <button type="button" className="btn btn--primary btn--sm" onClick={onTakeBackBlunder}>
                    <RotateCcw size={13} /> Take Back
                  </button>
                  <button type="button" className="btn btn--sm" onClick={onContinueBlunder}>
                    Continue
                  </button>
                </div>
              </div>
            ) : activeExp && currentMove ? (
              <div className={`coach-card is-${activeExp.classification}`}>
                <div className="coach-card__head">
                  <ClassificationIcon classification={activeExp.classification} size={22} />
                  <div className="coach-card__title-wrap">
                    <span>{activeExp.headline}</span>
                    <span className="coach-card__meta mono">
                      {Math.ceil(ply / 2)}
                      {ply % 2 === 1 ? '.' : '...'} {currentMove.san}
                      {evalBefore && evalAfter && (
                        <>
                          {' · '}
                          {formatEval(evalBefore.cp, evalBefore.mate)} → {formatEval(evalAfter.cp, evalAfter.mate)}
                        </>
                      )}
                      {evalDelta && <span className="coach-card__delta"> ({evalDelta})</span>}
                    </span>
                  </div>
                </div>
                <div className="coach-card__detail">{activeExp.detail}</div>
                {bestAltSan && (
                  <div className="coach-card__best">
                    <span className="muted">Best move:</span>
                    <span className="mono badge badge--best">{bestAltSan}</span>
                    {evalBefore?.pvSan && evalBefore.pvSan.length > 1 && (
                      <span className="muted mono coach-card__pv">
                        {evalBefore.pvSan.slice(1, 5).join(' ')}
                      </span>
                    )}
                  </div>
                )}
                {activeExp.tags.length > 0 && (
                  <div className="chip-row" style={{ marginTop: 6 }}>
                    {activeExp.tags.map((t) => (
                      <span key={t} className="badge">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="muted">
                Make a move or click one in the move list to inspect Stockfish’s evaluation and coaching feedback.
              </div>
            )}
          </>
        )}
      </div>

      {/* Engine Lines + Clickable Eval Graph */}
      <div className="card">
        <SectionHeader
          title="Stockfish Lines"
          icon={<Cpu size={13} />}
          open={openEngine}
          onToggle={() => setOpenEngine((v) => !v)}
          right={
            lines[0] ? (
              <span className="badge mono">depth {lines[0].depth}</span>
            ) : (
              <span className="muted mono" style={{ fontSize: 11 }}>idle</span>
            )
          }
        />

        {openEngine && (
          <>
            {evalHistory.length >= 2 && (
              <EvalSparkline
                points={evalHistory}
                activePly={ply}
                onSelectPly={onNavigatePly}
                analysisByPly={analysisByPly}
              />
            )}
            {lines.length > 0 ? (
              lines.map((ln) => {
                const isExpanded = expandedPv === ln.multipv;
                return (
                  <button
                    key={ln.multipv}
                    type="button"
                    className={`pv-row ${isExpanded ? 'is-expanded' : ''}`}
                    onClick={() => setExpandedPv(isExpanded ? null : ln.multipv)}
                    title={isExpanded ? 'Collapse variation' : 'Expand full variation'}
                  >
                    <span className="pv-score">{formatScore(ln)}</span>
                    <span className="pv-moves">
                      {isExpanded ? ln.pv_san.join(' ') : ln.pv_san.slice(0, 7).join(' ')}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="muted">Waiting for Stockfish analysis…</div>
            )}
          </>
        )}
      </div>

      {/* Collapsible Opening Book */}
      <div className="card">
        <SectionHeader
          title="Opening Book"
          icon={<BookOpen size={13} />}
          open={openBook}
          onToggle={() => setOpenBook((v) => !v)}
          right={
            opening ? (
              <span className="badge badge--accent mono">{opening.eco}</span>
            ) : (
              <span className="muted" style={{ fontSize: 11.5 }}>Out of book</span>
            )
          }
        />
        {opening && <div className="opening-name">{opening.name}</div>}
        {openBook && continuations.length > 0 && (
          <div className="chip-row">
            {continuations.slice(0, 6).map((c) => (
              <button
                key={c.san}
                type="button"
                className="chip"
                title={`${c.eco} ${c.name} (${c.count})`}
                onClick={() => onPlayContinuation?.(c.san)}
              >
                {c.san}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Move History with Semantic Classification Icons */}
      <div className="card" style={{ flex: embedded ? 'none' : '1 1 auto', minHeight: 120 }}>
        <div className="card__header">
          <span className="card__title">Moves</span>
          <span className="muted mono">
            {ply}/{history.length}
          </span>
        </div>
        {pairs.length > 0 ? (
          <div className="moves-grid">
            {pairs.map((p) => (
              <div key={p.moveNum} style={{ display: 'contents' }}>
                <span className="move-num">{p.moveNum}.</span>
                {renderMoveCell(p.w, p.wPly)}
                {renderMoveCell(p.b, p.bPly)}
              </div>
            ))}
          </div>
        ) : (
          <div className="muted">No moves played yet.</div>
        )}
      </div>

      {/* Optional Local Ollama Q&A */}
      {ollamaStatus.available && ollamaStatus.models.length > 0 && (
        <div className="card">
          <div className="card__header">
            <span className="card__title">Local LLM ({ollamaStatus.models[0]})</span>
          </div>
          <div className="row">
            <input
              className="input"
              aria-label="Ask local model a question"
              placeholder="Ask why this plan works…"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAsk()}
            />
            <button type="button" className="btn btn--primary btn--sm" disabled={asking} onClick={handleAsk}>
              <Send size={13} />
            </button>
          </div>
          {answer && <div className="muted">{answer}</div>}
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{content}</div>;
  }

  return <aside className="panel">{content}</aside>;
}
