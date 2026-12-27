export function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0];
  if (!cleaned) return null;
  const parts = cleaned.split('.');
  if (parts.length < 2) return null;
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  const patch = parts[2] !== undefined ? Number(parts[2]) : 0;
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  if (major < 0 || minor < 0 || patch < 0) return null;
  return [major, minor, patch];
}

export function isNewerVersion(current: string, candidate: string): boolean {
  const c = parseSemver(current);
  const n = parseSemver(candidate);
  if (!c || !n) return false;
  if (n[0] !== c[0]) return n[0] > c[0];
  if (n[1] !== c[1]) return n[1] > c[1];
  return n[2] > c[2];
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
