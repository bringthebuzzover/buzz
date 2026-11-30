/** Public TikTok profile URL for a handle (`@` optional). */
export function tiktokProfileUrl(
  handle: string | null | undefined,
): string | null {
  const username = handle?.replace(/^@/, "").trim();
  if (!username) return null;
  return `https://www.tiktok.com/@${encodeURIComponent(username)}`;
}