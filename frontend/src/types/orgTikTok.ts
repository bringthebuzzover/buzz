import type { components } from "../api/generated/schema";

/** OpenAPI org TikTok connection enum (`TiktokConnectionStatus`). */
export type TiktokConnectionStatus =
  components["schemas"]["TiktokConnectionStatus"];

export function normalizeTiktokConnectionStatus(
  raw: string | null | undefined,
): TiktokConnectionStatus {
  if (
    raw === "disabled" ||
    raw === "unlinked" ||
    raw === "connected" ||
    raw === "reconnect_required"
  ) {
    return raw;
  }
  return "disabled";
}

export function isTikTokLinkedStatus(
  status: TiktokConnectionStatus,
): boolean {
  return status === "connected" || status === "reconnect_required";
}

export function canTikTokConnect(status: TiktokConnectionStatus): boolean {
  return status === "unlinked";
}

export function atTikTokHandle(raw: string | null | undefined): string {
  const handle = (raw ?? "").replace(/^@/, "").trim();
  return handle ? `@${handle}` : "—";
}

/**
 * `tiktokError` value the callback uses when the user backs out of TikTok's
 * consent screen. A sentinel, not the failure text, so the modal can phrase a
 * cancellation differently from a real error without matching on message text.
 */
export const TIKTOK_CANCELLED = "cancelled";

/** Heading and body for a `tiktokError` query value returned by the callback. */
export function tiktokErrorCopy(raw: string): {
  title: string;
  body: string;
} {
  if (raw === TIKTOK_CANCELLED) {
    return {
      title: "Connection cancelled",
      body: "You can try connecting your account again.",
    };
  }
  return { title: "Couldn't connect TikTok", body: raw };
}