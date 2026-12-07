/**
 * Single-use receipt for the TikTok connect round trip.
 *
 * The OAuth return is a full page load, so React state cannot carry what the
 * callback stored. `sessionStorage` survives that reload, and keeping the
 * values out of the URL stops a bookmarked or stale link from answering for a
 * connection it did not create.
 */

export const TIKTOK_RECEIPT_KEY = "buzz:tiktok-connect-receipt";

export type TikTokReceipt = {
  mode: "new" | "reconnect";
  openId: string;
};

export function writeTikTokReceipt(receipt: TikTokReceipt): void {
  try {
    window.sessionStorage.setItem(TIKTOK_RECEIPT_KEY, JSON.stringify(receipt));
  } catch {
    // Safari private mode throws on sessionStorage. Without a receipt the
    // success card falls back to Done only, which is the safe default.
  }
}

/** Reads and clears the receipt so it can answer exactly one navigation. */
export function readTikTokReceipt(): TikTokReceipt | null {
  try {
    const raw = window.sessionStorage.getItem(TIKTOK_RECEIPT_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(TIKTOK_RECEIPT_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { mode, openId } = parsed as Record<string, unknown>;
    if ((mode !== "new" && mode !== "reconnect") || typeof openId !== "string") {
      return null;
    }
    if (!openId) return null;
    return { mode, openId };
  } catch {
    return null;
  }
}
