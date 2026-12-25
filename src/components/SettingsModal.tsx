import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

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
  { id: 'slate', label: 'Slate', light: '#e2e8f0', dark: '#64748b' },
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
        <div className="row-between">
          <h2 className="sheet-title">Settings</h2>
          <button className="icon-btn" aria-label="Close settings" onClick={handleCancel}>
            <X size={16} />
          </button>
        </div>

        <div className="setting-group">
          <div className="setting-row">
            <div>
              <div className="setting-row__title">Dark Mode</div>
              <div className="setting-row__desc">Switch between crisp light and obsidian dark</div>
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

        <div className="field">
          <span className="field__label">Local SQLite database</span>
          <div className="muted mono" style={{ wordBreak: 'break-all', fontSize: 12 }}>
            {dbPath}
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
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
