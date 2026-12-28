import { useEffect, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';

export type PlayMode = 'engine' | 'analyze';
export type PlayerSide = 'w' | 'b';

interface MatchSetupSheetProps {
  playMode: PlayMode;
  playerSide: PlayerSide;
  elo: number;
  onClose: () => void;
  onStart: (next: { playMode: PlayMode; playerSide: PlayerSide; elo: number }) => void;
}

const ELO_TIERS: { label: string; desc: string; elo: number; blocks: number }[] = [
  { label: 'Beginner', desc: 'Learning piece safety & checks', elo: 600, blocks: 1 },
  { label: 'Easy', desc: 'Casual mistakes & open tactics', elo: 900, blocks: 2 },
  { label: 'Club', desc: 'Balanced play for improvement', elo: 1200, blocks: 3 },
  { label: 'Hard', desc: 'Solid openings & real threats', elo: 1600, blocks: 4 },
  { label: 'Expert', desc: 'Sharp calculation & endgames', elo: 2000, blocks: 5 },
  { label: 'Master', desc: 'Near full Stockfish strength', elo: 2350, blocks: 6 },
];

export function MatchSetupSheet({
  playMode,
  playerSide,
  elo,
  onClose,
  onStart,
}: MatchSetupSheetProps) {
  const [modeVal, setModeVal] = useState<PlayMode>(playMode);
  const [sideVal, setSideVal] = useState<PlayerSide>(playerSide);
  const [eloVal, setEloVal] = useState(elo);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activeTier = ELO_TIERS.reduce((best, cur) =>
    Math.abs(cur.elo - eloVal) < Math.abs(best.elo - eloVal) ? cur : best,
  );

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label="New match setup">
        <div className="modal__handle" aria-hidden="true" />
        <div className="modal__header">
          <div>
            <h2 className="sheet-title">New Match</h2>
            <div className="muted">100% local · Stockfish 19</div>
          </div>
          <button className="icon-btn" aria-label="Close match setup" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal__body">
          <div className="field">
            <span className="field__label">Mode</span>
            <div className="segmented" role="group" aria-label="Game mode">
              <button
                className={`segmented__btn ${modeVal === 'engine' ? 'is-active' : ''}`}
                onClick={() => setModeVal('engine')}
              >
                vs Stockfish
              </button>
              <button
                className={`segmented__btn ${modeVal === 'analyze' ? 'is-active' : ''}`}
                onClick={() => setModeVal('analyze')}
              >
                Free Analyze
              </button>
            </div>
          </div>

          {modeVal === 'engine' && (
            <>
              <div className="field">
                <span className="field__label">Play as</span>
                <div className="segmented" role="group" aria-label="Player color">
                  <button
                    className={`segmented__btn ${sideVal === 'w' ? 'is-active' : ''}`}
                    onClick={() => setSideVal('w')}
                  >
                    White
                  </button>
                  <button
                    className={`segmented__btn ${sideVal === 'b' ? 'is-active' : ''}`}
                    onClick={() => setSideVal('b')}
                  >
                    Black
                  </button>
                </div>
              </div>

              <div className="field">
                <span className="field__label">
                  <span>AI Difficulty</span>
                  <span className="mono">{eloVal} Elo</span>
                </span>
                <div className="tier-list">
                  {ELO_TIERS.map((tier) => {
                    const selected = activeTier.elo === tier.elo;
                    return (
                      <button
                        key={tier.elo}
                        className={`tier-card ${selected ? 'is-active' : ''}`}
                        onClick={() => setEloVal(tier.elo)}
                      >
                        <div>
                          <div className="tier-card__title">
                            {tier.label} <span className="mono" style={{ fontWeight: 500, opacity: 0.72 }}>{tier.elo}</span>
                          </div>
                          <div className="tier-card__sub">{tier.desc}</div>
                        </div>
                        <div className="tier-card__meter" aria-hidden="true">
                          {Array.from({ length: 6 }, (_, i) => (
                            <span key={i} className={`meter-block ${i < tier.blocks ? 'is-on' : ''}`} />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="field">
                <span className="field__label">
                  <span>Fine-tune rating</span>
                  <span className="mono">{eloVal}</span>
                </span>
                <input
                  className="range"
                  type="range"
                  min={500}
                  max={2500}
                  step={50}
                  value={eloVal}
                  onChange={(e) => setEloVal(Number(e.target.value))}
                />
              </label>
            </>
          )}
        </div>

        <div className="modal__footer">
          <button
            className="btn btn--primary btn--full"
            onClick={() => {
              onStart({ playMode: modeVal, playerSide: sideVal, elo: eloVal });
              onClose();
            }}
          >
            {modeVal === 'engine' ? 'Start Match' : 'Start Free Analysis'}
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
