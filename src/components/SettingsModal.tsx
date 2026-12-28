import { useEffect, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { UpdateCheckResult, UpdateProgressEvent } from '../lib/ipc';
import {
  checkForUpdate,
  installCachedAndroidApk,
  installUpdate,
  restartApp,
} from '../lib/updater';
import { formatBytes } from '../lib/updaterHelpers';

export type BoardTheme = 'classic' | 'wood' | 'slate' | 'sand' | 'olive';
export type ColorMode = 'light' | 'dark';

interface SettingsModalProps {
  stockfishPath: string;
  threads: number;
  hashMb: number;
  boardTheme: BoardTheme;
  colorMode: ColorMode;
  soundEnabled: boolean;
  dbPath: string;
  appVersion: string;
  initialUpdate: UpdateCheckResult | null;
  onUpdateFound: (update: UpdateCheckResult | null) => void;
  onClose: () => void;
  onPreviewColorMode: (mode: ColorMode) => void;
  onPreviewBoardTheme: (theme: BoardTheme) => void;
  onSave: (next: {
    stockfishPath: string;
    threads: number;
    hashMb: number;
    boardTheme: BoardTheme;
    colorMode: ColorMode;
    soundEnabled: boolean;
  }) => Promise<void>;
}

const BOARD_THEMES: { id: BoardTheme; label: string; light: string; dark: string }[] = [
  { id: 'classic', label: 'Classic', light: '#f4f4f5', dark: '#4b4e57' },
  { id: 'wood', label: 'Wood', light: '#f0d9b5', dark: '#b58863' },
  { id: 'slate', label: 'Slate', light: '#d7e1ed', dark: '#4f647d' },
  { id: 'sand', label: 'Sand', light: '#f1e9da', dark: '#a68c6e' },
  { id: 'olive', label: 'Olive', light: '#ebecd0', dark: '#739552' },
];

export function SettingsModal({
  stockfishPath,
  threads,
  hashMb,
  boardTheme,
  colorMode,
  soundEnabled,
  dbPath,
  appVersion,
  initialUpdate,
  onUpdateFound,
  onClose,
  onPreviewColorMode,
  onPreviewBoardTheme,
  onSave,
}: SettingsModalProps) {
  const [pathVal, setPathVal] = useState(stockfishPath);
  const [threadsVal, setThreadsVal] = useState(threads);
  const [hashVal, setHashVal] = useState(hashMb);
  const [themeVal, setThemeVal] = useState<BoardTheme>(boardTheme);
  const [modeVal, setModeVal] = useState<ColorMode>(colorMode);
  const [soundVal, setSoundVal] = useState(soundEnabled);
  const [saving, setSaving] = useState(false);

  // In-app updater state
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(initialUpdate);
  const [updatePhase, setUpdatePhase] = useState<
    'idle' | 'checking' | 'up_to_date' | 'available' | 'downloading' | 'permission' | 'ready_restart' | 'done' | 'error'
  >(initialUpdate?.has_update ? 'available' : 'idle');
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateMessage, setUpdateMessage] = useState<string>(
    initialUpdate?.has_update
      ? `Version v${initialUpdate.latest_version} is ready to install.`
      : '',
  );

  const handleCheckUpdate = async () => {
    setUpdatePhase('checking');
    setUpdateMessage('Checking for updates…');
    setUpdateProgress(null);
    try {
      const res = await checkForUpdate();
      setUpdateInfo(res);
      if (res.has_update) {
        onUpdateFound(res);
        setUpdatePhase('available');
        const sizeLabel = formatBytes(res.asset_size);
        setUpdateMessage(
          sizeLabel
            ? `Version v${res.latest_version} available (${sizeLabel}).`
            : `Version v${res.latest_version} is available.`,
        );
      } else {
        onUpdateFound(null);
        setUpdatePhase('up_to_date');
        setUpdateMessage(`You are on the latest version (v${res.current_version}).`);
      }
    } catch (e) {
      setUpdatePhase('error');
      setUpdateMessage(e instanceof Error ? e.message : 'Could not check for updates.');
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo) return;
    setUpdatePhase('downloading');
    setUpdateMessage('Starting download…');
    try {
      const res = await installUpdate(updateInfo, (ev) => {
        setUpdateProgress(ev);
        setUpdateMessage(ev.message);
      });
      if (res.status === 'permission_required') {
        setUpdatePhase('permission');
        setUpdateMessage(res.message);
      } else if (res.status === 'ready_restart') {
        setUpdatePhase('ready_restart');
        setUpdateMessage(res.message);
      } else {
        setUpdatePhase('done');
        setUpdateMessage(res.message);
      }
    } catch (e) {
      setUpdatePhase('error');
      setUpdateMessage(e instanceof Error ? e.message : 'Update failed.');
    }
  };

  const handleInstallCached = async () => {
    try {
      const res = await installCachedAndroidApk();
      if (res.status === 'permission_required') {
        setUpdatePhase('permission');
      } else {
        setUpdatePhase('done');
      }
      setUpdateMessage(res.message);
    } catch (e) {
      setUpdatePhase('error');
      setUpdateMessage(e instanceof Error ? e.message : 'Could not open installer.');
    }
  };

  const handleRestart = async () => {
    try {
      await restartApp();
    } catch (e) {
      setUpdatePhase('error');
      setUpdateMessage(e instanceof Error ? e.message : 'Could not restart app.');
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onPreviewColorMode(colorMode);
        onPreviewBoardTheme(boardTheme);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [boardTheme, colorMode, onClose, onPreviewBoardTheme, onPreviewColorMode]);

  const handleCancel = () => {
    onPreviewColorMode(colorMode);
    onPreviewBoardTheme(boardTheme);
    onClose();
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        stockfishPath: pathVal.trim(),
        threads: threadsVal,
        hashMb: hashVal,
        boardTheme: themeVal,
        colorMode: modeVal,
        soundEnabled: soundVal,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="modal__handle" aria-hidden="true" />
        <div className="modal__header">
          <h2 className="sheet-title">Settings</h2>
          <button className="icon-btn" aria-label="Close settings" onClick={handleCancel}>
            <X size={16} />
          </button>
        </div>

        <div className="modal__body">
          <div className="setting-section">
            <span className="setting-section__label">Appearance</span>
            <div className="setting-group">
              <div className="setting-row">
                <div>
                  <div className="setting-row__title">Dark Mode</div>
                  <div className="setting-row__desc">Wameedh Sanctuary Night (off = Daylight)</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={modeVal === 'dark'}
                  aria-label="Toggle dark mode"
                  className="toggle-switch"
                  onClick={() => {
                    const next: ColorMode = modeVal === 'dark' ? 'light' : 'dark';
                    setModeVal(next);
                    onPreviewColorMode(next);
                  }}
                />
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-row__title">Sound Effects</div>
                  <div className="setting-row__desc">Piece slides, captures, castling & checks</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={soundVal}
                  aria-label="Toggle sound effects"
                  className="toggle-switch"
                  onClick={() => setSoundVal((v) => !v)}
                />
              </div>
            </div>

            <div className="field">
              <span className="field__label">Board Theme</span>
              <div className="theme-swatch-grid">
                {BOARD_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`theme-swatch ${themeVal === t.id ? 'is-active' : ''}`}
                    aria-pressed={themeVal === t.id}
                    onClick={() => {
                      setThemeVal(t.id);
                      onPreviewBoardTheme(t.id);
                    }}
                  >
                    <span className="mini-board" aria-hidden="true">
                      {Array.from({ length: 16 }, (_, idx) => {
                        const row = Math.floor(idx / 4);
                        const col = idx % 4;
                        return (
                          <span
                            key={idx}
                            style={{ background: (row + col) % 2 === 0 ? t.light : t.dark }}
                          />
                        );
                      })}
                    </span>
                    <span className="theme-swatch__label">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="setting-section">
            <span className="setting-section__label">Engine</span>
            <div className="setting-group">
              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div className="row-between">
                  <span className="setting-row__title">Engine Threads</span>
                  <span className="mono muted">{threadsVal}</span>
                </div>
                <input
                  className="range"
                  type="range"
                  min={1}
                  max={6}
                  value={threadsVal}
                  onChange={(e) => setThreadsVal(Number(e.target.value))}
                />
              </div>

              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div className="row-between">
                  <span className="setting-row__title">Hash Memory</span>
                  <span className="mono muted">{hashVal} MB</span>
                </div>
                <input
                  className="range"
                  type="range"
                  min={16}
                  max={512}
                  step={16}
                  value={hashVal}
                  onChange={(e) => setHashVal(Number(e.target.value))}
                />
              </div>
            </div>

            <label className="field">
              <span className="field__label">Stockfish binary path (blank = auto / built-in)</span>
              <input
                className="input mono"
                value={pathVal}
                onChange={(e) => setPathVal(e.target.value)}
                placeholder="Auto-detect or built-in engine"
              />
            </label>
          </div>

          <div className="setting-section">
            <span className="setting-section__label">App Updates</span>
            <div className="setting-group">
              <div className="setting-row">
                <div>
                  <div className="setting-row__title">Amusnaw</div>
                  <div className="setting-row__desc mono">
                    Installed: v{appVersion || '—'}
                  </div>
                </div>
                {updatePhase === 'available' || (updatePhase === 'error' && updateInfo?.has_update) ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={handleInstallUpdate}
                  >
                    <Download size={13} /> Update
                  </button>
                ) : updatePhase === 'permission' ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={handleInstallCached}
                  >
                    <Download size={13} /> Install Update
                  </button>
                ) : updatePhase === 'ready_restart' ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={handleRestart}
                  >
                    <RotateCcw size={13} /> Restart Now
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn--sm"
                    disabled={updatePhase === 'checking' || updatePhase === 'downloading'}
                    onClick={handleCheckUpdate}
                  >
                    <RefreshCw size={13} /> {updatePhase === 'checking' ? 'Checking…' : 'Check'}
                  </button>
                )}
              </div>

              {(updateMessage || updatePhase === 'downloading') && (
                <div className="update-status">
                  <div className="update-status__row">
                    {updatePhase === 'up_to_date' && <CheckCircle2 size={13} className="update-ok" />}
                    <span className={updatePhase === 'error' ? 'update-err' : 'muted'}>
                      {updateMessage}
                    </span>
                  </div>
                  {updatePhase === 'downloading' && (
                    <div className="progress-track update-progress">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.max(4, updateProgress?.percent ?? 12)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="setting-section">
            <span className="setting-section__label">Storage</span>
            <div className="field">
              <span className="field__label">Local SQLite database</span>
              <div className="muted mono" style={{ wordBreak: 'break-all', fontSize: 12 }}>
                {dbPath}
              </div>
            </div>
          </div>
        </div>

        <div className="modal__footer">
          <button className="btn" onClick={handleCancel}>
            Cancel
          </button>
          <button className="btn btn--primary" disabled={saving} onClick={handleSave}>
            <RefreshCw size={13} /> Save & Restart Engine
          </button>
        </div>
      </div>
    </div>
  );
}
