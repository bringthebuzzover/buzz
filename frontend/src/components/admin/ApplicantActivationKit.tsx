/**
 * Admin applicants "Shipping" cell replacement for non-physical drops: a chip
 * that opens a modal to set the seat's code / link / instructions, mirroring
 * `ApplicantShipping`'s chip-opens-modal shape.
 */
import { useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import { userFacingApiError } from "../../api/userFacingError";
import {
  useSetApplicantActivationKit,
  type AdminApplicant,
} from "../../api/hooks/useAdminHooks";
import { Button, TextArea, TextField } from "../forms/controls";
import { Chip } from "../ui/Chip";
import { Modal, ModalActions } from "../ui/Modal";
import { ErrorNote } from "./AdminPrimitives";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";

type Props = { dropId: string; applicant: AdminApplicant; live: boolean };

function hasKit(kit: AdminApplicant["activationKit"]): boolean {
  return kit != null && (kit.code != null || kit.url != null || kit.instructions != null);
}

/** The chip and its modal only on a live (accepted, sent) seat. */
export function ApplicantActivationKit({ dropId, applicant, live }: Props) {
  const [open, setOpen] = useState(false);
  if (!live) return <span className="text-xs font-medium text-quiet">—</span>;
  const set = hasKit(applicant.activationKit);
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        data-testid={`activation-kit-${applicant.id}`}
        aria-haspopup="dialog"
        aria-label={`${set ? "Kit set" : "No kit yet"} – activation kit for ${applicant.orgName}`}
        className={cn("max-w-full rounded-full text-left", focusRingClass)}
        onClick={() => setOpen(true)}
      >
        <Chip tone={set ? "success" : "warn"} dot className="max-md:whitespace-normal">
          {set ? "Kit set" : "No kit yet"}
          <ChevronRight size={12} aria-hidden />
        </Chip>
      </button>
      {open && (
        <ActivationKitModal dropId={dropId} applicant={applicant} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

function ActivationKitModal({
  dropId,
  applicant,
  onClose,
}: Pick<Props, "dropId" | "applicant"> & { onClose: () => void }) {
  const set = useSetApplicantActivationKit(dropId, applicant.id);
  const kit = applicant.activationKit;
  const [code, setCode] = useState(kit?.code ?? "");
  const [url, setUrl] = useState(kit?.url ?? "");
  const [instructions, setInstructions] = useState(kit?.instructions ?? "");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    try {
      await set.mutateAsync({
        code: code.trim() || null,
        url: url.trim() || null,
        instructions: instructions.trim() || null,
      });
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
      description="What this organization sees instead of a shipment: a code, a link, instructions — or a mix."
      dismissible={!set.isPending}
      onClose={onClose}
    >
      <form noValidate className="flex flex-col gap-4" onSubmit={(e) => void onSave(e)}>
        {error && <ErrorNote>{error}</ErrorNote>}
        <TextField
          id={`activation-kit-code-${applicant.id}`}
          label="Code"
          size="compact"
          maxLength={120}
          value={code}
          error={fieldErrors.code}
          onChange={(e) => setCode(e.target.value)}
        />
        <TextField
          id={`activation-kit-url-${applicant.id}`}
          label="Link"
          type="url"
          size="compact"
          maxLength={1024}
          value={url}
          error={fieldErrors.url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <TextArea
          id={`activation-kit-instructions-${applicant.id}`}
          label="Instructions"
          size="compact"
          rows={4}
          maxLength={2000}
          value={instructions}
          error={fieldErrors.instructions}
          onChange={(e) => setInstructions(e.target.value)}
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
