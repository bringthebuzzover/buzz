/**
 * Active-org Apply (optional pitch). Shared by `/org/browse` and `/d/:id`.
 */
import { useState } from "react";
import { useApplyToDrop } from "../../api/hooks/useDropHooks";
import { Card } from "../ui/Card";
import { Button, ErrorBanner, TextArea } from "../forms/controls";
import { STACK, TEXT } from "../../theme/tokens";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";

/**
 * Applying is one deliberate tap: Submit is the only filled button, and the
 * optional pitch sits above it. `onCancel` is a quiet text dismiss so the form
 * never traps someone who changed their mind.
 */
export default function DropApplyForm({
  dropId,
  onCancel,
  onSuccess,
}: {
  dropId: string;
  /** Closes the form. Not a rival primary, but the form must not trap anyone. */
  onCancel?: () => void;
  onSuccess?: () => void;
}) {
  const mutation = useApplyToDrop(dropId);
  const [pitch, setPitch] = useState("");

  const handleSubmit = () => {
    void mutation.mutateAsync(pitch || undefined).then(
      () => onSuccess?.(),
      () => {},
    );
  };

  return (
    <Card kind="card" pad="roomy" className="w-full">
      <div className="mb-4 flex items-start justify-between gap-3">
        <h2 className={TEXT.h2}>Apply to this campaign</h2>
        {onCancel ? (
          // A quiet dismiss, not a second button: back to the campaign.
          <button
            type="button"
            onClick={onCancel}
            className={cn(
              "shrink-0 text-sm text-muted hover:text-primary",
              focusRingClass,
            )}
          >
            Close
          </button>
        ) : null}
      </div>
      <div className={STACK.default}>
        <TextArea
          label="Pitch (optional)"
          placeholder="e.g. We host weekly mixers and can staff a table at the student center"
          value={pitch}
          onChange={(e) => setPitch(e.target.value)}
          rows={4}
        />
        <Button
          type="button"
          fullWidth
          data-testid="apply-submit"
          onClick={handleSubmit}
          disabled={mutation.isPending}
        >
          {mutation.isPending ? "Submitting..." : "Submit"}
        </Button>
        {mutation.error ? (
          <ErrorBanner>
            {mutation.error instanceof Error
              ? mutation.error.message
              : "Failed to apply."}
          </ErrorBanner>
        ) : null}
      </div>
    </Card>
  );
}
