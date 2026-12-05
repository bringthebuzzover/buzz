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