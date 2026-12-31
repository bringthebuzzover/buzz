/**
 * "3d ago" / "2w ago" style stamps for post cards, so a list of posts is
 * scannable by recency. Pure and deterministic: pass `now` in tests.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function relativePostTime(
  postedAt: number | null | undefined,
  now: number = Date.now(),
): string {
  if (postedAt == null || !Number.isFinite(postedAt)) return "";
  const delta = now - postedAt;
  if (delta < 0) return "just now";
  if (delta < HOUR) {
    const minutes = Math.max(1, Math.round(delta / MINUTE));
    return `${minutes}m ago`;
  }
  if (delta < DAY) return `${Math.round(delta / HOUR)}h ago`;
  const days = Math.round(delta / DAY);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.round(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}
