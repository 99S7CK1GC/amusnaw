interface AmusnawMarkProps {
  size?: number;
  className?: string;
}

/**
 * Amusnaw emblem — crisp monochrome geometric chess crown mark.
 * Uses currentColor so it stays sharp on both Light (#0e0e10) and Dark (#f4f4f5) surfaces.
 */
export function AmusnawMark({ size = 24, className }: AmusnawMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="30" y="6" width="4" height="10" rx="1.5" fill="currentColor" />
      <rect x="27" y="9" width="10" height="4" rx="1.5" fill="currentColor" />
      <path
        d="M18 44L12 24l11.5 5.5L32 17l8.5 12.5L52 24l-6 20H18z"
        fill="currentColor"
      />
      <rect x="16" y="47" width="32" height="4.5" rx="1.5" fill="currentColor" />
      <rect x="12" y="54" width="40" height="4.5" rx="1.5" fill="currentColor" />
    </svg>
  );
}
