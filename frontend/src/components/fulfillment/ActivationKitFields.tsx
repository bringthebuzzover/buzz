/**
 * Mode-aware activation-kit inputs, shared by the admin and brand panels.
 *
 * The fulfillment mode decides which single field is legal: one code, one
 * link, or one per-seat note. Physical drops render nothing (shipments own
 * fulfillment). Copy is brand-neutral: the org sees these words.
 */
import { TextArea, TextField } from "../forms/controls";
import type { FulfillmentMode } from "../../utils/dropStage";

export type ActivationKitDraft = {
  code: string;
  url: string;
  instructions: string;
};

type Props = {
  mode: FulfillmentMode;
  idPrefix: string;
  value: ActivationKitDraft;
  fieldErrors?: Record<string, string>;
  onChange: (next: ActivationKitDraft) => void;
};

export function ActivationKitFields({
  mode,
  idPrefix,
  value,
  fieldErrors,
  onChange,
}: Props) {
  if (mode === "code") {
    return (
      <TextField
        id={`${idPrefix}-code`}
        label="Code"
        size="compact"
        maxLength={120}
        placeholder="e.g. BUZZ10"
        value={value.code}
        error={fieldErrors?.code}
        onChange={(e) => onChange({ ...value, code: e.target.value })}
      />
    );
  }
  if (mode === "link") {
    return (
      <TextField
        id={`${idPrefix}-url`}
        label="Link"
        type="url"
        size="compact"
        maxLength={1024}
        placeholder="https://"
        value={value.url}
        error={fieldErrors?.url}
        onChange={(e) => onChange({ ...value, url: e.target.value })}
      />
    );
  }
  if (mode === "instructions") {
    return (
      <TextArea
        id={`${idPrefix}-instructions`}
        label="Note for this organization"
        hint="Optional. The drop-wide instructions apply to everyone; this note adds something specific to this organization."
        size="compact"
        rows={4}
        maxLength={2000}
        value={value.instructions}
        error={fieldErrors?.instructions}
        onChange={(e) => onChange({ ...value, instructions: e.target.value })}
      />
    );
  }
  return null;
}

/** Whether the stored kit has the artifact this mode needs. */
export function kitIsSet(
  mode: FulfillmentMode,
  kit:
    | { code: string | null; url: string | null; instructions: string | null }
    | null
    | undefined,
): boolean {
  if (kit == null) return false;
  if (mode === "code") return kit.code != null;
  if (mode === "link") return kit.url != null;
  if (mode === "instructions") return kit.instructions != null;
  return false;
}

/**
 * Activation readiness for one seat, matching `activation_ready` on the backend:
 * the mode's own artifact, or, in instructions mode, the drop-wide text alone.
 * A posted seat keeps this ready state because it still has its artifact.
 */
export function seatReady(
  mode: FulfillmentMode,
  kit:
    | { code: string | null; url: string | null; instructions: string | null }
    | null
    | undefined,
  wideSet = false,
): boolean {
  return kitIsSet(mode, kit) || (mode === "instructions" && wideSet);
}

/** The one field to send for this mode (all others stay null). */
export function kitPayload(mode: FulfillmentMode, draft: ActivationKitDraft) {
  if (mode === "code") return { code: draft.code.trim() || null };
  if (mode === "link") return { url: draft.url.trim() || null };
  return { instructions: draft.instructions.trim() || null };
}
