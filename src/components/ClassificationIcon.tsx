import { CLASSIFICATION_META, type MoveClassification } from '../lib/analysis';

interface ClassificationIconProps {
  classification: MoveClassification;
  size?: number;
  className?: string;
  showTooltip?: boolean;
  labelOverride?: string;
}

/**
 * Distinct semantic icons for all 10 Chess.com-style move classifications.
 * Great (!) and Good (!) intentionally use different shapes and glyphs so
 * they are immediately distinguishable even though punctuation overlaps.
 */
export function ClassificationIcon({
  classification,
  size = 18,
  className = '',
  showTooltip = true,
  labelOverride,
}: ClassificationIconProps) {
  const meta = CLASSIFICATION_META[classification];
  const title = showTooltip
    ? `${meta.label}${meta.notation !== '·' ? ` (${meta.notation})` : ''} — ${meta.description}`
    : undefined;

  return (
    <span
      className={`cls-icon is-${classification} ${className}`.trim()}
      style={{ width: size, height: size, minWidth: size }}
      title={title}
      aria-label={labelOverride ?? `${meta.label} move`}
      role="img"
    >
      <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
        {classification === 'brilliant' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--brilliant)" />
            <text
              x="9.2"
              y="14"
              textAnchor="middle"
              fill="#fff"
              fontSize="11"
              fontWeight="900"
              fontFamily="var(--font-sans)"
              letterSpacing="-0.8"
            >
              !!
            </text>
            <path d="M16 2.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="#fff" />
          </>
        )}
        {classification === 'great' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--great)" />
            <rect x="8.8" y="4.2" width="2.4" height="7.6" rx="1.2" fill="#fff" />
            <circle cx="10" cy="14.6" r="1.4" fill="#fff" />
          </>
        )}
        {classification === 'best' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--best)" />
            <path
              d="M5.6 10.4l2.9 2.9 5.9-6.2"
              fill="none"
              stroke="#fff"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
        {classification === 'excellent' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--excellent)" />
            <path
              d="M10 4.3l1.65 3.35 3.7.54-2.68 2.61.63 3.69L10 12.75l-3.3 1.74.63-3.69-2.68-2.61 3.7-.54z"
              fill="#fff"
            />
          </>
        )}
        {classification === 'good' && (
          <>
            {/* Rounded square (distinct from Great's circle) + crisp upward thumb/check mark */}
            <rect x="0.8" y="0.8" width="18.4" height="18.4" rx="5.5" fill="var(--good)" />
            <path
              d="M5.8 11.2h2.2v4.3H5.8zM9.2 15.5h4.3c.65 0 1.2-.45 1.33-1.08l.72-3.45c.14-.68-.38-1.32-1.08-1.32H12l.4-2.2c.09-.5-.28-.95-.78-.95h-.3l-2.1 3.6v5.4z"
              fill="#fff"
            />
          </>
        )}
        {classification === 'book' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--book)" />
            <path
              d="M5 6.5c1.6-.4 3.4-.2 5 .8 1.6-1 3.4-1.2 5-.8v7.6c-1.6-.4-3.4-.2-5 .8-1.6-1-3.4-1.2-5-.8V6.5z"
              fill="none"
              stroke="#fff"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <line x1="10" y1="7.3" x2="10" y2="14.9" stroke="#fff" strokeWidth="1.3" />
          </>
        )}
        {classification === 'inaccuracy' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--inacc)" />
            <text
              x="10"
              y="14"
              textAnchor="middle"
              fill="#fff"
              fontSize="10.5"
              fontWeight="900"
              fontFamily="var(--font-sans)"
              letterSpacing="-0.5"
            >
              ?!
            </text>
          </>
        )}
        {classification === 'mistake' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--mistake)" />
            <text
              x="10"
              y="14.2"
              textAnchor="middle"
              fill="#fff"
              fontSize="12"
              fontWeight="900"
              fontFamily="var(--font-sans)"
            >
              ?
            </text>
          </>
        )}
        {classification === 'missed_win' && (
          <>
            {/* Dedicated crossed-target / missed-win indicator */}
            <circle cx="10" cy="10" r="10" fill="var(--missed-win)" />
            <path
              d="M6.4 6.4l7.2 7.2M13.6 6.4l-7.2 7.2"
              stroke="#fff"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
          </>
        )}
        {classification === 'blunder' && (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--blunder)" />
            <text
              x="10"
              y="14"
              textAnchor="middle"
              fill="#fff"
              fontSize="10"
              fontWeight="900"
              fontFamily="var(--font-sans)"
              letterSpacing="-0.6"
            >
              ??
            </text>
          </>
        )}
        {classification === 'pending' && <circle cx="10" cy="10" r="3" fill="var(--border-strong)" />}
      </svg>
    </span>
  );
}
