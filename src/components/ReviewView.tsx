import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FileText,
  FlipVertical,
  Play,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CLASSIFICATION_META,
  CLASSIFICATION_ORDER,
  computeGameSummary,
  evalToGraphY,
  formatEval,
  formatEvalChange,
  type StoredEval,
} from '../lib/analysis';
import {
  api,
  type EngineInfoEvent,
  type LibraryGameSummary,
  type LibraryPage,
  type MoveExplanation,
  type OpeningInfo,
  type PgnStudy,
  type PositionSnapshot,
  type SavedGame,
} from '../lib/ipc';
import type { Orientation } from '../lib/boardMotion';
import { Board, type BoardArrow, type MoveBadge } from './Board';
import { ClassificationIcon } from './ClassificationIcon';
import { EvalBar } from './EvalBar';

export interface ReviewSeed {
  id: number;
  study: PgnStudy;
  analysisByPly: Record<number, MoveExplanation>;
  evalByPly: Record<number, StoredEval>;
  opening: OpeningInfo | null;
}

interface ReviewViewProps {
  onLoadIntoPlay: (initialFen: string | null, movesUci: string[]) => void;
  seed?: ReviewSeed | null;
  showAnnotations?: boolean;
  onToggleAnnotations?: () => void;
}

const PIECE_GLYPH_MAP: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
};

const STANDARD_FEN_PREFIX = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BUILTIN_SOURCE = '2025-tournaments';
const PAGE_SIZE = 25;

const ECO_CHIPS: { id: string; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'caro-kann', label: 'Caro-Kann' },
  { id: 'queens-gambit', label: "Queen's Gambit" },
  { id: 'sicilian', label: 'Sicilian' },
  { id: 'e4-open', label: '1.e4 Open' },
  { id: 'indian', label: 'Indian' },
  { id: 'french', label: 'French' },
  { id: 'other', label: 'Other' },
];

function formatSourceLabel(src: string): string {
  return src === BUILTIN_SOURCE ? '2025 Tournaments' : src;
}

export function ReviewView({
  onLoadIntoPlay,
  seed = null,
  showAnnotations = true,
  onToggleAnnotations,
}: ReviewViewProps) {
  const [mobileTab, setMobileTab] = useState<'library' | 'board' | 'report'>('board');
  const [leftTab, setLeftTab] = useState<'library' | 'saved' | 'import'>('library');
  const [rightTab, setRightTab] = useState<'report' | 'moves'>('report');
  const [pgnText, setPgnText] = useState('');
  const [studies, setStudies] = useState<PgnStudy[]>([]);
  const [savedGames, setSavedGames] = useState<SavedGame[]>([]);
  const [activeStudy, setActiveStudy] = useState<PgnStudy | null>(null);
  const [activeLibraryId, setActiveLibraryId] = useState<number | null>(null);
  const [pos, setPos] = useState<PositionSnapshot | null>(null);
  const [cursor, setCursor] = useState(0);
  const [orientation, setOrientation] = useState<Orientation>('w');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Indexed SQLite library state
  const [libSearch, setLibSearch] = useState('');
  const [libEco, setLibEco] = useState('all');
  const [libResult, setLibResult] = useState('all');
  const [libSource, setLibSource] = useState('all');
  const [libPage, setLibPage] = useState(0);
  const [libData, setLibData] = useState<LibraryPage | null>(null);
  const [libLoading, setLibLoading] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Per-ply real Stockfish review state (never fabricated)
  const [analysisByPly, setAnalysisByPly] = useState<Record<number, MoveExplanation>>({});
  const [evalByPly, setEvalByPly] = useState<Record<number, StoredEval>>({});
  const [openingInfo, setOpeningInfo] = useState<OpeningInfo | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewProgress, setReviewProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [openCurrentMove, setOpenCurrentMove] = useState(true);
  const [openEngineRec, setOpenEngineRec] = useState(true);
  const [expandedAlt, setExpandedAlt] = useState(false);

  const cancelReviewRef = useRef(false);
  const seedHandledRef = useRef<number | null>(null);
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const activeStudyRef = useRef(activeStudy);
  activeStudyRef.current = activeStudy;

  const refreshSaved = async () => {
    const list = await api.gameList();
    setSavedGames(list);
  };

  const refreshLibrary = useCallback(
    async (overrides?: {
      search?: string;
      eco?: string;
      result?: string;
      source?: string;
      page?: number;
    }) => {
      setLibLoading(true);
      try {
        const res = await api.libraryQuery({
          search: (overrides?.search ?? libSearch).trim() || null,
          eco_group: overrides?.eco ?? libEco,
          result: overrides?.result ?? libResult,
          source: overrides?.source ?? libSource,
          page: overrides?.page ?? libPage,
          page_size: PAGE_SIZE,
        });
        setLibData(res);
      } catch (e) {
        setError(String(e));
      } finally {
        setLibLoading(false);
      }
    },
    [libEco, libPage, libResult, libSearch, libSource],
  );

  useEffect(() => {
    refreshSaved().catch(() => {});
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      refreshLibrary().catch(() => {});
    }, libSearch ? 160 : 0);
    return () => window.clearTimeout(t);
  }, [libSearch, libEco, libResult, libSource, libPage, refreshLibrary]);

  useEffect(() => {
    return () => {
      cancelReviewRef.current = true;
    };
  }, []);

  const openStudy = useCallback(
    async (
      study: PgnStudy,
      initialAnalysis?: Record<number, MoveExplanation>,
      initialEval?: Record<number, StoredEval>,
      initialOpening?: OpeningInfo | null,
      targetCursor = 0,
    ) => {
      cancelReviewRef.current = true;
      setReviewing(false);
      setActiveStudy(study);
      setAnalysisByPly(initialAnalysis ?? {});
      setEvalByPly(initialEval ?? {});
      setOpeningInfo(initialOpening ?? null);
      setCursor(targetCursor);
      setError(null);
      setExpandedAlt(false);
      const snap = await api.loadPositionMoves(
        study.initial_fen || null,
        study.moves.map((m) => m.uci),
        targetCursor,
      );
      setPos(snap);
      setMobileTab('board');
      if (initialAnalysis && Object.keys(initialAnalysis).length > 0) {
        setRightTab('report');
      }
    },
    [],
  );

  // Hydrate when handed off directly from Play view
  useEffect(() => {
    if (!seed || seedHandledRef.current === seed.id) return;
    seedHandledRef.current = seed.id;
    openStudy(
      seed.study,
      seed.analysisByPly,
      seed.evalByPly,
      seed.opening,
      seed.study.moves.length,
    ).catch(() => {});
  }, [openStudy, seed]);

  const handleImport = async () => {
    setError(null);
    setStatus(null);
    try {
      const parsed = await api.pgnImport(pgnText);
      if (parsed.length === 0) {
        setError('No valid games found in PGN.');
        return;
      }
      setStudies(parsed);
      setStatus(`Imported ${parsed.length} game${parsed.length > 1 ? 's' : ''}.`);
      await openStudy(parsed[0]);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleOpenSaved = async (g: SavedGame) => {
    setError(null);
    setActiveLibraryId(null);
    try {
      const parsed = await api.pgnImport(g.pgn);
      if (parsed[0]) await openStudy(parsed[0]);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleOpenLibraryGame = async (item: LibraryGameSummary) => {
    setError(null);
    setStatus(null);
    try {
      const full = await api.libraryGetGame(item.id);
      const parsed = await api.pgnImport(full.pgn);
      if (parsed[0]) {
        setActiveLibraryId(item.id);
        await openStudy(parsed[0]);
      } else {
        setError('Could not parse selected game PGN.');
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handleBulkFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setStatus(null);
    setImportingFile(true);
    try {
      const raw = await file.text();
      const sourceName = file.name.replace(/\.(pgn|txt)$/i, '').slice(0, 48) || 'imported-pgn';
      const summary = await api.libraryImportPgn(sourceName, raw);
      setStatus(
        `Imported ${summary.imported} game${summary.imported === 1 ? '' : 's'} from "${file.name}"` +
          (summary.skipped > 0 ? ` (${summary.skipped} skipped/duplicate)` : '') +
          (summary.errors > 0 ? ` · ${summary.errors} unreadable` : '') +
          '.',
      );
      setLibSource(sourceName);
      setLibEco('all');
      setLibResult('all');
      setLibSearch('');
      setLibPage(0);
      setLeftTab('library');
      await refreshLibrary({ source: sourceName, eco: 'all', result: 'all', search: '', page: 0 });
    } catch (err) {
      setError(String(err));
    } finally {
      setImportingFile(false);
    }
  };

  const handleDeleteSource = async (src: string) => {
    if (src === BUILTIN_SOURCE) return;
    setError(null);
    try {
      const removed = await api.libraryDeleteSource(src);
      setStatus(`Removed ${removed} games from "${src}".`);
      setLibSource('all');
      setLibPage(0);
      await refreshLibrary({ source: 'all', page: 0 });
    } catch (err) {
      setError(String(err));
    }
  };

  const handleDeleteSaved = async (id: number) => {
    await api.gameDelete(id);
    await refreshSaved();
  };

  const stepTo = useCallback(async (next: number) => {
    const study = activeStudyRef.current;
    if (!study) return;
    const clamped = Math.max(0, Math.min(study.moves.length, next));
    setCursor(clamped);
    setExpandedAlt(false);
    const snap = await api.navigatePly(clamped);
    setPos(snap);
    setMobileTab('board');
  }, []);

  // Keyboard navigation in Review view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      const study = activeStudyRef.current;
      if (!study) return;
      if (e.key === 'ArrowLeft' && cursorRef.current > 0) {
        e.preventDefault();
        stepTo(cursorRef.current - 1);
      } else if (e.key === 'ArrowRight' && cursorRef.current < study.moves.length) {
        e.preventDefault();
        stepTo(cursorRef.current + 1);
      } else if (e.key === 'Home' && cursorRef.current > 0) {
        e.preventDefault();
        stepTo(0);
      } else if (e.key === 'End' && cursorRef.current < study.moves.length) {
        e.preventDefault();
        stepTo(study.moves.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepTo]);

  const handleCopyPgn = async () => {
    if (!activeStudy) return;
    await navigator.clipboard.writeText(activeStudy.pgn);
    setStatus('PGN copied to clipboard.');
  };

  const handleCancelReview = useCallback(async () => {
    cancelReviewRef.current = true;
    setReviewing(false);
    await api.engineStop().catch(() => {});
  }, []);

  // Sequential game review using existing Stockfish engine_analyze + bookLookup + coachExplainMove
  const handleRunReview = useCallback(async () => {
    const study = activeStudyRef.current;
    if (!study || study.moves.length === 0 || reviewing) return;

    cancelReviewRef.current = false;
    setReviewing(true);
    setError(null);
    setStatus(null);
    setRightTab('report');

    const total = study.moves.length;
    setReviewProgress({ done: 0, total });

    const initialFen = study.initial_fen || STANDARD_FEN_PREFIX;
    const isStandardStart = initialFen.startsWith(STANDARD_FEN_PREFIX);
    const movesUci = study.moves.map((m) => m.uci);
    const sanList = study.moves.map((m) => m.san);

    // Track latest lines per epoch
    const collectedEvals: Record<number, StoredEval> = { ...evalByPly };
    const collectedExp: Record<number, MoveExplanation> = { ...analysisByPly };
    let currentEpoch = -1;
    let bestLine: EngineInfoEvent | null = null;
    let altLine: EngineInfoEvent | null = null;
    let resolveBestMove: (() => void) | null = null;

    const uInfo = await api.onEngineInfo((ev) => {
      if (ev.epoch !== currentEpoch) return;
      if (ev.multipv === 1) bestLine = ev;
      else if (ev.multipv === 2) altLine = ev;
    });
    const uBest = await api.onEngineBestMove((ev) => {
      if (ev.epoch === currentEpoch && resolveBestMove) {
        const done = resolveBestMove;
        resolveBestMove = null;
        done();
      }
    });

    const analyzePly = async (ply: number): Promise<StoredEval | null> => {
      bestLine = null;
      altLine = null;
      let timer: number | undefined;
      try {
        const donePromise = new Promise<void>((resolve) => {
          resolveBestMove = resolve;
          timer = window.setTimeout(() => {
            if (resolveBestMove) {
              const fn = resolveBestMove;
              resolveBestMove = null;
              fn();
            }
          }, 12000);
        });
        currentEpoch = await api.engineAnalyze(initialFen, movesUci.slice(0, ply), 2, 12);
        await donePromise;
      } finally {
        if (timer !== undefined) window.clearTimeout(timer);
      }
      const line1 = bestLine as EngineInfoEvent | null;
      if (!line1) return null;
      const line2 = altLine as EngineInfoEvent | null;
      return {
        cp: line1.score_cp,
        mate: line1.mate,
        depth: line1.depth,
        bestUci: line1.pv_uci[0] ?? null,
        bestSan: line1.pv_san[0] ?? null,
        pvSan: line1.pv_san,
        pvUci: line1.pv_uci,
        altUci: line2?.pv_uci[0] ?? null,
        altSan: line2?.pv_san[0] ?? null,
        altPvSan: line2?.pv_san,
        altPvUci: line2?.pv_uci,
      };
    };

    try {
      // Load full move records via existing backend snapshot
      const fullSnap = await api.loadPositionMoves(study.initial_fen || null, movesUci, cursorRef.current);
      setPos(fullSnap);

      // Find deepest opening book hit
      let lastBookPly = 0;
      let detectedOpening: OpeningInfo | null = null;
      if (isStandardStart) {
        for (let p = 1; p <= Math.min(total, 20); p++) {
          const [op, cont] = await api.bookLookup(sanList.slice(0, p)).catch(() => [null, []] as const);
          if (op && op.plies === p) {
            detectedOpening = op;
            lastBookPly = p;
          } else if (cont.length > 0 && lastBookPly === p - 1) {
            lastBookPly = p;
          } else if (!op && cont.length === 0) {
            break;
          }
        }
        if (detectedOpening) setOpeningInfo(detectedOpening);
      }

      // Ensure starting position eval exists
      if (!collectedEvals[0] && !cancelReviewRef.current) {
        const startEval = await analyzePly(0);
        if (startEval) {
          collectedEvals[0] = startEval;
          setEvalByPly((prev) => ({ ...prev, 0: startEval }));
        }
      }

      for (let ply = 1; ply <= total; ply++) {
        if (cancelReviewRef.current) break;

        const rec = fullSnap.history[ply - 1];
        const moverColor: 'w' | 'b' = ply % 2 === 1 ? 'w' : 'b';
        const inBook = ply <= lastBookPly;

        if (!collectedEvals[ply] && ply < total) {
          const evalRes = await analyzePly(ply);
          if (evalRes) {
            collectedEvals[ply] = evalRes;
            setEvalByPly((prev) => ({ ...prev, [ply]: evalRes }));
          }
        } else if (!collectedEvals[ply] && ply === total) {
          // Final position (might be checkmate/stalemate)
          if (fullSnap.total_plies === total && fullSnap.ply === total && fullSnap.status === 'checkmate') {
            collectedEvals[ply] = {
              cp: null,
              mate: moverColor === 'w' ? 0 : 0,
              bestUci: null,
              bestSan: null,
            };
          } else {
            const evalRes = await analyzePly(ply);
            if (evalRes) {
              collectedEvals[ply] = evalRes;
              setEvalByPly((prev) => ({ ...prev, [ply]: evalRes }));
            }
          }
        }

        const before = collectedEvals[ply - 1];
        const after = collectedEvals[ply];

        const exp = await api.coachExplainMove({
          afterFen: rec.after_fen,
          moverColor,
          playedSan: rec.san,
          toSq: rec.to,
          isCapture: rec.is_capture,
          isCastle: rec.is_castle,
          bestSan: before?.bestSan ?? null,
          cpBeforeWhite: before?.cp ?? null,
          cpAfterWhite: after?.cp ?? null,
          mateBeforeWhite: before?.mate ?? null,
          mateAfterWhite: after?.mate ?? null,
          inBook,
        });
        collectedExp[ply] = exp;
        setAnalysisByPly((prev) => ({ ...prev, [ply]: exp }));
        setReviewProgress({ done: ply, total });
      }

      if (!cancelReviewRef.current) {
        setStatus(`Game review complete (${total} moves analyzed).`);
      } else {
        setStatus('Review stopped — completed moves kept.');
      }
    } catch (e) {
      setError(`Review error: ${String(e)}`);
    } finally {
      uInfo();
      uBest();
      setReviewing(false);
      await api.engineStop().catch(() => {});
    }
  }, [analysisByPly, evalByPly, reviewing]);

  const currentMove = cursor > 0 && activeStudy ? activeStudy.moves[cursor - 1] : null;
  const currentExp = cursor > 0 ? analysisByPly[cursor] ?? null : null;
  const evalBefore = cursor > 0 ? evalByPly[cursor - 1] : undefined;
  const evalAfter = evalByPly[cursor];
  const moverColor: 'w' | 'b' = cursor % 2 === 1 ? 'w' : 'b';
  const evalDelta = currentMove ? formatEvalChange(evalBefore, evalAfter, moverColor) : null;

  const summary = useMemo(
    () =>
      activeStudy
        ? computeGameSummary(activeStudy.moves, analysisByPly, evalByPly, openingInfo)
        : null,
    [activeStudy, analysisByPly, evalByPly, openingInfo],
  );

  const reviewBadge: MoveBadge | null = useMemo(() => {
    if (!currentExp || !pos?.last_move || cursor === 0 || currentExp.classification === 'pending') {
      return null;
    }
    return {
      ply: cursor,
      square: pos.last_move.to,
      classification: currentExp.classification,
      symbol: currentExp.symbol,
      headline: currentExp.headline,
    };
  }, [currentExp, cursor, pos?.last_move]);

  const reviewArrows: BoardArrow[] = useMemo(() => {
    if (!activeStudy || !showAnnotations) return [];
    const list: BoardArrow[] = [];
    const playedUci = currentMove?.uci;
    const isInferior =
      currentExp &&
      (currentExp.classification === 'inaccuracy' ||
        currentExp.classification === 'mistake' ||
        currentExp.classification === 'blunder' ||
        currentExp.classification === 'missed_win');

    if (isInferior && evalBefore?.bestUci && evalBefore.bestUci.length >= 4 && evalBefore.bestUci !== playedUci) {
      list.push({
        from: evalBefore.bestUci.slice(0, 2),
        to: evalBefore.bestUci.slice(2, 4),
        color: 'rgba(22,163,74,0.92)',
      });
      if (evalBefore.altUci && evalBefore.altUci.length >= 4 && evalBefore.altUci !== evalBefore.bestUci) {
        list.push({
          from: evalBefore.altUci.slice(0, 2),
          to: evalBefore.altUci.slice(2, 4),
          secondary: true,
        });
      }
    } else if (evalAfter?.bestUci && evalAfter.bestUci.length >= 4) {
      list.push({
        from: evalAfter.bestUci.slice(0, 2),
        to: evalAfter.bestUci.slice(2, 4),
        color: 'rgba(22,163,74,0.88)',
      });
      if (evalAfter.altUci && evalAfter.altUci.length >= 4 && evalAfter.altUci !== evalAfter.bestUci) {
        list.push({
          from: evalAfter.altUci.slice(0, 2),
          to: evalAfter.altUci.slice(2, 4),
          secondary: true,
        });
      }
    }
    return list;
  }, [activeStudy, currentExp, currentMove?.uci, evalAfter, evalBefore, showAnnotations]);

  const renderStrip = (side: 'w' | 'b') => {
    const label = activeStudy
      ? side === 'w'
        ? activeStudy.white
        : activeStudy.black
      : side === 'w'
        ? 'White'
        : 'Black';
    const caps = pos ? (side === 'w' ? pos.captured_by_white : pos.captured_by_black) : [];
    const diff = pos
      ? side === 'w'
        ? pos.material_white - pos.material_black
        : pos.material_black - pos.material_white
      : 0;
    const acc = summary ? (side === 'w' ? summary.whiteAccuracy : summary.blackAccuracy) : null;

    return (
      <div className="player-strip">
        <div className="player-strip__left">
          <span className={`player-strip__side-swatch is-${side}`} aria-hidden="true" />
          <span className="player-strip__name">{label}</span>
          {acc !== null && <span className="badge mono">{acc.toFixed(1)}%</span>}
        </div>
        <div className="player-strip__right">
          {caps.length > 0 && (
            <span className="player-strip__caps">{caps.map((c) => PIECE_GLYPH_MAP[c] ?? '').join('')}</span>
          )}
          {diff > 0 && <span className="player-strip__diff mono">+{diff}</span>}
        </div>
      </div>
    );
  };

  // Build clickable SVG move-quality graph coordinates from real evals
  const graphPoints = useMemo(() => {
    if (!activeStudy) return [];
    const pts: { ply: number; x: number; y: number; cls?: MoveExplanation['classification']; cpLabel: string }[] = [];
    const maxPly = Math.max(activeStudy.moves.length, 1);
    for (let p = 0; p <= activeStudy.moves.length; p++) {
      const ev = evalByPly[p];
      if (!ev) continue;
      pts.push({
        ply: p,
        x: (p / maxPly) * 100,
        y: evalToGraphY(ev.cp, ev.mate),
        cls: p > 0 ? analysisByPly[p]?.classification : undefined,
        cpLabel: formatEval(ev.cp, ev.mate),
      });
    }
    return pts;
  }, [activeStudy, analysisByPly, evalByPly]);

  const topSide: 'w' | 'b' = orientation === 'w' ? 'b' : 'w';
  const bottomSide: 'w' | 'b' = orientation;
  const activeEvalForBar = evalByPly[cursor];

  return (
    <div className="workspace workspace--review">
      <div className="mobile-subtabs" role="tablist" aria-label="Review view">
        {(['library', 'board', 'report'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={mobileTab === tab}
            className={`mobile-subtab ${mobileTab === tab ? 'is-active' : ''}`}
            onClick={() => setMobileTab(tab)}
          >
            {tab === 'report' ? 'Report' : tab[0].toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {/* Left: Tournament Library, Saved Games & Bulk PGN Import */}
      <aside className={`panel ${mobileTab !== 'library' ? 'is-mobile-hidden' : ''}`}>
        <div className="seg-tabs" role="tablist" aria-label="Library tabs">
          <button
            type="button"
            role="tab"
            aria-selected={leftTab === 'library'}
            className={`seg-tab ${leftTab === 'library' ? 'is-active' : ''}`}
            onClick={() => setLeftTab('library')}
          >
            Library
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={leftTab === 'saved'}
            className={`seg-tab ${leftTab === 'saved' ? 'is-active' : ''}`}
            onClick={() => setLeftTab('saved')}
          >
            Saved ({savedGames.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={leftTab === 'import'}
            className={`seg-tab ${leftTab === 'import' ? 'is-active' : ''}`}
            onClick={() => setLeftTab('import')}
          >
            Import
          </button>
        </div>

        {error && <div className="status-banner is-error">{error}</div>}
        {status && <div className="status-banner is-success">{status}</div>}

        {leftTab === 'library' && (
          <div className="card lib-card">
            <div className="card__header">
              <span className="card__title">
                <Database size={13} /> Games Database
              </span>
              {libData && <span className="badge mono">{libData.total}</span>}
            </div>

            <div className="lib-search">
              <Search size={13} className="lib-search__icon" aria-hidden="true" />
              <input
                type="search"
                className="input lib-search__input"
                aria-label="Search games library"
                placeholder="Player, event, ECO, opening…"
                value={libSearch}
                onChange={(e) => {
                  setLibSearch(e.target.value);
                  setLibPage(0);
                }}
              />
            </div>

            <div className="chip-row">
              {ECO_CHIPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chip ${libEco === c.id ? 'is-active' : ''}`}
                  onClick={() => {
                    setLibEco(c.id);
                    setLibPage(0);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="lib-filters">
              <select
                className="select"
                aria-label="Filter by result"
                value={libResult}
                onChange={(e) => {
                  setLibResult(e.target.value);
                  setLibPage(0);
                }}
              >
                <option value="all">All results</option>
                <option value="1-0">White win (1-0)</option>
                <option value="0-1">Black win (0-1)</option>
                <option value="1/2-1/2">Draw (1/2)</option>
              </select>

              {libData && libData.sources.length > 0 && (
                <div className="lib-source-row">
                  <select
                    className="select"
                    aria-label="Filter by source"
                    value={libSource}
                    onChange={(e) => {
                      setLibSource(e.target.value);
                      setLibPage(0);
                    }}
                  >
                    <option value="all">All sources</option>
                    {libData.sources.map((s) => (
                      <option key={s.source} value={s.source}>
                        {formatSourceLabel(s.source)} ({s.count})
                      </option>
                    ))}
                  </select>
                  {libSource !== 'all' && libSource !== BUILTIN_SOURCE && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Delete imported source"
                      aria-label={`Delete source ${libSource}`}
                      onClick={() => handleDeleteSource(libSource)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="lib-list">
              {libLoading && !libData ? (
                <div className="muted">Loading games…</div>
              ) : !libData || libData.items.length === 0 ? (
                <div className="muted">No games match these filters.</div>
              ) : (
                libData.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`list-item ${activeLibraryId === item.id ? 'is-active' : ''}`}
                    onClick={() => handleOpenLibraryGame(item)}
                  >
                    <span className="list-item__title lib-game-title">
                      <span>{item.white}</span>
                      <span className="muted"> vs </span>
                      <span>{item.black}</span>
                    </span>
                    <span className="list-item__meta lib-game-meta">
                      <span className="badge mono">{item.result}</span>
                      {item.eco && <span className="badge badge--accent mono">{item.eco}</span>}
                      {item.white_elo && item.black_elo && (
                        <span className="mono">{item.white_elo}/{item.black_elo}</span>
                      )}
                      <span className="lib-game-event">{item.event}</span>
                    </span>
                  </button>
                ))
              )}
            </div>

            {libData && libData.total > PAGE_SIZE && (
              <div className="lib-pager">
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={libPage === 0 || libLoading}
                  onClick={() => setLibPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft size={13} /> Prev
                </button>
                <span className="muted mono" style={{ fontSize: 11.5 }}>
                  {libPage * PAGE_SIZE + 1}–{Math.min((libPage + 1) * PAGE_SIZE, libData.total)} of {libData.total}
                </span>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={(libPage + 1) * PAGE_SIZE >= libData.total || libLoading}
                  onClick={() => setLibPage((p) => p + 1)}
                >
                  Next <ChevronRight size={13} />
                </button>
              </div>
            )}
          </div>
        )}

        {leftTab === 'saved' && (
          <div className="card">
            <div className="card__title">Saved Games ({savedGames.length})</div>
            {savedGames.length === 0 ? (
              <div className="muted">No saved games yet. Play a game and hit Save.</div>
            ) : (
              savedGames.map((g) => (
                <div key={g.id} className="row-between" style={{ gap: 6 }}>
                  <button type="button" className="list-item" style={{ flex: 1 }} onClick={() => handleOpenSaved(g)}>
                    <span className="list-item__title">{g.title}</span>
                    <span className="list-item__meta">
                      <span>{g.result}</span>
                      {g.eco && <span className="mono">{g.eco}</span>}
                    </span>
                  </button>
                  <button type="button" className="icon-btn" aria-label="Delete saved game" onClick={() => handleDeleteSaved(g.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {leftTab === 'import' && (
          <>
            <div className="card">
              <div className="card__title">
                <Database size={13} /> Bulk Import .pgn File
              </div>
              <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                Import any multi-game PGN file (e.g. Lichess broadcasts, TWIC, or your own archive) into your local searchable SQLite library. Duplicates are skipped automatically.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pgn,.txt"
                style={{ display: 'none' }}
                onChange={handleBulkFileImport}
              />
              <button
                type="button"
                className="btn btn--primary"
                disabled={importingFile}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} /> {importingFile ? 'Importing…' : 'Choose .pgn File'}
              </button>
            </div>

            <div className="card">
              <div className="card__title">
                <FileText size={13} /> Paste PGN / Book Chapter
              </div>
              <textarea
                className="textarea"
                aria-label="PGN text to import"
                placeholder={'[Event "Study"]\n1. e4 e5 {Open game} 2. Nf3 Nc6 ...'}
                value={pgnText}
                onChange={(e) => setPgnText(e.target.value)}
              />
              <button type="button" className="btn" onClick={handleImport} disabled={!pgnText.trim()}>
                <FileText size={13} /> Open Pasted PGN
              </button>
            </div>

            {studies.length > 0 && (
              <div className="card">
                <div className="card__title">Pasted Chapters ({studies.length})</div>
                {studies.map((s, idx) => (
                  <button
                    key={`${s.title}-${idx}`}
                    type="button"
                    className={`list-item ${activeStudy === s ? 'is-active' : ''}`}
                    onClick={() => {
                      setActiveLibraryId(null);
                      openStudy(s);
                    }}
                  >
                    <span className="list-item__title">{s.title}</span>
                    <span className="list-item__meta">
                      {s.eco && <span className="badge badge--accent mono">{s.eco}</span>}
                      <span>{s.moves.length} plies</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </aside>

      {/* Center: Study Board + EvalBar */}
      <main className={`stage ${mobileTab !== 'board' ? 'is-mobile-hidden' : ''}`}>
        {pos && activeStudy ? (
          <div className="match-column">
            {renderStrip(topSide)}
            <div className="board-row">
              <EvalBar
                scoreCp={activeEvalForBar?.cp ?? null}
                mate={activeEvalForBar?.mate ?? null}
                orientation={orientation}
              />
              <Board
                board={pos.board}
                orientation={orientation}
                ply={pos.ply}
                lastMove={pos.last_move}
                checkSquare={pos.check_square}
                legalMoves={[]}
                turn={pos.turn}
                interactive={false}
                arrows={reviewArrows}
                moveBadge={reviewBadge}
                showAnnotations={showAnnotations}
                soundEnabled={false}
              />
            </div>
            {renderStrip(bottomSide)}

            <div className="board-actions">
              <div className="board-actions__group">
                <button type="button" className="icon-btn action-icon" aria-label="First move" disabled={cursor === 0} onClick={() => stepTo(0)}>
                  <ChevronsLeft size={16} />
                </button>
                <button type="button" className="icon-btn action-icon" aria-label="Previous move" disabled={cursor === 0} onClick={() => stepTo(cursor - 1)}>
                  <ChevronLeft size={16} />
                </button>
                <span className="muted mono" style={{ padding: '0 4px', fontSize: 12 }}>
                  {cursor}/{activeStudy.moves.length}
                </span>
                <button type="button" className="icon-btn action-icon" aria-label="Next move" disabled={cursor >= activeStudy.moves.length} onClick={() => stepTo(cursor + 1)}>
                  <ChevronRight size={16} />
                </button>
                <button type="button" className="icon-btn action-icon" aria-label="Last move" disabled={cursor >= activeStudy.moves.length} onClick={() => stepTo(activeStudy.moves.length)}>
                  <ChevronsRight size={16} />
                </button>
              </div>
              <div className="board-actions__group">
                <button type="button" className="icon-btn action-icon" aria-label="Flip board" title="Flip board" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
                  <FlipVertical size={15} />
                </button>
                {onToggleAnnotations && (
                  <button
                    type="button"
                    className={`icon-btn action-icon ${showAnnotations ? 'is-pressed' : ''}`}
                    aria-label={showAnnotations ? 'Hide annotations' : 'Show annotations'}
                    title={showAnnotations ? 'Hide annotations' : 'Show annotations'}
                    onClick={onToggleAnnotations}
                  >
                    {showAnnotations ? <Eye size={15} /> : <EyeOff size={15} />}
                  </button>
                )}
                <button type="button" className="icon-btn action-icon" aria-label="Copy PGN" title="Copy PGN" onClick={handleCopyPgn}>
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    onLoadIntoPlay(
                      activeStudy.initial_fen || null,
                      activeStudy.moves.slice(0, cursor).map((m) => m.uci),
                    )
                  }
                >
                  <Play size={12} /> Play
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="card" style={{ maxWidth: 420, textAlign: 'center', padding: 24 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Game Review & Analysis Report</div>
            <p className="muted" style={{ margin: 0 }}>
              Browse 431 curated 2025 tournament games, import any bulk .pgn archive, or open a saved game to run Stockfish move classification, accuracy scoring, critical moments, and evaluation graphs.
            </p>
            <button type="button" className="btn btn--primary" onClick={() => setMobileTab('library')}>
              Browse Games Library
            </button>
          </div>
        )}
      </main>

      {/* Right: Analysis Report, Current Move & Classified Move List */}
      <aside className={`panel ${mobileTab !== 'report' ? 'is-mobile-hidden' : ''}`}>
        {activeStudy && (
          <div className="card">
            <div className="row-between">
              <div style={{ minWidth: 0 }}>
                <div className="opening-name">{activeStudy.title}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {activeStudy.white} vs {activeStudy.black} · {activeStudy.result}
                </div>
              </div>
              {reviewing ? (
                <button type="button" className="btn btn--sm" onClick={handleCancelReview}>
                  <Square size={12} /> Stop
                </button>
              ) : (
                <button type="button" className="btn btn--sm btn--primary" onClick={handleRunReview}>
                  <BarChart3 size={13} /> Run Review
                </button>
              )}
            </div>
            {reviewing && (
              <div className="review-progress">
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${reviewProgress.total ? (reviewProgress.done / reviewProgress.total) * 100 : 0}%` }}
                  />
                </div>
                <span className="muted mono" style={{ fontSize: 11.5 }}>
                  Analyzing {reviewProgress.done}/{reviewProgress.total}
                </span>
              </div>
            )}
          </div>
        )}

        {activeStudy && (
          <div className="seg-tabs" role="tablist" aria-label="Review panel tabs">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'report'}
              className={`seg-tab ${rightTab === 'report' ? 'is-active' : ''}`}
              onClick={() => setRightTab('report')}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'moves'}
              className={`seg-tab ${rightTab === 'moves' ? 'is-active' : ''}`}
              onClick={() => setRightTab('moves')}
            >
              Moves ({activeStudy.moves.length})
            </button>
          </div>
        )}

        {activeStudy && rightTab === 'report' && summary && (
          <>
            {/* Accuracy & Opening Overview */}
            <div className="card">
              <div className="card__header">
                <span className="card__title">
                  <BarChart3 size={13} /> Accuracy Report
                </span>
                {summary.opening && <span className="badge badge--accent mono">{summary.opening.eco}</span>}
              </div>

              <div className="accuracy-grid">
                <div className="accuracy-box">
                  <span className="accuracy-box__side">
                    <span className="player-strip__side-swatch is-w" />
                    White
                  </span>
                  <span className="accuracy-box__val mono">
                    {summary.whiteAccuracy !== null ? `${summary.whiteAccuracy.toFixed(1)}%` : '—'}
                  </span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {summary.whiteAnalyzed > 0 ? `${summary.whiteAnalyzed} moves` : 'Not analyzed'}
                  </span>
                </div>
                <div className="accuracy-box">
                  <span className="accuracy-box__side">
                    <span className="player-strip__side-swatch is-b" />
                    Black
                  </span>
                  <span className="accuracy-box__val mono">
                    {summary.blackAccuracy !== null ? `${summary.blackAccuracy.toFixed(1)}%` : '—'}
                  </span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {summary.blackAnalyzed > 0 ? `${summary.blackAnalyzed} moves` : 'Not analyzed'}
                  </span>
                </div>
              </div>

              {summary.opening && (
                <div className="opening-summary">
                  <span style={{ fontWeight: 600 }}>{summary.opening.name}</span>
                  <span className="muted mono">{summary.bookPlies} book plies</span>
                </div>
              )}

              {/* Clickable Evaluation / Move-Quality Graph */}
              {graphPoints.length >= 2 && (
                <div className="review-graph" aria-label="Game evaluation and move quality graph">
                  <svg viewBox="-4 -2 108 48" preserveAspectRatio="none" className="sparkline-svg">
                    <line x1="-4" y1="22" x2="104" y2="22" stroke="var(--border-strong)" strokeWidth="0.6" strokeDasharray="2 2" />
                    <path
                      d={
                        graphPoints
                          .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
                          .join(' ') +
                        ` L ${graphPoints[graphPoints.length - 1].x.toFixed(2)} 22 L ${graphPoints[0].x.toFixed(2)} 22 Z`
                      }
                      fill="var(--ink)"
                      fillOpacity="0.14"
                    />
                    <path
                      d={graphPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ')}
                      fill="none"
                      stroke="var(--ink)"
                      strokeWidth="1.4"
                      strokeLinejoin="round"
                    />
                    {graphPoints.map((p) => {
                      const isMarker =
                        p.cls === 'brilliant' ||
                        p.cls === 'great' ||
                        p.cls === 'mistake' ||
                        p.cls === 'missed_win' ||
                        p.cls === 'blunder';
                      if (!isMarker && p.ply !== cursor) return null;
                      return (
                        <circle
                          key={`g-${p.ply}`}
                          cx={p.x}
                          cy={p.y}
                          r={p.ply === cursor ? 2.9 : 2.1}
                          fill={p.ply === cursor ? 'var(--ink)' : p.cls ? CLASSIFICATION_META[p.cls].colorVar : 'var(--ink)'}
                          style={{ cursor: 'pointer' }}
                          onClick={() => stepTo(p.ply)}
                        >
                          <title>{`Ply ${p.ply}: ${p.cpLabel}`}</title>
                        </circle>
                      );
                    })}
                  </svg>
                </div>
              )}

              {/* Full Classification Breakdown */}
              <div className="cls-breakdown">
                {summary.totalAnalyzed > 0 && (
                  <div className="cls-row cls-row--head" aria-hidden="true">
                    <span>Classification</span>
                    <span className="mono cls-row__num">W</span>
                    <span className="mono cls-row__num">B</span>
                  </div>
                )}
                {CLASSIFICATION_ORDER.map((cls) => {
                  const wc = summary.counts.w[cls];
                  const bc = summary.counts.b[cls];
                  if (summary.totalAnalyzed === 0 && wc === 0 && bc === 0) return null;
                  const meta = CLASSIFICATION_META[cls];
                  return (
                    <div key={cls} className="cls-row" title={meta.description}>
                      <span className="cls-row__label">
                        <ClassificationIcon classification={cls} size={15} showTooltip={false} />
                        <span>{meta.label}</span>
                      </span>
                      <span className="mono cls-row__num">{wc}</span>
                      <span className="mono cls-row__num">{bc}</span>
                    </div>
                  );
                })}
              </div>
              {summary.totalAnalyzed === 0 && !reviewing && (
                <div className="muted" style={{ fontSize: 12 }}>
                  Click <strong>Run Review</strong> to analyze every move with Stockfish. No estimates are shown until verified.
                </div>
              )}
            </div>

            {/* Current Move Analysis */}
            <div className="card">
              <div className="card__header">
                <button
                  type="button"
                  className="section-toggle"
                  aria-expanded={openCurrentMove}
                  onClick={() => setOpenCurrentMove((v) => !v)}
                >
                  {openCurrentMove ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <Sparkles size={13} />
                  <span>Current Move</span>
                </button>
                {currentExp && (
                  <span className={`cls-pill is-${currentExp.classification}`}>
                    {CLASSIFICATION_META[currentExp.classification].label}
                  </span>
                )}
              </div>
              {openCurrentMove && (
                <>
                  {currentMove && currentExp ? (
                    <div className={`coach-card is-${currentExp.classification}`}>
                      <div className="coach-card__head">
                        <ClassificationIcon classification={currentExp.classification} size={22} />
                        <div className="coach-card__title-wrap">
                          <span>{currentExp.headline}</span>
                          <span className="coach-card__meta mono">
                            {Math.ceil(cursor / 2)}
                            {cursor % 2 === 1 ? '.' : '...'} {currentMove.san}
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
                      <div className="coach-card__detail">{currentExp.detail}</div>
                      {currentMove.comment && (
                        <div className="pgn-note">{currentMove.comment}</div>
                      )}
                    </div>
                  ) : (
                    <div className="muted">
                      {currentMove?.comment ??
                        'Select a move or run review to inspect the classification and coaching explanation.'}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Engine Recommendation */}
            {(evalBefore || evalAfter) && (
              <div className="card">
                <div className="card__header">
                  <button
                    type="button"
                    className="section-toggle"
                    aria-expanded={openEngineRec}
                    onClick={() => setOpenEngineRec((v) => !v)}
                  >
                    {openEngineRec ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Cpu size={13} />
                    <span>Engine Recommendation</span>
                  </button>
                  {evalAfter?.depth && <span className="badge mono">d{evalAfter.depth}</span>}
                </div>
                {openEngineRec && (
                  <>
                    {evalBefore?.bestSan && currentMove && evalBefore.bestSan !== currentMove.san && (
                      <div className="pv-row">
                        <span className="pv-score">Best</span>
                        <span className="pv-moves">
                          {evalBefore.bestSan} {evalBefore.pvSan?.slice(1, 6).join(' ')}
                        </span>
                      </div>
                    )}
                    {evalAfter?.pvSan && evalAfter.pvSan.length > 0 && (
                      <div className="pv-row">
                        <span className="pv-score">{formatEval(evalAfter.cp, evalAfter.mate)}</span>
                        <span className="pv-moves">{evalAfter.pvSan.slice(0, 7).join(' ')}</span>
                      </div>
                    )}
                    {evalAfter?.altPvSan && evalAfter.altPvSan.length > 0 && (
                      <button
                        type="button"
                        className={`pv-row ${expandedAlt ? 'is-expanded' : ''}`}
                        onClick={() => setExpandedAlt((v) => !v)}
                      >
                        <span className="pv-score">Alt</span>
                        <span className="pv-moves">
                          {expandedAlt ? evalAfter.altPvSan.join(' ') : evalAfter.altPvSan.slice(0, 6).join(' ')}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Critical Moments */}
            {summary.criticalMoments.length > 0 && (
              <div className="card">
                <div className="card__header">
                  <span className="card__title">Critical Moments</span>
                  <span className="muted mono">{summary.criticalMoments.length}</span>
                </div>
                <div className="critical-list">
                  {summary.criticalMoments.map((m) => (
                    <button
                      key={`crit-${m.ply}`}
                      type="button"
                      className={`critical-item ${cursor === m.ply ? 'is-active' : ''}`}
                      onClick={() => stepTo(m.ply)}
                    >
                      <ClassificationIcon classification={m.classification} size={18} showTooltip={false} />
                      <div className="critical-item__body">
                        <span className="critical-item__head">
                          <span className="mono">
                            {m.moveNum}
                            {m.color === 'w' ? '.' : '...'} {m.san}
                          </span>
                          <span className="muted mono" style={{ fontSize: 11 }}>
                            {m.evalBefore} → {m.evalAfter}
                          </span>
                        </span>
                        <span className="critical-item__sub">
                          {CLASSIFICATION_META[m.classification].label}
                          {m.bestSan && m.bestSan !== m.san ? ` · Best: ${m.bestSan}` : ''}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {activeStudy && rightTab === 'moves' && (
          <div className="card">
            {currentMove?.comment && <div className="pgn-note">{currentMove.comment}</div>}
            <div className="moves-grid" style={{ maxHeight: 460 }}>
              {Array.from({ length: Math.ceil(activeStudy.moves.length / 2) }, (_, i) => {
                const wPly = i * 2 + 1;
                const bPly = i * 2 + 2;
                const wm = activeStudy.moves[wPly - 1];
                const bm = activeStudy.moves[bPly - 1];
                const wCls = analysisByPly[wPly]?.classification;
                const bCls = analysisByPly[bPly]?.classification;
                return (
                  <div key={i} style={{ display: 'contents' }}>
                    <span className="move-num">{i + 1}.</span>
                    <button
                      type="button"
                      className={`move-btn ${cursor === wPly ? 'is-active' : ''} ${wCls && wCls !== 'pending' && (wCls === 'blunder' || wCls === 'mistake' || wCls === 'missed_win' || wCls === 'inaccuracy' || wCls === 'brilliant') ? `is-tone-${wCls}` : ''}`}
                      title={wm?.comment ? 'Has annotation comment' : undefined}
                      onClick={() => stepTo(wPly)}
                    >
                      <span className="move-btn__san">
                        {wm?.san}
                        {wm?.comment ? '*' : ''}
                      </span>
                      {wCls && wCls !== 'pending' && <ClassificationIcon classification={wCls} size={14} />}
                    </button>
                    {bm ? (
                      <button
                        type="button"
                        className={`move-btn ${cursor === bPly ? 'is-active' : ''} ${bCls && bCls !== 'pending' && (bCls === 'blunder' || bCls === 'mistake' || bCls === 'missed_win' || bCls === 'inaccuracy' || bCls === 'brilliant') ? `is-tone-${bCls}` : ''}`}
                        title={bm.comment ? 'Has annotation comment' : undefined}
                        onClick={() => stepTo(bPly)}
                      >
                        <span className="move-btn__san">
                          {bm.san}
                          {bm.comment ? '*' : ''}
                        </span>
                        {bCls && bCls !== 'pending' && <ClassificationIcon classification={bCls} size={14} />}
                      </button>
                    ) : (
                      <span className="move-empty" aria-hidden="true" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {!activeStudy && (
          <div className="card">
            <div className="card__title">Annotation</div>
            <div className="muted">Open a study or saved game to inspect moves and run analysis.</div>
          </div>
        )}
      </aside>
    </div>
  );
}
