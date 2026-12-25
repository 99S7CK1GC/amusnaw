import type { Orientation } from '../lib/boardMotion';

interface EvalBarProps {
  scoreCp: number | null;
  mate: number | null;
  orientation: Orientation;
}

/**
 * Monochrome vertical evaluation bar.
 * Uses GPU scaleY so updates never trigger layout recalculation or shake the board.
 */
export function EvalBar({ scoreCp, mate, orientation }: EvalBarProps) {
  let whitePct = 50;
  let label = '0.0';
  let whiteAdvantage = true;

  if (mate !== null) {
    whitePct = mate > 0 ? 100 : mate < 0 ? 0 : 50;
    label = `M${Math.abs(mate)}`;
    whiteAdvantage = mate >= 0;
  } else if (scoreCp !== null) {
    const clamped = Math.max(-1500, Math.min(1500, scoreCp));
    whitePct = 50 + 48 * Math.tanh(clamped / 400);
    const pawns = Math.abs(scoreCp) / 100;
    label = scoreCp === 0 ? '0.0' : pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1);
    whiteAdvantage = scoreCp >= 0;
  }

  const labelAtBottom = (orientation === 'w' && whiteAdvantage) || (orientation === 'b' && !whiteAdvantage);

  const title =
    mate !== null
      ? mate > 0
        ? `White has mate in ${mate}`
        : `Black has mate in ${Math.abs(mate)}`
      : scoreCp !== null
        ? `Stockfish evaluation: ${scoreCp > 0 ? '+' : ''}${(scoreCp / 100).toFixed(2)}`
        : 'Waiting for Stockfish evaluation';

  return (
    <div
      className={`eval-bar ${orientation === 'b' ? 'eval-bar--flipped' : ''}`}
      role="meter"
      title={title}
      aria-label={title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(whitePct)}
    >
      <div className="eval-bar__white" style={{ transform: `scaleY(${whitePct / 100})` }} />
      <span
        className={`eval-bar__label ${labelAtBottom ? 'is-bottom' : 'is-top'} ${whiteAdvantage ? 'is-white' : 'is-black'}`}
      >
        {label}
      </span>
    </div>
  );
}
