/**
 * Brand fulfillment panel: the drop-wide activation guidance every accepted
 * organization reads, plus each accepted seat's code / link / note.
 *
 * Copy is brand-neutral — organizations see these words. Editing stays open
 * until the drop is canceled (including after wrap-up), matching the API.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import { userFacingApiError } from "../../api/userFacingError";
import {
  usePutBrandActivationKit,
  usePutBrandFulfillmentInstructions,
  type BrandDropApplicant,
  type BrandDropDetail,
} from "../../api/hooks/useBrandHooks";
import { Button, TextArea } from "../forms/controls";
import { focusRingClass } from "../../theme/controls";
import { Card, CardHeader } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Modal, ModalActions } from "../ui/Modal";
import {
  ActivationKitFields,
  kitIsSet,
  kitPayload,
  seatReady,
  type ActivationKitDraft,
} from "../fulfillment/ActivationKitFields";
import { cn } from "../../theme/cn";
import { STACK, SURFACE, TEXT } from "../../theme/tokens";
import {
  FULFILLMENT_MODE_HINT,
  FULFILLMENT_MODE_LABEL,
  fulfillmentArtifact,
  fulfillmentArtifactLabel,
} from "../../utils/dropStage";

function InlineError({ children }: { children: string }) {
  return (
    <p role="alert" className={cn(TEXT.body, "text-danger")}>
      {children}
    </p>
  );
}

export function BrandFulfillmentCard({ detail }: { detail: BrandDropDetail }) {
  const mode = detail.fulfillmentMode;
  const physical = mode == null || mode === "physical";
  const wide = usePutBrandFulfillmentInstructions(detail.id);
  const saved = detail.fulfillmentInstructions ?? "";
  const [instructions, setInstructions] = useState(saved);
  const lastSaved = useRef(saved);
  const [wideError, setWideError] = useState<string | null>(null);
  const [wideNotice, setWideNotice] = useState<string | null>(null);
  const [seated, setSeated] = useState<BrandDropApplicant | null>(null);
  // Follow server updates (another editor, a refetch) unless this form has
  // unsaved edits of its own; those must never be overwritten silently.
  useEffect(() => {
    const previous = lastSaved.current;
    lastSaved.current = saved;
    setInstructions((current) => (current === previous ? saved : current));
  }, [saved]);
  const dirty = instructions.trim() !== saved.trim();

  const accepted = detail.applications.filter(
    (app) => !app.accountErased && app.decision === "accepted" && app.decisionSentAt != null,
  );
  const wideSet = saved.trim().length > 0;
  const missing = accepted.filter(
    (app) => !seatReady(mode, app.activationKit, wideSet),
  ).length;
  const missingTracking = accepted.filter(
    (app) => !(app.shipments ?? []).some((row) => Boolean(row.trackingNumber?.trim())),
  ).length;

  async function onSaveWide(event: FormEvent) {
    event.preventDefault();
    setWideError(null);
    setWideNotice(null);
    try {
      await wide.mutateAsync(instructions.trim() || null);
      setWideNotice("Instructions saved.");
    } catch (err) {
      setWideError(userFacingApiError(err, "Could not save the instructions.").banner);
    }
  }

  return (
    <Card kind="panel" pad="card" className={cn(STACK.section, "gap-4")} data-testid="brand-fulfillment">
      <CardHeader
        title="Fulfillment"
        description={
          physical
            ? "Product ships to each accepted organization. Add drop-wide instructions if they need any."
            : `${FULFILLMENT_MODE_LABEL[mode]} · ${FULFILLMENT_MODE_HINT[mode]}`
        }
        actions={
          accepted.length > 0 ? (
            <Chip tone={(physical ? missingTracking : missing) === 0 ? "success" : "warn"} dot>
              {physical
                ? missingTracking === 0
                  ? "All accepted orgs have tracking"
                  : `${missingTracking} of ${accepted.length} still need tracking`
                : missing === 0
                  ? "All accepted orgs have their details"
                  : `${missing} of ${accepted.length} still need ${
                      mode === "instructions"
                        ? // Wide text finishes every seat, so this copy only shows
                          // when no wide text is saved; the brand has two ways to
                          // complete the rest.
                          "instructions or a note"
                        : missing === 1
                          ? `a ${fulfillmentArtifact(mode)}`
                          : `${fulfillmentArtifact(mode)}s`
                    }`}
            </Chip>
          ) : undefined
        }
        className="mb-0"
      />

      <form className="flex flex-col gap-3" onSubmit={(e) => void onSaveWide(e)}>
        <TextArea
          id="brand-fulfillment-instructions"
          data-testid="brand-fulfillment-instructions"
          label="Drop-wide instructions"
          hint="Shown to every accepted organization on this drop. You can still fix these after wrap-up."
          size="compact"
          rows={4}
          maxLength={2000}
          value={instructions}
          disabled={wide.isPending}
          onChange={(e) => {
            setInstructions(e.target.value);
            setWideNotice(null);
          }}
        />
        {wideError && <InlineError>{wideError}</InlineError>}
        <div className="flex items-center gap-3">
          <Button
            type="submit"
            size="compact"
            variant="primary"
            data-testid="brand-fulfillment-save"
            disabled={wide.isPending || !dirty}
          >
            {wide.isPending ? "Saving…" : "Save instructions"}
          </Button>
          {wideNotice && <p className={cn(TEXT.meta, "text-muted")}>{wideNotice}</p>}
        </div>
      </form>

      {!physical && (
        <div className="flex flex-col gap-2">
          <h3 className={TEXT.h3}>Per-organization details</h3>
          {accepted.length === 0 ? (
            <p className={cn(TEXT.body, "text-muted")}>
              Details appear here once an acceptance is sent to an organization.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {accepted.map((app) => {
                const kitSet = kitIsSet(mode, app.activationKit);
                // In instructions mode the drop-wide text alone makes the seat
                // ready, matching the summary chip and seat_progress; the
                // per-seat note is optional, so a ready seat must not warn.
                const ready = seatReady(mode, app.activationKit, wideSet);
                const chipText = kitSet
                  ? `${fulfillmentArtifactLabel(mode)} set`
                  : ready
                    ? "Note optional"
                    : `Add ${fulfillmentArtifact(mode)}`;
                return (
                  <li
                    key={app.id}
                    className={cn(SURFACE.inset, "flex flex-wrap items-center justify-between gap-3 p-3")}
                  >
                    <span className={cn(TEXT.body, "font-medium text-primary")}>{app.orgName}</span>
                    <button
                      type="button"
                      data-testid={`brand-kit-${app.id}`}
                      aria-haspopup="dialog"
                      aria-label={`${chipText} – ${app.orgName}`}
                      className={cn("rounded-full", focusRingClass)}
                      onClick={() => setSeated(app)}
                    >
                      <Chip tone={ready ? "success" : "warn"} dot>
                        {chipText}
                        <ChevronRight size={12} aria-hidden />
                      </Chip>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {seated && (
        <BrandKitModal
          dropId={detail.id}
          mode={mode}
          applicant={seated}
          onClose={() => setSeated(null)}
        />
      )}
    </Card>
  );
}

function BrandKitModal({
  dropId,
  mode,
  applicant,
  onClose,
}: {
  dropId: string;
  mode: BrandDropDetail["fulfillmentMode"];
  applicant: BrandDropApplicant;
  onClose: () => void;
}) {
  const put = usePutBrandActivationKit(dropId, applicant.id);
  const kit = applicant.activationKit;
  const [draft, setDraft] = useState<ActivationKitDraft>({
    code: kit?.code ?? "",
    url: kit?.url ?? "",
    instructions: kit?.instructions ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    try {
      await put.mutateAsync(kitPayload(mode, draft));
      onClose();
    } catch (err) {
      const parsed = userFacingApiError(err, "Could not save this organization's details.");
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.fields)) {
        cleaned[k] = v.replace(/^Value error,\s*/i, "");
      }
      setFieldErrors(cleaned);
      setError(parsed.banner);
    }
  }

  return (
    <Modal
      title={`${fulfillmentArtifactLabel(mode)} · ${applicant.orgName}`}
      description={
        mode === "code"
          ? "The code this organization shares for the campaign."
          : mode === "link"
            ? "The link this organization shares for the campaign."
            : "An optional note for this organization. The drop-wide instructions apply to everyone."
      }
      dismissible={!put.isPending}
      onClose={onClose}
    >
      <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void onSave(e)}>
        {error && <InlineError>{error}</InlineError>}
        <ActivationKitFields
          mode={mode}
          idPrefix={`brand-kit-${applicant.id}`}
          value={draft}
          fieldErrors={fieldErrors}
          onChange={setDraft}
        />
        <ModalActions onCancel={onClose} cancelDisabled={put.isPending}>
          <Button
            type="submit"
            variant="primary"
            data-testid={`brand-kit-save-${applicant.id}`}
            disabled={put.isPending}
          >
            {put.isPending ? "Saving…" : "Save"}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
