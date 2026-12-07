/**
 * Active-org Apply (optional pitch). Shared by `/org/browse` and `/d/:id`.
 */
import { useState } from "react";
import { useApplyToDrop } from "../../api/hooks/useDropHooks";
import { Card } from "../ui/Card";
import { Button, ErrorBanner, TextArea } from "../forms/controls";
import { STACK, TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";

/**
 * Submit is the only action here: no Cancel. Applying is one deliberate tap
 * with an optional field above it, so a second control only competed with
 * Submit for attention.
 */
export default function DropApplyForm({
  dropId,
  onSuccess,
}: {
  dropId: string;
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
      <h2 className={cn(TEXT.h2, "mb-4")}>Apply to this campaign</h2>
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
