/**
 * Admin applicants "Shipping" cell replacement for non-physical drops: a chip
 * that opens a modal to set the seat's code / link / note, mirroring
 * `ApplicantShipping`'s chip-opens-modal shape.
 */
import { useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import { userFacingApiError } from "../../api/userFacingError";
import {
  useSetApplicantActivationKit,
  type AdminApplicant,
} from "../../api/hooks/useAdminHooks";
import { Button } from "../forms/controls";
import { Chip } from "../ui/Chip";
import { Modal, ModalActions } from "../ui/Modal";
import { ErrorNote } from "./AdminPrimitives";
import {
  ActivationKitFields,
  seatReady,
  kitPayload,
  type ActivationKitDraft,
} from "../fulfillment/ActivationKitFields";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";
import {
  fulfillmentArtifactLabel,
  type FulfillmentMode,
} from "../../utils/dropStage";

type Props = {
  dropId: string;
  applicant: AdminApplicant;
  live: boolean;
  mode: FulfillmentMode;
  /** In instructions mode the drop-wide text alone completes every seat. */
  wideSet?: boolean;
};

/** The chip and its modal only on a live (accepted, sent) seat. */
export function ApplicantActivationKit({
  dropId,
  applicant,
  live,
  mode,
  wideSet = false,
}: Props) {
  const [open, setOpen] = useState(false);
  if (!live) return <span className="text-xs font-medium text-quiet">—</span>;
  const set = seatReady(mode, applicant.activationKit, wideSet);
  const label = mode === "instructions" ? "Instructions" : fulfillmentArtifactLabel(mode);
  // The accessible name must contain the visible chip text (WCAG 2.5.3), so it
  // is built from the same words the chip shows.
  const chipText = set
    ? `${label} set`
    : mode === "instructions"
      ? "No instructions yet"
      : "No kit yet";
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        data-testid={`activation-kit-${applicant.id}`}
        aria-haspopup="dialog"
        aria-label={`${chipText} – activation kit for ${applicant.orgName}`}
        className={cn("max-w-full rounded-full text-left", focusRingClass)}
        onClick={() => setOpen(true)}
      >
        <Chip tone={set ? "success" : "warn"} dot className="max-md:whitespace-normal">
          {chipText}
          <ChevronRight size={12} aria-hidden />
        </Chip>
      </button>
      {open && (
        <ActivationKitModal
          dropId={dropId}
          applicant={applicant}
          mode={mode}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function ActivationKitModal({
  dropId,
  applicant,
  mode,
  onClose,
}: Pick<Props, "dropId" | "applicant" | "mode"> & { onClose: () => void }) {
  const set = useSetApplicantActivationKit(dropId, applicant.id);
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
      await set.mutateAsync(kitPayload(mode, draft));
      onClose();
    } catch (err) {
      const parsed = userFacingApiError(err, "Could not save the activation kit.");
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
      title={`Activation kit · ${applicant.orgName}`}
      description={
        mode === "code"
          ? "The code this organization shares for the campaign."
          : mode === "link"
            ? "The link this organization shares for the campaign."
            : "An optional note for this organization. The drop-wide instructions apply to everyone."
      }
      dismissible={!set.isPending}
      onClose={onClose}
    >
      <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void onSave(e)}>
        {error && <ErrorNote>{error}</ErrorNote>}
        <ActivationKitFields
          mode={mode}
          idPrefix={`activation-kit-${applicant.id}`}
          value={draft}
          fieldErrors={fieldErrors}
          onChange={setDraft}
        />
        <ModalActions onCancel={onClose} cancelDisabled={set.isPending}>
          <Button
            type="submit"
            variant="primary"
            data-testid={`activation-kit-save-${applicant.id}`}
            disabled={set.isPending}
          >
            {set.isPending ? "Saving…" : "Save"}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
