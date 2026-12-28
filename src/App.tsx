import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FlipVertical,
  FileSearch,
  Lightbulb,
  Play,
  Plus,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AmusnawMark } from './components/AmusnawMark';
import {
  api,
  type AppBootstrap,
  type BookContinuation,
  type EngineBestMoveEvent,
  type EngineInfoEvent,
  type EngineStateEvent,
  type MoveExplanation,
  type OllamaStatus,
  type OpeningInfo,
  type PositionSnapshot,
  type PuzzleStats,
} from './lib/ipc';
import { computeHumanThinkDelayMs, type Orientation } from './lib/boardMotion';
import type { StoredEval } from './lib/analysis';
import { isSoundEnabled, setSoundEnabled as persistSound } from './lib/sound';
import { Board, type BoardArrow, type MoveBadge } from './components/Board';
import { ClassificationIcon } from './components/ClassificationIcon';
import { EvalBar } from './components/EvalBar';
import { CoachPanel, type BlunderPrompt, type EvalPoint } from './components/CoachPanel';
import { GuidesView } from './components/GuidesView';
import { PuzzleView } from './components/PuzzleView';
import { ReviewView, type ReviewSeed } from './components/ReviewView';
import { SettingsModal, type BoardTheme, type ColorMode } from './components/SettingsModal';
import { MatchSetupSheet, type PlayerSide, type PlayMode } from './components/MatchSetupSheet';
import type { UpdateCheckResult } from './lib/ipc';
import { checkForUpdate, getAppVersion } from './lib/updater';

type ViewMode = 'play' | 'guides' | 'puzzles' | 'review';

const PIECE_GLYPH_MAP: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
};

const VALID_THEMES: BoardTheme[] = ['classic', 'wood', 'slate', 'sand', 'olive'];

function formatTopEval(line: EngineInfoEvent | undefined): string {
  if (!line) return '0.0';
  if (line.mate !== null) return `${line.mate > 0 ? '+' : '-'}M${Math.abs(line.mate)}`;
  if (line.score_cp === null) return '0.0';
  const v = line.score_cp / 100;
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
}

export default function App() {
  const [view, setView] = useState<ViewMode>('play');
  const [boot, setBoot] = useState<AppBootstrap | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [isCompact, setIsCompact] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 900px)').matches : false,
  );

  // Live Play/Analyze game state
  const [pos, setPos] = useState<PositionSnapshot | null>(null);
  const [opening, setOpening] = useState<OpeningInfo | null>(null);
  const [continuations, setContinuations] = useState<BookContinuation[]>([]);
  const [explanation, setExplanation] = useState<MoveExplanation | null>(null);
  const [moveBadge, setMoveBadge] = useState<MoveBadge | null>(null);
  const [blunderPrompt, setBlunderPrompt] = useState<BlunderPrompt | null>(null);
  const [puzzleStats, setPuzzleStats] = useState<PuzzleStats>({ attempted: 0, solved: 0 });
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus>({ available: false, models: [] });
  const [evalHistory, setEvalHistory] = useState<EvalPoint[]>([]);
  const [analysisByPly, setAnalysisByPly] = useState<Record<number, MoveExplanation>>({});
  const [evalByPly, setEvalByPly] = useState<Record<number, StoredEval>>({});
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [reviewSeed, setReviewSeed] = useState<ReviewSeed | null>(null);

  // Settings, sheets & preferences
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);

  useEffect(() => {
    let active = true;
    getAppVersion().then((v) => {
      if (active) setAppVersion(v);
    });
    const timer = window.setTimeout(() => {
      checkForUpdate()
        .then((res) => {
          if (active && res.has_update) setAvailableUpdate(res);
        })
        .catch(() => {});
    }, 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);
  const [matchOpen, setMatchOpen] = useState(false);
  const [coachSheetOpen, setCoachSheetOpen] = useState(false);
  const [stockfishPath, setStockfishPath] = useState('');
  const [threads, setThreads] = useState(2);
  const [hashMb, setHashMb] = useState(128);
  const [boardTheme, setBoardTheme] = useState<BoardTheme>('slate');
  const [colorMode, setColorMode] = useState<ColorMode>('dark');
  const [soundEnabled, setSoundEnabled] = useState(() => isSoundEnabled());

  // Play controls
  const [playMode, setPlayMode] = useState<PlayMode>('engine');
  const [playerSide, setPlayerSide] = useState<PlayerSide>('w');
  const [orientation, setOrientation] = useState<Orientation>('w');
  const [elo, setElo] = useState(1200);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Engine telemetry
  const [engineState, setEngineState] = useState<EngineStateEvent>({
    status: 'starting',
    engine_name: null,
    path: null,
    message: null,
  });
  const [lines, setLines] = useState<EngineInfoEvent[]>([]);
  const [hintArrow, setHintArrow] = useState<BoardArrow[]>([]);
  const [isThinkingPlay, setIsThinkingPlay] = useState(false);

  // Epoch tracking to ignore stale engine info/bestmove events without dropping fast replies
  const activeEpochRef = useRef<number>(0);
  const pendingEpochCallSeqRef = useRef<number>(0);
  const awaitingEpochRef = useRef<boolean>(false);
  const lastKnownEpochRef = useRef<number>(0);
  const earlyInfoByEpochRef = useRef<Map<number, EngineInfoEvent[]>>(new Map());
  const earlyBestMoveByEpochRef = useRef<Map<number, EngineBestMoveEvent>>(new Map());
  const processInfoRef = useRef<(ev: EngineInfoEvent) => void>(() => {});
  const processBestMoveRef = useRef<(ev: EngineBestMoveEvent) => void>(() => {});
  const playTurnGenRef = useRef<number>(0);
  const replyTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const engineThinkStartRef = useRef<number>(0);
  const humanTargetDelayRef = useRef<number>(0);
  const lastInfoByFenRef = useRef<{
    fen: string;
    score_cp: number | null;
    mate: number | null;
    pv_san: string[];
    pv_uci: string[];
    depth: number;
  } | null>(null);
  const lastEvalRef = useRef<{
    fen: string | null;
    cp: number | null;
    mate: number | null;
    bestSan: string | null;
    bestUci: string | null;
  }>({
    fen: null,
    cp: null,
    mate: null,
    bestSan: null,
    bestUci: null,
  });
  const pendingEvalRef = useRef<{
    gen: number;
    afterFen: string;
    ply: number;
    moverColor: 'w' | 'b';
    playedSan: string;
    toSq: string;
    isCapture: boolean;
    isCastle: boolean;
    bestSan: string | null;
    bestUci: string | null;
    cpBeforeWhite: number | null;
    mateBeforeWhite: number | null;
    inBook: boolean;
    startTs: number;
    targetDelayMs: number;
    awaitTeachingAndReply: boolean;
  } | null>(null);
  const blunderPromptRef = useRef<BlunderPrompt | null>(null);
  blunderPromptRef.current = blunderPrompt;
  const posRef = useRef<PositionSnapshot | null>(null);
  posRef.current = pos;
  const playModeRef = useRef<PlayMode>(playMode);
  playModeRef.current = playMode;
  const playerSideRef = useRef<PlayerSide>(playerSide);
  playerSideRef.current = playerSide;
  const eloRef = useRef<number>(elo);
  eloRef.current = elo;
  const viewRef = useRef<ViewMode>(view);
  viewRef.current = view;

  // Responsive viewport detection for native mobile sheets
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setIsCompact(e.matches);
    setIsCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Apply board theme & color mode attributes to <html>
  const applyColorMode = useCallback((mode: ColorMode) => {
    document.documentElement.setAttribute('data-color-mode', mode);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', mode === 'dark' ? '#0d141f' : '#f8fbff');
    const sysUi = (window as unknown as { AmusnawSystemUi?: { setTheme?: (m: string) => void } }).AmusnawSystemUi;
    sysUi?.setTheme?.(mode);
  }, []);

  const applyBoardTheme = useCallback((theme: BoardTheme) => {
    document.documentElement.setAttribute('data-theme', theme);
  }, []);

  useEffect(() => {
    applyBoardTheme(boardTheme);
  }, [applyBoardTheme, boardTheme]);

  useEffect(() => {
    applyColorMode(colorMode);
  }, [applyColorMode, colorMode]);

  const showNotice = useCallback((msg: string) => {
    setSaveNotice(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setSaveNotice(null);
    }, 2600);
  }, []);

  const clearReplyTimer = useCallback(() => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
  }, []);

  const applyMoveExplanation = useCallback((exp: MoveExplanation, ply: number, square: string) => {
    setExplanation(exp);
    setAnalysisByPly((prev) => ({ ...prev, [ply]: exp }));
    setMoveBadge({
      ply,
      square,
      classification: exp.classification,
      symbol: exp.symbol,
      headline: exp.headline,
    });
  }, []);

  const cancelEpochCalls = useCallback(() => {
    pendingEpochCallSeqRef.current += 1;
    awaitingEpochRef.current = false;
    earlyInfoByEpochRef.current.clear();
    earlyBestMoveByEpochRef.current.clear();
  }, []);

  const beginEpochCall = useCallback(() => {
    const seq = ++pendingEpochCallSeqRef.current;
    awaitingEpochRef.current = true;
    return seq;
  }, []);

  const commitEpochCall = useCallback((seq: number, epoch: number): boolean => {
    lastKnownEpochRef.current = Math.max(lastKnownEpochRef.current, epoch);
    if (seq !== pendingEpochCallSeqRef.current) {
      earlyInfoByEpochRef.current.delete(epoch);
      earlyBestMoveByEpochRef.current.delete(epoch);
      return false;
    }
    activeEpochRef.current = epoch;
    awaitingEpochRef.current = false;

    const bufferedInfos = earlyInfoByEpochRef.current.get(epoch);
    const bufferedBest = earlyBestMoveByEpochRef.current.get(epoch);
    for (const k of Array.from(earlyInfoByEpochRef.current.keys())) {
      if (k <= epoch) earlyInfoByEpochRef.current.delete(k);
    }
    for (const k of Array.from(earlyBestMoveByEpochRef.current.keys())) {
      if (k <= epoch) earlyBestMoveByEpochRef.current.delete(k);
    }
    if (bufferedInfos) {
      for (const info of bufferedInfos) {
        if (activeEpochRef.current !== epoch) break;
        processInfoRef.current(info);
      }
    }
    if (bufferedBest && activeEpochRef.current === epoch) {
      processBestMoveRef.current(bufferedBest);
    }
    return true;
  }, []);

  const recordEvalPoint = useCallback((ply: number, scoreCp: number | null, mate: number | null) => {
    const cp = mate !== null ? (mate > 0 ? 600 : -600) : scoreCp;
    if (cp === null) return;
    setEvalHistory((prev) => {
      const next = prev.filter((p) => p.ply !== ply);
      next.push({ ply, cp });
      next.sort((a, b) => a.ply - b.ply);
      return next;
    });
  }, []);

  const startAnalysisFor = useCallback(
    async (snap: PositionSnapshot, depth = 18): Promise<boolean> => {
      if (snap.status !== 'active') return false;
      setLines([]);
      const seq = beginEpochCall();
      try {
        const epoch = await api.engineAnalyze(
          snap.initial_fen,
          snap.history.slice(0, snap.ply).map((m) => m.uci),
          2,
          depth,
        );
        commitEpochCall(seq, epoch);
        return true;
      } catch {
        if (seq === pendingEpochCallSeqRef.current) {
          awaitingEpochRef.current = false;
        }
        return false;
      }
    },
    [beginEpochCall, commitEpochCall],
  );

  const requestEngineReply = useCallback(
    async (snap: PositionSnapshot, startTs?: number, targetDelayMs?: number) => {
      if (snap.status !== 'active') return;
      engineThinkStartRef.current = startTs ?? performance.now();
      humanTargetDelayRef.current =
        targetDelayMs ??
        computeHumanThinkDelayMs({
          ply: snap.ply,
          inBook: false,
          isCapture: !!snap.last_move?.is_capture,
          isCastle: !!snap.last_move?.is_castle,
          legalMoveCount: snap.legal_moves.length,
        });
      setIsThinkingPlay(true);
      const seq = beginEpochCall();
      try {
        const epoch = await api.engineBestMove(
          snap.initial_fen,
          snap.history.slice(0, snap.ply).map((m) => m.uci),
          eloRef.current,
        );
        commitEpochCall(seq, epoch);
      } catch {
        if (seq === pendingEpochCallSeqRef.current) {
          awaitingEpochRef.current = false;
        }
        setIsThinkingPlay(false);
      }
    },
    [beginEpochCall, commitEpochCall],
  );

  const refreshBook = useCallback(async (snap: PositionSnapshot) => {
    const isStandardStart = snap.initial_fen.startsWith(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    );
    if (!isStandardStart) {
      setOpening(null);
      setContinuations([]);
      return false;
    }
    try {
      const sanMoves = snap.history.slice(0, snap.ply).map((m) => m.san);
      const [op, cont] = await api.bookLookup(sanMoves);
      setOpening(op);
      setContinuations(cont);
      return (
        sanMoves.length > 0 &&
        ((op !== null && op.plies === sanMoves.length) || cont.length > 0)
      );
    } catch {
      return false;
    }
  }, []);

  const handleEngineMoveApplied = useCallback(
    async (uci: string, gen: number) => {
      if (
        gen !== playTurnGenRef.current ||
        playModeRef.current !== 'engine' ||
        viewRef.current !== 'play'
      ) {
        setIsThinkingPlay(false);
        return;
      }
      try {
        const next = await api.playMove(uci);
        setPos(next);
        setMoveBadge(null);
        setBlunderPrompt(null);
        setIsThinkingPlay(false);
        setHintArrow([]);
        await refreshBook(next);
        if (next.status === 'active' && viewRef.current === 'play') {
          await startAnalysisFor(next);
        }
      } catch {
        setIsThinkingPlay(false);
      }
    },
    [refreshBook, startAnalysisFor],
  );

  // Bootstrap once on mount + attach Tauri event listeners
  useEffect(() => {
    let mounted = true;
    const unlisteners: (() => void)[] = [];

    const finalizePendingEval = (
      fen: string,
      scoreCp: number | null,
      mate: number | null,
      pvSan: string[],
      pvUci: string[],
    ) => {
      const pending = pendingEvalRef.current;
      if (!pending || pending.afterFen !== fen || pending.gen !== playTurnGenRef.current) return;
      pendingEvalRef.current = null;
      api
        .coachExplainMove({
          afterFen: pending.afterFen,
          moverColor: pending.moverColor,
          playedSan: pending.playedSan,
          toSq: pending.toSq,
          isCapture: pending.isCapture,
          isCastle: pending.isCastle,
          bestSan: pending.bestSan,
          cpBeforeWhite: pending.cpBeforeWhite,
          cpAfterWhite: scoreCp,
          mateBeforeWhite: pending.mateBeforeWhite,
          mateAfterWhite: mate,
          inBook: pending.inBook,
        })
        .then((exp) => {
          if (
            !mounted ||
            pending.gen !== playTurnGenRef.current ||
            posRef.current?.fen !== pending.afterFen
          ) {
            return;
          }
          applyMoveExplanation(exp, pending.ply, pending.toSq);
          if (
            pending.awaitTeachingAndReply &&
            playModeRef.current === 'engine' &&
            viewRef.current === 'play'
          ) {
            const curPos = posRef.current;
            if (!curPos || curPos.status !== 'active') {
              setIsThinkingPlay(false);
              return;
            }
            const missedMate = exp.headline.toLowerCase().includes('missed a forced mate');
            if (exp.classification === 'blunder' || missedMate) {
              setIsThinkingPlay(false);
              setBlunderPrompt({
                afterFen: pending.afterFen,
                playedSan: pending.playedSan,
                headline: missedMate ? 'You missed a forced mate' : "Hold on — that's a blunder",
                reason: exp.detail,
                bestSan: pending.bestSan,
                bestUci: pending.bestUci,
                refutationSan: pvSan.slice(0, 4),
              });
              const refUci = pvUci[0];
              if (refUci && refUci.length >= 4) {
                setHintArrow([
                  {
                    from: refUci.slice(0, 2),
                    to: refUci.slice(2, 4),
                    color: 'rgba(220,38,38,0.92)',
                  },
                ]);
              }
            } else {
              requestEngineReply(curPos, pending.startTs, pending.targetDelayMs);
            }
          }
        })
        .catch(() => {
          if (
            mounted &&
            pending.gen === playTurnGenRef.current &&
            pending.awaitTeachingAndReply &&
            playModeRef.current === 'engine' &&
            viewRef.current === 'play' &&
            posRef.current?.fen === pending.afterFen
          ) {
            requestEngineReply(posRef.current, pending.startTs, pending.targetDelayMs);
          }
        });
    };

    const processEngineInfo = (ev: EngineInfoEvent) => {
      if (!mounted) return;
      setLines((prev) => {
        const filtered = prev.filter((l) => l.multipv !== ev.multipv);
        return [...filtered, ev].sort((a, b) => a.multipv - b.multipv);
      });
      if (posRef.current?.fen === ev.fen && ev.depth >= 8) {
        const targetPly = posRef.current.ply;
        setEvalByPly((prev) => {
          const existing = prev[targetPly] ?? {
            cp: null,
            mate: null,
            bestUci: null,
            bestSan: null,
          };
          if (ev.multipv === 1) {
            return {
              ...prev,
              [targetPly]: {
                ...existing,
                cp: ev.score_cp,
                mate: ev.mate,
                depth: ev.depth,
                bestUci: ev.pv_uci[0] ?? null,
                bestSan: ev.pv_san[0] ?? null,
                pvSan: ev.pv_san,
                pvUci: ev.pv_uci,
              },
            };
          }
          if (ev.multipv === 2) {
            return {
              ...prev,
              [targetPly]: {
                ...existing,
                altUci: ev.pv_uci[0] ?? null,
                altSan: ev.pv_san[0] ?? null,
                altPvSan: ev.pv_san,
                altPvUci: ev.pv_uci,
              },
            };
          }
          return prev;
        });
      }
      if (ev.multipv === 1) {
        lastInfoByFenRef.current = {
          fen: ev.fen,
          score_cp: ev.score_cp,
          mate: ev.mate,
          pv_san: ev.pv_san,
          pv_uci: ev.pv_uci,
          depth: ev.depth,
        };
        if (posRef.current?.fen === ev.fen) {
          lastEvalRef.current = {
            fen: ev.fen,
            cp: ev.score_cp,
            mate: ev.mate,
            bestSan: ev.pv_san[0] ?? null,
            bestUci: ev.pv_uci[0] ?? null,
          };
          if (ev.depth >= 8) {
            recordEvalPoint(posRef.current.ply, ev.score_cp, ev.mate);
          }
        }
        const pending = pendingEvalRef.current;
        if (pending && pending.afterFen === ev.fen && ev.depth >= 11) {
          finalizePendingEval(ev.fen, ev.score_cp, ev.mate, ev.pv_san, ev.pv_uci);
        }
      }
    };

    const processEngineBestMove = (ev: EngineBestMoveEvent) => {
      if (!mounted) return;
      if (ev.mode === 'analyze') {
        const pending = pendingEvalRef.current;
        if (pending && pending.gen === playTurnGenRef.current) {
          const info = lastInfoByFenRef.current;
          if (info && info.fen === pending.afterFen) {
            finalizePendingEval(info.fen, info.score_cp, info.mate, info.pv_san, info.pv_uci);
          } else if (
            pending.awaitTeachingAndReply &&
            playModeRef.current === 'engine' &&
            viewRef.current === 'play' &&
            posRef.current?.fen === pending.afterFen
          ) {
            pendingEvalRef.current = null;
            requestEngineReply(posRef.current, pending.startTs, pending.targetDelayMs);
          }
        }
      } else if (ev.mode === 'play') {
        if (!ev.uci || ev.uci === '(none)') {
          setIsThinkingPlay(false);
          return;
        }
        const elapsed = performance.now() - engineThinkStartRef.current;
        const remainingMs = Math.max(0, humanTargetDelayRef.current - elapsed);
        const gen = playTurnGenRef.current;
        clearReplyTimer();
        if (remainingMs <= 40) {
          handleEngineMoveApplied(ev.uci, gen);
        } else {
          replyTimerRef.current = window.setTimeout(() => {
            replyTimerRef.current = null;
            handleEngineMoveApplied(ev.uci, gen);
          }, remainingMs);
        }
      }
    };

    processInfoRef.current = processEngineInfo;
    processBestMoveRef.current = processEngineBestMove;

    (async () => {
      try {
        const [uState, uInfo, uBest] = await Promise.all([
          api.onEngineState((ev) => mounted && setEngineState(ev)),
          api.onEngineInfo((ev) => {
            if (!mounted) return;
            if (ev.epoch === activeEpochRef.current) {
              processEngineInfo(ev);
            } else if (awaitingEpochRef.current && ev.epoch > lastKnownEpochRef.current) {
              const list = earlyInfoByEpochRef.current.get(ev.epoch) ?? [];
              list.push(ev);
              earlyInfoByEpochRef.current.set(ev.epoch, list);
            }
          }),
          api.onEngineBestMove((ev) => {
            if (!mounted) return;
            if (ev.epoch === activeEpochRef.current) {
              processEngineBestMove(ev);
            } else if (awaitingEpochRef.current && ev.epoch > lastKnownEpochRef.current) {
              earlyBestMoveByEpochRef.current.set(ev.epoch, ev);
            }
          }),
        ]);
        unlisteners.push(uState, uInfo, uBest);

        const data = await api.bootstrap();
        if (!mounted) return;
        setBoot(data);
        setPos(data.position);
        setOpening(data.opening);
        setContinuations(data.continuations);
        setPuzzleStats(data.puzzle_stats);

        const isMobile = /android/i.test(navigator.userAgent) || window.matchMedia('(max-width: 900px)').matches;
        const sfPath = data.settings.stockfish_path ?? data.stockfish_path ?? '';
        const th = Number(data.settings.threads ?? '2') || 2;
        const hm = Number(data.settings.hash_mb ?? (isMobile ? '32' : '128')) || (isMobile ? 32 : 128);
        const bt = data.settings.board_theme as BoardTheme | undefined;
        const cm = data.settings.color_mode as ColorMode | undefined;
        setStockfishPath(sfPath);
        setThreads(th);
        setHashMb(hm);
        if (bt && VALID_THEMES.includes(bt)) setBoardTheme(bt);
        if (cm === 'light' || cm === 'dark') setColorMode(cm);

        api.ollamaStatus().then((st) => mounted && setOllamaStatus(st)).catch(() => {});

        if (sfPath) {
          try {
            await api.engineStart(sfPath, th, hm);
            if (mounted) await startAnalysisFor(data.position);
          } catch (e) {
            if (mounted) {
              setEngineState({
                status: 'error',
                engine_name: null,
                path: sfPath,
                message: String(e),
              });
            }
          }
        } else {
          setEngineState({
            status: 'error',
            engine_name: null,
            path: null,
            message: 'Stockfish binary not found. Set path in Settings.',
          });
        }
      } catch (e) {
        if (mounted) setBootError(String(e));
      }
    })();

    return () => {
      mounted = false;
      clearReplyTimer();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      for (const u of unlisteners) u();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUserMove = useCallback(
    async (uci: string) => {
      const before = posRef.current;
      if (!before || before.status !== 'active' || blunderPromptRef.current) return;
      clearReplyTimer();
      const gen = ++playTurnGenRef.current;
      setBlunderPrompt(null);
      setMoveBadge(null);
      const evalBefore =
        lastEvalRef.current.fen === before.fen
          ? { ...lastEvalRef.current }
          : { fen: null, cp: null, mate: null, bestSan: null, bestUci: null };
      const startTs = performance.now();

      try {
        const next = await api.playMove(uci);
        setPos(next);
        setHintArrow([]);

        const inBook = await refreshBook(next);
        const mv = next.last_move;
        const targetDelayMs = computeHumanThinkDelayMs({
          ply: next.ply,
          inBook,
          isCapture: !!mv?.is_capture,
          isCastle: !!mv?.is_castle,
          legalMoveCount: next.legal_moves.length,
        });
        const engineToMove =
          next.status === 'active' &&
          playModeRef.current === 'engine' &&
          next.turn !== playerSideRef.current;
        const canGradeLater = !inBook && next.status === 'active';

        if (mv) {
          pendingEvalRef.current = canGradeLater
            ? {
                gen,
                afterFen: next.fen,
                ply: next.ply,
                moverColor: before.turn,
                playedSan: mv.san,
                toSq: mv.to,
                isCapture: mv.is_capture,
                isCastle: mv.is_castle,
                bestSan: evalBefore.bestSan,
                bestUci: evalBefore.bestUci,
                cpBeforeWhite: evalBefore.cp,
                mateBeforeWhite: evalBefore.mate,
                inBook,
                startTs,
                targetDelayMs,
                awaitTeachingAndReply: engineToMove,
              }
            : null;
          try {
            const exp = await api.coachExplainMove({
              afterFen: next.fen,
              moverColor: before.turn,
              playedSan: mv.san,
              toSq: mv.to,
              isCapture: mv.is_capture,
              isCastle: mv.is_castle,
              bestSan: evalBefore.bestSan,
              cpBeforeWhite: evalBefore.cp,
              cpAfterWhite: null,
              mateBeforeWhite: evalBefore.mate,
              mateAfterWhite: null,
              inBook,
            });
            applyMoveExplanation(exp, next.ply, mv.to);
          } catch {
            // non-fatal
          }
        } else {
          pendingEvalRef.current = null;
        }

        if (next.status === 'active') {
          if (engineToMove && canGradeLater) {
            setIsThinkingPlay(true);
            const started = await startAnalysisFor(next, 12);
            if (!started) {
              pendingEvalRef.current = null;
              setIsThinkingPlay(false);
            }
          } else if (engineToMove) {
            await requestEngineReply(next, startTs, targetDelayMs);
          } else {
            await startAnalysisFor(next);
          }
        }
      } catch {
        // invalid move ignored
      }
    },
    [applyMoveExplanation, clearReplyTimer, refreshBook, requestEngineReply, startAnalysisFor],
  );

  const handleNewGame = useCallback(
    async (fen?: string, nextSide?: PlayerSide, nextMode?: PlayMode, nextElo?: number) => {
      clearReplyTimer();
      cancelEpochCalls();
      playTurnGenRef.current += 1;
      const mode = nextMode ?? playModeRef.current;
      const side = nextSide ?? playerSideRef.current;
      if (nextElo !== undefined) {
        setElo(nextElo);
        eloRef.current = nextElo;
      }
      setPlayMode(mode);
      playModeRef.current = mode;
      setPlayerSide(side);
      playerSideRef.current = side;
      setOrientation(side);
      setExplanation(null);
      setMoveBadge(null);
      setBlunderPrompt(null);
      setEvalHistory([]);
      setAnalysisByPly({});
      setEvalByPly({});
      pendingEvalRef.current = null;
      setHintArrow([]);
      setIsThinkingPlay(false);
      await api.engineStop().catch(() => {});

      const snap = await api.newGame(fen);
      setPos(snap);
      await refreshBook(snap);

      if (mode === 'engine' && snap.turn !== side) {
        await requestEngineReply(snap);
      } else {
        await startAnalysisFor(snap);
      }
    },
    [cancelEpochCalls, clearReplyTimer, refreshBook, requestEngineReply, startAnalysisFor],
  );

  const analysisByPlyRef = useRef(analysisByPly);
  analysisByPlyRef.current = analysisByPly;

  const handleNavigatePly = useCallback(
    async (targetPly: number) => {
      clearReplyTimer();
      cancelEpochCalls();
      playTurnGenRef.current += 1;
      setBlunderPrompt(null);
      const snap = await api.navigatePly(targetPly);
      setPos(snap);
      const storedExp = targetPly > 0 ? analysisByPlyRef.current[targetPly] ?? null : null;
      setExplanation(storedExp);
      if (storedExp && snap.last_move) {
        setMoveBadge({
          ply: targetPly,
          square: snap.last_move.to,
          classification: storedExp.classification,
          symbol: storedExp.symbol,
          headline: storedExp.headline,
        });
      } else {
        setMoveBadge(null);
      }
      if (pendingEvalRef.current && pendingEvalRef.current.afterFen !== snap.fen) {
        pendingEvalRef.current = null;
      }
      setHintArrow([]);
      setIsThinkingPlay(false);
      await refreshBook(snap);
      if (snap.status === 'active' && viewRef.current === 'play') {
        await startAnalysisFor(snap);
      } else {
        await api.engineStop().catch(() => {});
      }
    },
    [cancelEpochCalls, clearReplyTimer, refreshBook, startAnalysisFor],
  );

  // Keyboard navigation in Play view (ArrowLeft / ArrowRight / Home / End)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewRef.current !== 'play' || settingsOpen || matchOpen || coachSheetOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      const cur = posRef.current;
      if (!cur) return;
      if (e.key === 'ArrowLeft' && cur.ply > 0) {
        e.preventDefault();
        handleNavigatePly(cur.ply - 1);
      } else if (e.key === 'ArrowRight' && cur.ply < cur.total_plies) {
        e.preventDefault();
        handleNavigatePly(cur.ply + 1);
      } else if (e.key === 'Home' && cur.ply > 0) {
        e.preventDefault();
        handleNavigatePly(0);
      } else if (e.key === 'End' && cur.ply < cur.total_plies) {
        e.preventDefault();
        handleNavigatePly(cur.total_plies);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [coachSheetOpen, handleNavigatePly, matchOpen, settingsOpen]);

  const handleTakeBackBlunder = useCallback(async () => {
    const prompt = blunderPromptRef.current;
    const cur = posRef.current;
    clearReplyTimer();
    playTurnGenRef.current += 1;
    pendingEvalRef.current = null;
    setBlunderPrompt(null);
    setMoveBadge(null);
    if (!cur || cur.ply === 0) return;
    await handleNavigatePly(Math.max(0, cur.ply - 1));
    if (prompt?.bestUci && prompt.bestUci.length >= 4) {
      setHintArrow([
        {
          from: prompt.bestUci.slice(0, 2),
          to: prompt.bestUci.slice(2, 4),
          color: 'rgba(22,163,74,0.92)',
        },
      ]);
    }
  }, [clearReplyTimer, handleNavigatePly]);

  const handleContinueBlunder = useCallback(async () => {
    const cur = posRef.current;
    setBlunderPrompt(null);
    setHintArrow([]);
    if (
      cur &&
      cur.status === 'active' &&
      playModeRef.current === 'engine' &&
      cur.turn !== playerSideRef.current
    ) {
      await requestEngineReply(cur, performance.now(), 550);
    }
  }, [requestEngineReply]);

  const handleUndo = useCallback(() => {
    if (!pos || pos.ply === 0) return;
    const stepBack = playMode === 'engine' && pos.turn === playerSide && pos.ply >= 2 ? 2 : 1;
    handleNavigatePly(Math.max(0, pos.ply - stepBack));
  }, [pos, playMode, playerSide, handleNavigatePly]);

  const handleHint = useCallback(() => {
    const best = lines[0]?.pv_uci[0];
    if (!best || best.length < 4) return;
    setHintArrow([{ from: best.slice(0, 2), to: best.slice(2, 4), color: 'rgba(245,158,11,0.94)' }]);
  }, [lines]);

  const handlePlayContinuation = useCallback(
    (san: string) => {
      const match = pos?.legal_moves.find((m) => m.san === san);
      if (match) handleUserMove(match.uci);
    },
    [pos, handleUserMove],
  );

  const handleSaveGame = useCallback(async () => {
    if (!pos || pos.history.length === 0) return;
    const white = playMode === 'engine' ? (playerSide === 'w' ? 'You' : `Stockfish (${elo})`) : 'White';
    const black = playMode === 'engine' ? (playerSide === 'b' ? 'You' : `Stockfish (${elo})`) : 'Black';
    const result =
      pos.status === 'checkmate'
        ? pos.winner === 'w'
          ? '1-0'
          : '0-1'
        : pos.status === 'stalemate' || pos.status === 'draw'
          ? '1/2-1/2'
          : '*';
    const pgn = await api.pgnExport(white, black, 'Amusnaw Session');
    const title = opening ? opening.name : `${white} vs ${black}`;
    await api.gameSave({ title, white, black, result, eco: opening?.eco ?? null, pgn });
    showNotice('Saved to local library');
  }, [pos, playMode, playerSide, elo, opening, showNotice]);

  const handlePlayFromGuide = useCallback(
    async (fen: string) => {
      setView('play');
      await handleNewGame(fen, fen.split(' ')[1] === 'b' ? 'b' : 'w', 'analyze');
    },
    [handleNewGame],
  );

  const handleLoadFromReview = useCallback(
    async (initialFen: string | null, movesUci: string[]) => {
      clearReplyTimer();
      cancelEpochCalls();
      playTurnGenRef.current += 1;
      pendingEvalRef.current = null;
      setBlunderPrompt(null);
      setMoveBadge(null);
      setEvalHistory([]);
      setAnalysisByPly({});
      setEvalByPly({});
      setHintArrow([]);
      setIsThinkingPlay(false);
      setPlayMode('analyze');
      setView('play');
      const snap = await api.loadPositionMoves(initialFen, movesUci, movesUci.length);
      setPos(snap);
      setOrientation('w');
      await refreshBook(snap);
      await startAnalysisFor(snap);
    },
    [cancelEpochCalls, clearReplyTimer, refreshBook, startAnalysisFor],
  );

  const handleSwitchView = useCallback(
    async (next: ViewMode) => {
      clearReplyTimer();
      cancelEpochCalls();
      playTurnGenRef.current += 1;
      pendingEvalRef.current = null;
      setBlunderPrompt(null);
      setCoachSheetOpen(false);
      setView(next);
      if (next !== 'play') {
        setIsThinkingPlay(false);
        await api.engineStop().catch(() => {});
      } else if (posRef.current) {
        const snap = await api.loadPositionMoves(
          posRef.current.initial_fen,
          posRef.current.history.map((m) => m.uci),
          posRef.current.ply,
        );
        setPos(snap);
        if (snap.status === 'active') {
          if (playModeRef.current === 'engine' && snap.turn !== playerSideRef.current) {
            await requestEngineReply(snap);
          } else {
            await startAnalysisFor(snap);
          }
        }
      }
    },
    [cancelEpochCalls, clearReplyTimer, requestEngineReply, startAnalysisFor],
  );

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    persistSound(next);
  };

  const handleSaveSettings = async (next: {
    stockfishPath: string;
    threads: number;
    hashMb: number;
    boardTheme: BoardTheme;
    colorMode: ColorMode;
    soundEnabled: boolean;
  }) => {
    setStockfishPath(next.stockfishPath);
    setThreads(next.threads);
    setHashMb(next.hashMb);
    setBoardTheme(next.boardTheme);
    setColorMode(next.colorMode);
    setSoundEnabled(next.soundEnabled);
    persistSound(next.soundEnabled);

    await Promise.all([
      api.setSetting('stockfish_path', next.stockfishPath),
      api.setSetting('threads', String(next.threads)),
      api.setSetting('hash_mb', String(next.hashMb)),
      api.setSetting('board_theme', next.boardTheme),
      api.setSetting('color_mode', next.colorMode),
    ]);

    if (next.stockfishPath || stockfishPath) {
      await api.engineStart(next.stockfishPath || undefined, next.threads, next.hashMb);
      if (view === 'play' && pos) {
        await startAnalysisFor(pos);
      }
    }
    showNotice('Settings saved');
  };

  const handleOpenCurrentInReview = useCallback(async () => {
    const cur = posRef.current;
    if (!cur || cur.history.length === 0) return;
    const white = playMode === 'engine' ? (playerSide === 'w' ? 'You' : `Stockfish (${elo})`) : 'White';
    const black = playMode === 'engine' ? (playerSide === 'b' ? 'You' : `Stockfish (${elo})`) : 'Black';
    const result =
      cur.status === 'checkmate'
        ? cur.winner === 'w'
          ? '1-0'
          : '0-1'
        : cur.status === 'stalemate' || cur.status === 'draw'
          ? '1/2-1/2'
          : '*';
    const pgn = await api.pgnExport(white, black, 'Amusnaw Session').catch(() => '');
    setReviewSeed({
      id: Date.now(),
      study: {
        title: opening ? opening.name : `${white} vs ${black}`,
        white,
        black,
        event: 'Amusnaw Session',
        result,
        eco: opening?.eco ?? null,
        initial_fen: cur.initial_fen,
        moves: cur.history.map((m) => ({
          uci: m.uci,
          san: m.san,
          comment: null,
          after_fen: m.after_fen,
        })),
        pgn,
      },
      analysisByPly: { ...analysisByPlyRef.current },
      evalByPly: { ...evalByPly },
      opening,
    });
    await handleSwitchView('review');
  }, [elo, evalByPly, handleSwitchView, opening, playMode, playerSide]);

  const topLine = lines[0];
  const boardArrows = useMemo(() => {
    const list: BoardArrow[] = [...hintArrow];
    if (pos && showAnnotations && hintArrow.length === 0) {
      const curExp = analysisByPly[pos.ply];
      const beforeEval = pos.ply > 0 ? evalByPly[pos.ply - 1] : undefined;
      const playedUci = pos.last_move?.uci;
      if (
        curExp &&
        (curExp.classification === 'inaccuracy' ||
          curExp.classification === 'mistake' ||
          curExp.classification === 'blunder' ||
          curExp.classification === 'missed_win') &&
        beforeEval?.bestUci &&
        beforeEval.bestUci.length >= 4 &&
        beforeEval.bestUci !== playedUci
      ) {
        list.push({
          from: beforeEval.bestUci.slice(0, 2),
          to: beforeEval.bestUci.slice(2, 4),
          color: 'rgba(22,163,74,0.92)',
        });
      } else if (playMode === 'analyze' && lines[0]?.pv_uci[0] && lines[0].pv_uci[0].length >= 4) {
        const u1 = lines[0].pv_uci[0];
        list.push({ from: u1.slice(0, 2), to: u1.slice(2, 4), color: 'rgba(22,163,74,0.88)' });
        const u2 = lines[1]?.pv_uci[0];
        if (u2 && u2.length >= 4 && u2 !== u1) {
          list.push({ from: u2.slice(0, 2), to: u2.slice(2, 4), secondary: true });
        }
      }
    }
    return list;
  }, [analysisByPly, evalByPly, hintArrow, lines, playMode, pos, showAnnotations]);
  const canMoveColor =
    blunderPrompt !== null
      ? 'none'
      : playMode === 'analyze'
        ? 'both'
        : isThinkingPlay
          ? 'none'
          : playerSide;

  const statusText = useMemo(() => {
    if (!pos) return null;
    if (pos.status === 'checkmate') return `Checkmate — ${pos.winner === 'w' ? 'White' : 'Black'} wins`;
    if (pos.status === 'stalemate') return 'Stalemate — Draw';
    if (pos.status === 'draw') return 'Draw';
    return null;
  }, [pos]);

  const topSide: 'w' | 'b' = orientation === 'w' ? 'b' : 'w';
  const bottomSide: 'w' | 'b' = orientation;

  const engineLabel =
    engineState.status === 'ready'
      ? engineState.engine_name ?? 'Stockfish ready'
      : engineState.status === 'thinking'
        ? 'Analyzing'
        : engineState.status === 'starting'
          ? 'Starting'
          : 'Engine error';

  const renderStrip = (side: 'w' | 'b') => {
    const isHuman = playMode === 'analyze' || side === playerSide;
    const sideLabel = side === 'w' ? 'White' : 'Black';
    const label = isHuman ? (playMode === 'analyze' ? sideLabel : 'You') : 'Stockfish 19';
    const caps = pos ? (side === 'w' ? pos.captured_by_white : pos.captured_by_black) : [];
    const diff = pos
      ? side === 'w'
        ? pos.material_white - pos.material_black
        : pos.material_black - pos.material_white
      : 0;
    const isTurn = pos?.turn === side && pos.status === 'active';
    const showThinking = !isHuman && isThinkingPlay;

    return (
      <div className="player-strip">
        <div className="player-strip__left">
          <span className={`player-strip__side-swatch is-${side}`} aria-hidden="true" />
          <span className="player-strip__name">{label}</span>
          {!isHuman && <span className="player-strip__meta mono">{elo}</span>}
          <span className="player-strip__turn-slot">
            {showThinking ? (
              <span className="turn-chip">Think…</span>
            ) : isTurn ? (
              <span className="turn-chip turn-chip--quiet">Turn</span>
            ) : null}
          </span>
        </div>
        <div className="player-strip__right">
          {caps.length > 0 && (
            <span className="player-strip__caps" aria-label={`Captured ${caps.length} pieces`}>
              {caps.map((c) => PIECE_GLYPH_MAP[c] ?? '').join('')}
            </span>
          )}
          {diff > 0 && <span className="player-strip__diff mono">+{diff}</span>}
        </div>
      </div>
    );
  };

  if (bootError) {
    return (
      <div style={{ padding: 32, maxWidth: 520 }}>
        <h2>Amusnaw failed to initialize</h2>
        <div className="status-banner is-error">{bootError}</div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Desktop Slim Left Navigation Rail */}
      <aside className="nav-rail" aria-label="Primary navigation">
        <div className="nav-rail__top">
          <div className="brand">
            <div className="brand__mark">
              <AmusnawMark size={20} />
            </div>
            <div className="brand__word">
              <span className="brand__name">Amusnaw</span>
              <span className="brand__sub">Local coach</span>
            </div>
          </div>

          <nav className="rail-nav" aria-label="Workspace views">
            <button className={`rail-tab ${view === 'play' ? 'is-active' : ''}`} onClick={() => handleSwitchView('play')}>
              <Play size={16} /> Play
            </button>
            <button className={`rail-tab ${view === 'guides' ? 'is-active' : ''}`} onClick={() => handleSwitchView('guides')}>
              <BookOpen size={16} /> Guides
            </button>
            <button className={`rail-tab ${view === 'puzzles' ? 'is-active' : ''}`} onClick={() => handleSwitchView('puzzles')}>
              <Trophy size={16} /> Puzzles
            </button>
            <button className={`rail-tab ${view === 'review' ? 'is-active' : ''}`} onClick={() => handleSwitchView('review')}>
              <FileSearch size={16} /> Review
            </button>
          </nav>
        </div>

        <div className="nav-rail__bottom">
          <div className="engine-status" title={engineState.message ?? engineState.path ?? 'Stockfish status'}>
            <span className={`engine-dot is-${engineState.status}`} />
            <span>{engineLabel}</span>
          </div>
          <div className="rail-utils">
            <button className="icon-btn" style={{ width: '100%' }} title="Flip board" aria-label="Flip board" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
              <FlipVertical size={15} />
            </button>
            <button className="icon-btn" style={{ width: '100%' }} title={soundEnabled ? 'Mute audio' : 'Unmute audio'} aria-label="Toggle sound" onClick={handleToggleSound}>
              {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button className="icon-btn has-update-anchor" style={{ width: '100%' }} title={availableUpdate ? `Update available (v${availableUpdate.latest_version})` : 'Settings'} aria-label="Open settings" onClick={() => setSettingsOpen(true)}>
              <Settings size={15} />
              {availableUpdate && <span className="update-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Native Top Header */}
      <header className="mobile-header">
        <div className="mobile-header__brand">
          <div className="brand__mark" style={{ width: 26, height: 26 }}>
            <AmusnawMark size={17} />
          </div>
          <span className="mobile-header__title">Amusnaw</span>
          <span className={`engine-dot is-${engineState.status}`} title={engineLabel} />
        </div>
        <div className="mobile-header__actions">
          <button className="icon-btn" aria-label="Flip board" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
            <FlipVertical size={15} />
          </button>
          <button className="icon-btn" aria-label="Toggle sound" onClick={handleToggleSound}>
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>
          <button className="icon-btn has-update-anchor" aria-label="Open settings" onClick={() => setSettingsOpen(true)}>
            <Settings size={15} />
            {availableUpdate && <span className="update-dot" aria-hidden="true" />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="app-main">
        {(saveNotice || statusText) && (
          <div className="stage-toast" role="status">
            {saveNotice ?? statusText}
          </div>
        )}

        {view === 'play' && pos && (
          <div className="workspace workspace--play">
            <main className="stage">
              <div className="match-column">
                {renderStrip(topSide)}

                <div className="board-row">
                  <EvalBar scoreCp={topLine?.score_cp ?? null} mate={topLine?.mate ?? null} orientation={orientation} />
                  <Board
                    board={pos.board}
                    orientation={orientation}
                    ply={pos.ply}
                    lastMove={pos.last_move}
                    checkSquare={pos.check_square}
                    legalMoves={pos.legal_moves}
                    turn={pos.turn}
                    canMoveColor={canMoveColor}
                    arrows={boardArrows}
                    moveBadge={moveBadge}
                    showAnnotations={showAnnotations}
                    onMove={handleUserMove}
                    soundEnabled={soundEnabled}
                    isCheck={pos.in_check}
                  />
                </div>

                {renderStrip(bottomSide)}

                {/* Compact 1-line Mobile Coach Strip (tap opens Analysis Bottom Sheet) */}
                <button
                  type="button"
                  className="mobile-coach-strip"
                  onClick={() => setCoachSheetOpen(true)}
                >
                  <div className="mobile-coach-strip__left">
                    {explanation ? (
                      <ClassificationIcon classification={explanation.classification} size={22} showTooltip={false} />
                    ) : (
                      <ChevronUp size={16} />
                    )}
                    <div className="mobile-coach-strip__text">
                      <span className="mobile-coach-strip__head">
                        {explanation ? explanation.headline : opening ? opening.name : 'Coach & Lines'}
                      </span>
                      <span className="mobile-coach-strip__sub">
                        {topLine ? topLine.pv_san.slice(0, 4).join(' ') : 'Tap for analysis & moves'}
                      </span>
                    </div>
                  </div>
                  <span className="mobile-coach-strip__eval">{formatTopEval(topLine)}</span>
                </button>

                {/* Tight Native Action Row */}
                <div className="board-actions">
                  <div className="board-actions__group">
                    <button className="match-trigger" onClick={() => setMatchOpen(true)}>
                      <SlidersHorizontal size={13} />
                      <span className="mono">
                        {playMode === 'engine' ? `SF ${elo} · ${playerSide.toUpperCase()}` : 'Analyze'}
                      </span>
                    </button>
                    <button className="icon-btn action-icon" aria-label="New game" title="New game" onClick={() => handleNewGame()}>
                      <Plus size={16} />
                    </button>
                  </div>

                  <div className="board-actions__group">
                    <button className="icon-btn action-icon" aria-label="Previous move" disabled={pos.ply === 0} onClick={() => handleNavigatePly(Math.max(0, pos.ply - 1))}>
                      <ChevronLeft size={16} />
                    </button>
                    <button className="icon-btn action-icon" aria-label="Next move" disabled={pos.ply >= pos.total_plies} onClick={() => handleNavigatePly(Math.min(pos.total_plies, pos.ply + 1))}>
                      <ChevronRight size={16} />
                    </button>
                    <button className="icon-btn action-icon" aria-label="Undo move" title="Undo" disabled={pos.ply === 0} onClick={handleUndo}>
                      <Undo2 size={15} />
                    </button>
                    <button className="icon-btn action-icon" aria-label="Hint" title="Hint" onClick={handleHint}>
                      <Lightbulb size={15} />
                    </button>
                    <button className="icon-btn action-icon" aria-label="Save game" title="Save game" disabled={pos.history.length === 0} onClick={handleSaveGame}>
                      <Save size={15} />
                    </button>
                  </div>
                </div>
              </div>
            </main>

            <CoachPanel
              opening={opening}
              continuations={continuations}
              explanation={explanation}
              analysisByPly={analysisByPly}
              evalByPly={evalByPly}
              blunderPrompt={isCompact ? null : blunderPrompt}
              onTakeBackBlunder={handleTakeBackBlunder}
              onContinueBlunder={handleContinueBlunder}
              lines={lines}
              evalHistory={evalHistory}
              history={pos.history}
              ply={pos.ply}
              onNavigatePly={handleNavigatePly}
              onHint={handleHint}
              onPlayContinuation={handlePlayContinuation}
              showAnnotations={showAnnotations}
              onToggleAnnotations={() => setShowAnnotations((v) => !v)}
              onOpenReview={handleOpenCurrentInReview}
              ollamaStatus={ollamaStatus}
              onAskOllama={api.ollamaAsk}
            />
          </div>
        )}

        {view === 'guides' && boot && (
          <GuidesView
            guides={boot.guides}
            onPlayFen={handlePlayFromGuide}
            soundEnabled={soundEnabled}
          />
        )}

        {view === 'puzzles' && boot && (
          <PuzzleView
            themes={boot.puzzle_themes}
            stats={puzzleStats}
            onStatsChange={setPuzzleStats}
            soundEnabled={soundEnabled}
          />
        )}

        {view === 'review' && (
          <ReviewView
            onLoadIntoPlay={handleLoadFromReview}
            seed={reviewSeed}
            showAnnotations={showAnnotations}
            onToggleAnnotations={() => setShowAnnotations((v) => !v)}
          />
        )}
      </div>

      {/* Native Mobile Bottom Tab Bar */}
      <nav className="bottom-nav" aria-label="Workspace views">
        <button className={`bottom-tab ${view === 'play' ? 'is-active' : ''}`} onClick={() => handleSwitchView('play')}>
          <Play size={18} />
          <span>Play</span>
        </button>
        <button className={`bottom-tab ${view === 'guides' ? 'is-active' : ''}`} onClick={() => handleSwitchView('guides')}>
          <BookOpen size={18} />
          <span>Guides</span>
        </button>
        <button className={`bottom-tab ${view === 'puzzles' ? 'is-active' : ''}`} onClick={() => handleSwitchView('puzzles')}>
          <Trophy size={18} />
          <span>Puzzles</span>
        </button>
        <button className={`bottom-tab ${view === 'review' ? 'is-active' : ''}`} onClick={() => handleSwitchView('review')}>
          <FileSearch size={18} />
          <span>Review</span>
        </button>
      </nav>

      {/* Mobile Analysis / Moves Bottom Sheet */}
      {isCompact && coachSheetOpen && pos && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCoachSheetOpen(false);
          }}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-label="Analysis and moves">
            <div className="modal__handle" aria-hidden="true" />
            <div className="modal__header">
              <h2 className="sheet-title">Analysis</h2>
              <button className="icon-btn" aria-label="Close analysis" onClick={() => setCoachSheetOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal__body">
              <CoachPanel
                embedded
                opening={opening}
                continuations={continuations}
                explanation={explanation}
                analysisByPly={analysisByPly}
                evalByPly={evalByPly}
                blunderPrompt={null}
                lines={lines}
                evalHistory={evalHistory}
                history={pos.history}
                ply={pos.ply}
                onNavigatePly={(p) => {
                  handleNavigatePly(p);
                  setCoachSheetOpen(false);
                }}
                onHint={() => {
                  handleHint();
                  setCoachSheetOpen(false);
                }}
                onPlayContinuation={(san) => {
                  handlePlayContinuation(san);
                  setCoachSheetOpen(false);
                }}
                showAnnotations={showAnnotations}
                onToggleAnnotations={() => setShowAnnotations((v) => !v)}
                onOpenReview={handleOpenCurrentInReview}
                ollamaStatus={ollamaStatus}
                onAskOllama={api.ollamaAsk}
              />
            </div>
          </div>
        </div>
      )}

      {/* Mobile Overlay Blunder Prompt Sheet (never shifts board!) */}
      {isCompact && blunderPrompt && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal" role="alertdialog" aria-modal="true" aria-label="Blunder detected">
            <div className="modal__handle" aria-hidden="true" />
            <div className="modal__body">
              <div className="blunder-prompt" style={{ border: 0, padding: 0, background: 'transparent' }}>
                <div className="blunder-prompt__head" style={{ fontSize: 16 }}>
                  <span className="coach-card__sym blunder-prompt__sym">??</span>
                  <span>{blunderPrompt.headline}</span>
                </div>
                <div className="coach-card__detail" style={{ fontSize: 13.5, color: 'var(--ink)' }}>
                  {blunderPrompt.reason}
                </div>
                {blunderPrompt.refutationSan.length > 0 && (
                  <div className="blunder-prompt__line mono">
                    Threat: {blunderPrompt.refutationSan.join(' ')}
                  </div>
                )}
              </div>
            </div>
            <div className="modal__footer">
              <button className="btn" onClick={handleContinueBlunder}>
                Continue
              </button>
              <button className="btn btn--primary" onClick={handleTakeBackBlunder}>
                <RotateCcw size={14} /> Take Back
              </button>
            </div>
          </div>
        </div>
      )}

      {matchOpen && (
        <MatchSetupSheet
          playMode={playMode}
          playerSide={playerSide}
          elo={elo}
          onClose={() => setMatchOpen(false)}
          onStart={({ playMode: m, playerSide: s, elo: e }) => handleNewGame(undefined, s, m, e)}
        />
      )}

      {settingsOpen && boot && (
        <SettingsModal
          stockfishPath={stockfishPath}
          threads={threads}
          hashMb={hashMb}
          boardTheme={boardTheme}
          colorMode={colorMode}
          soundEnabled={soundEnabled}
          dbPath={boot.db_path}
          appVersion={appVersion}
          initialUpdate={availableUpdate}
          onUpdateFound={setAvailableUpdate}
          onClose={() => setSettingsOpen(false)}
          onPreviewColorMode={applyColorMode}
          onPreviewBoardTheme={applyBoardTheme}
          onSave={handleSaveSettings}
        />
      )}
    </div>
  );
}
