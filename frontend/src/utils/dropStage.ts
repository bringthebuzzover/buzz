/**
 * Drop lifecycle stage — frontend mirror of `backend/app/services/lifecycle.py`.
 *
 * The API computes and returns `stage` on every drop; screens only label and
 * order it, never re-derive it. Hidden is a separate flag on top of any stage.
 */
import type { components } from "../api/generated/schema";

export type DropStage = components["schemas"]["DropStage"];

/**
 * Lifecycle order. Draft is BUZZ-only; brands and orgs see the rest. Canceled
 * is off the path: a final stage BUZZ can reach from any published stage
 * before wrap.
 */
export const DROP_STAGE_ORDER: readonly DropStage[] = [
  "draft",
  "upcoming",
  "applying",
  "selecting",
  "live",
  "wrapped",
] as const;

/** Stages after publish (brand stepper, org progress). */
export const PUBLISHED_STAGES: readonly DropStage[] = DROP_STAGE_ORDER.slice(1);

export const DROP_STAGE_LABEL: Record<DropStage, string> = {
  draft: "Draft",
  upcoming: "Upcoming",
  applying: "Applying",
  selecting: "Selecting",
  live: "Live",
  wrapped: "Wrapped",
  canceled: "Canceled",
};

/** What a brand sees on its own unpublished drop (a preview, not a campaign). */
export const DRAFT_NOT_PUBLISHED = "Draft — not published";

/** Label for a stage, tolerating legacy names on old tracker events. */
export function dropStageLabel(stage: string): string {
  return DROP_STAGE_LABEL[stage as DropStage] ?? stage.replace(/_/g, " ");
}

/**
 * Per-seat progress, computed by the API (`lifecycle.seat_progress`): the
 * furthest fact a live seat reached. Never a gate.
 */
export type SeatProgress = components["schemas"]["SeatProgress"];

export const SEAT_PROGRESS_LABEL: Record<SeatProgress, string> = {
  accepted: "Accepted",
  ready: "Ready",
  shipped: "Shipped",
  delivered: "Delivered",
  posted: "Posted",
};

/** How a drop reaches an accepted org — frontend mirror of `FulfillmentMode`. */
export type FulfillmentMode = components["schemas"]["FulfillmentMode"];

export const FULFILLMENT_MODE_LABEL: Record<FulfillmentMode, string> = {
  physical: "Physical product",
  code: "Discount code",
  link: "Referral link",
  instructions: "Instructions",
};

export const FULFILLMENT_MODE_HINT: Record<FulfillmentMode, string> = {
  physical: "Ship products to each accepted organization.",
  code: "Each organization gets its own code to use at checkout.",
  link: "Each organization gets its own link to share.",
  instructions: "Each organization reads what to post and how.",
};

/**
 * What a brand expects when they request a campaign. Includes `unsure`, which
 * `FulfillmentMode` does not: a drop always has a real mode.
 */
export type FulfillmentIntent = components["schemas"]["FulfillmentIntent"];

export const FULFILLMENT_INTENTS = [
  "physical",
  "code",
  "link",
  "instructions",
  "unsure",
] as const satisfies readonly FulfillmentIntent[];

export const FULFILLMENT_INTENT_LABEL: Record<FulfillmentIntent, string> = {
  physical: FULFILLMENT_MODE_LABEL.physical,
  code: FULFILLMENT_MODE_LABEL.code,
  link: FULFILLMENT_MODE_LABEL.link,
  instructions: FULFILLMENT_MODE_LABEL.instructions,
  unsure: "Not sure yet",
};

export const FULFILLMENT_INTENT_HINT: Record<FulfillmentIntent, string> = {
  physical: FULFILLMENT_MODE_HINT.physical,
  code: FULFILLMENT_MODE_HINT.code,
  link: FULFILLMENT_MODE_HINT.link,
  instructions: FULFILLMENT_MODE_HINT.instructions,
  unsure: "We'll work it out on the call.",
};

/** Label for an admin ticket. Legacy rows have no answer. */
export function fulfillmentIntentLabel(
  intent: FulfillmentIntent | null | undefined,
): string {
  if (intent == null) return "Not set";
  return FULFILLMENT_INTENT_LABEL[intent];
}

/**
 * Drop-editor mode for a request intent. `unsure` and a legacy blank both
 * start at physical, which is the drop default.
 */
export function fulfillmentModeFromIntent(
  intent: FulfillmentIntent | null | undefined,
): FulfillmentMode {
  if (intent === "code" || intent === "link" || intent === "instructions") {
    return intent;
  }
  return "physical";
}

export function isFulfillmentIntent(value: string): value is FulfillmentIntent {
  return (FULFILLMENT_INTENTS as readonly string[]).includes(value);
}

/** Per-mode artifact noun for labels and placeholders. */
export function fulfillmentArtifact(mode: FulfillmentMode): string {
  if (mode === "code") return "code";
  if (mode === "link") return "link";
  return "note";
}

/** Capitalized artifact for labels and titles ("Code", "Link", "Note"). */
export function fulfillmentArtifactLabel(mode: FulfillmentMode): string {
  const artifact = fulfillmentArtifact(mode);
  return artifact[0].toUpperCase() + artifact.slice(1);
}

/** A seat ends by withdrawal or removal (final at once; mirrors the backend). */
export const ENDED_DECISIONS: ReadonlySet<string> = new Set(["withdrew", "removed"]);
