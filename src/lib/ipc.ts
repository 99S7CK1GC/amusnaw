import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export interface PieceDto {
  role: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  color: 'w' | 'b';
}

export interface LegalMoveDto {
  uci: string;
  from: string;
  to: string;
  promotion: 'q' | 'r' | 'b' | 'n' | null;
  san: string;
}

export interface MoveRecordDto {
  uci: string;
  san: string;
  from: string;
  to: string;
  is_capture: boolean;
  is_castle: boolean;
  is_check: boolean;
  is_promotion: boolean;
  before_fen: string;
  after_fen: string;
}

export interface PositionSnapshot {
  fen: string;
  initial_fen: string;
  turn: 'w' | 'b';
  ply: number;
  total_plies: number;
  board: (PieceDto | null)[];
  last_move: MoveRecordDto | null;
  history: MoveRecordDto[];
  legal_moves: LegalMoveDto[];
  in_check: boolean;
  check_square: string | null;
  status: 'active' | 'checkmate' | 'stalemate' | 'draw';
  winner: 'w' | 'b' | null;
  material_white: number;
  material_black: number;
  captured_by_white: ('p' | 'n' | 'b' | 'r' | 'q' | 'k')[];
  captured_by_black: ('p' | 'n' | 'b' | 'r' | 'q' | 'k')[];
}

export interface EngineInfoEvent {
  epoch: number;
  depth: number;
  multipv: number;
  score_cp: number | null;
  mate: number | null;
  wdl: [number, number, number] | null;
  nodes: number | null;
  nps: number | null;
  pv_uci: string[];
  pv_san: string[];
  fen: string;
}

export interface EngineBestMoveEvent {
  epoch: number;
  uci: string;
  ponder: string | null;
  mode: 'play' | 'analyze';
}

export interface EngineStateEvent {
  status: 'starting' | 'ready' | 'thinking' | 'error';
  engine_name: string | null;
  path: string | null;
  message: string | null;
}

export interface OpeningInfo {
  eco: string;
  name: string;
  pgn: string;
  plies: number;
}

export interface BookContinuation {
  san: string;
  eco: string;
  name: string;
  count: number;
}

export interface MoveExplanation {
  classification:
    | 'brilliant'
    | 'great'
    | 'best'
    | 'excellent'
    | 'good'
    | 'inaccuracy'
    | 'mistake'
    | 'blunder'
    | 'missed_win'
    | 'book'
    | 'pending';
  symbol: string;
  win_prob_before: number;
  win_prob_after: number;
  win_prob_loss: number;
  cp_loss: number | null;
  tags: string[];
  headline: string;
  detail: string;
}

export interface GuideQuiz {
  prompt: string;
  solution: string;
  hint: string;
  explanation: string;
  wrong_feedback?: string | null;
}

export interface GuideSummary {
  id: string;
  category: 'opening' | 'middlegame' | 'endgame';
  title: string;
  level: string;
  summary: string;
  step_count: number;
  quiz_count: number;
}

export interface GuideStep {
  heading: string;
  fen: string;
  body: string;
  arrows: [string, string][];
  highlight: string[];
  quiz?: GuideQuiz | null;
}

export interface GuideDoc {
  id: string;
  category: 'opening' | 'middlegame' | 'endgame';
  title: string;
  level: string;
  summary: string;
  orientation?: 'w' | 'b' | null;
  steps: GuideStep[];
}

export interface Puzzle {
  id: string;
  title: string;
  rating: number;
  themes: string[];
  fen: string;
  solution: string[];
  prompt: string;
}

export interface PuzzleStats {
  attempted: number;
  solved: number;
}

export interface SavedGame {
  id: number;
  title: string;
  white: string;
  black: string;
  result: string;
  eco: string | null;
  pgn: string;
  created_at: string;
}

export interface LibraryGameSummary {
  id: number;
  source: string;
  event: string;
  year: number | null;
  date: string | null;
  white: string;
  black: string;
  white_elo: number | null;
  black_elo: number | null;
  result: string;
  eco: string | null;
  opening: string | null;
  ply_count: number;
}

export interface LibraryGame extends LibraryGameSummary {
  pgn: string;
}

export interface LibrarySourceCount {
  source: string;
  count: number;
}

export interface LibraryQuery {
  search?: string | null;
  eco_group?: string | null;
  source?: string | null;
  result?: string | null;
  page: number;
  page_size: number;
}

export interface LibraryPage {
  items: LibraryGameSummary[];
  total: number;
  page: number;
  page_size: number;
  sources: LibrarySourceCount[];
}

export interface ImportSummary {
  imported: number;
  skipped: number;
  errors: number;
}

export interface PgnStudyMove {
  uci: string;
  san: string;
  comment: string | null;
  after_fen: string;
}

export interface PgnStudy {
  title: string;
  white: string;
  black: string;
  event: string;
  result: string;
  eco: string | null;
  initial_fen: string;
  moves: PgnStudyMove[];
  pgn: string;
}

export interface OllamaStatus {
  available: boolean;
  models: string[];
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  asset_name: string | null;
  asset_url: string | null;
  asset_size: number | null;
  sha256_url: string | null;
  release_url: string;
  notes: string;
  install_kind: string;
}

export interface UpdateProgressEvent {
  stage: string;
  downloaded: number;
  total: number | null;
  percent: number | null;
  message: string;
}

export interface UpdateInstallResult {
  status: string;
  message: string;
  saved_path: string | null;
}

export interface AppBootstrap {
  position: PositionSnapshot;
  opening: OpeningInfo | null;
  continuations: BookContinuation[];
  stockfish_path: string | null;
  db_path: string;
  settings: Record<string, string>;
  puzzle_stats: PuzzleStats;
  puzzle_themes: string[];
  guides: GuideSummary[];
}

export const api = {
  bootstrap: () => invoke<AppBootstrap>('app_bootstrap'),
  engineStart: (path?: string, threads?: number, hashMb?: number) =>
    invoke<string>('engine_start', { path, threads, hashMb }),
  engineStop: () => invoke<void>('engine_stop'),
  engineAnalyze: (fen: string, movesUci: string[], multipv = 2, depth = 18) =>
    invoke<number>('engine_analyze', { fen, movesUci, multipv, depth }),
  engineBestMove: (fen: string, movesUci: string[], elo: number) =>
    invoke<number>('engine_best_move', { fen, movesUci, elo }),
  newGame: (fen?: string) => invoke<PositionSnapshot>('new_game', { fen }),
  playMove: (uci: string) => invoke<PositionSnapshot>('play_move', { uci }),
  navigatePly: (ply: number) => invoke<PositionSnapshot>('navigate_ply', { ply }),
  loadPositionMoves: (initialFen: string | null, movesUci: string[], cursor?: number) =>
    invoke<PositionSnapshot>('load_position_moves', { initialFen, movesUci, cursor }),
  bookLookup: (sanMoves: string[]) =>
    invoke<[OpeningInfo | null, BookContinuation[]]>('book_lookup', { sanMoves }),
  coachExplainMove: (params: {
    afterFen: string;
    moverColor: 'w' | 'b';
    playedSan: string;
    toSq: string;
    isCapture: boolean;
    isCastle: boolean;
    bestSan?: string | null;
    cpBeforeWhite?: number | null;
    cpAfterWhite?: number | null;
    mateBeforeWhite?: number | null;
    mateAfterWhite?: number | null;
    inBook: boolean;
  }) => invoke<MoveExplanation>('coach_explain_move', params),
  fenSnapshot: (fen: string, uci?: string) =>
    invoke<PositionSnapshot>('fen_snapshot', { fen, uci }),
  guideList: () => invoke<GuideSummary[]>('guide_list'),
  guideGet: (id: string) => invoke<GuideDoc>('guide_get', { id }),
  puzzlePick: (theme: string | null, index: number) =>
    invoke<Puzzle>('puzzle_pick', { theme, index }),
  puzzleRecord: (puzzleId: string, solved: boolean) =>
    invoke<PuzzleStats>('puzzle_record', { puzzleId, solved }),
  gameSave: (params: {
    title: string;
    white: string;
    black: string;
    result: string;
    eco: string | null;
    pgn: string;
  }) => invoke<number>('game_save', params),
  gameList: () => invoke<SavedGame[]>('game_list'),
  gameDelete: (id: number) => invoke<void>('game_delete', { id }),
  pgnExport: (white: string, black: string, event: string) =>
    invoke<string>('pgn_export', { white, black, event }),
  pgnImport: (raw: string) => invoke<PgnStudy[]>('pgn_import', { raw }),
  libraryQuery: (query: LibraryQuery) => invoke<LibraryPage>('library_query', { query }),
  libraryGetGame: (id: number) => invoke<LibraryGame>('library_get_game', { id }),
  libraryImportPgn: (source: string, rawPgn: string) =>
    invoke<ImportSummary>('library_import_pgn', { source, rawPgn }),
  libraryDeleteSource: (source: string) =>
    invoke<number>('library_delete_source', { source }),
  setSetting: (key: string, value: string) => invoke<void>('settings_set', { key, value }),
  ollamaStatus: () => invoke<OllamaStatus>('ollama_status'),
  ollamaAsk: (model: string, prompt: string) => invoke<string>('ollama_ask', { model, prompt }),
  appVersion: () => invoke<string>('app_version'),
  updateCheck: () => invoke<UpdateCheckResult>('update_check'),
  updateInstall: (assetUrl: string, assetName: string, sha256Url: string | null) =>
    invoke<UpdateInstallResult>('update_install', { assetUrl, assetName, sha256Url }),
  updateRestart: () => invoke<void>('update_restart'),
  onUpdateProgress: (cb: (ev: UpdateProgressEvent) => void): Promise<UnlistenFn> =>
    listen<UpdateProgressEvent>('updater://progress', (e) => cb(e.payload)),
  onEngineInfo: (cb: (ev: EngineInfoEvent) => void): Promise<UnlistenFn> =>
    listen<EngineInfoEvent>('engine://info', (e) => cb(e.payload)),
  onEngineBestMove: (cb: (ev: EngineBestMoveEvent) => void): Promise<UnlistenFn> =>
    listen<EngineBestMoveEvent>('engine://bestmove', (e) => cb(e.payload)),
  onEngineState: (cb: (ev: EngineStateEvent) => void): Promise<UnlistenFn> =>
    listen<EngineStateEvent>('engine://state', (e) => cb(e.payload)),
};
