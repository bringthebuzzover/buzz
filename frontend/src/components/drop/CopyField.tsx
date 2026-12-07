/**
 * One copyable value in a field-style box with a ghost copy button beside it.
 * Shared by the public drop URL and an org's activation-kit code / link.
 */
import { useState } from "react";
import { Button } from "../forms/controls";
import { SURFACE, TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";

export default function CopyField({
  value,
  label,
  testId,
  size = "default",
}: {
  value: string;
  /** Button text after "Copy", e.g. "public URL" → "Copy public URL". */
  label: string;
  testId: string;
  size?: "default" | "compact";
}) {
  const [copied, setCopied] = useState(false);

  const onCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <code
        data-testid={`${testId}-value`}
        className={cn(
          SURFACE.inset,
          TEXT.body,
          "flex min-w-0 flex-1 basis-64 items-center truncate px-4 font-sans text-muted",
          size === "compact" ? "h-11" : "h-12",
        )}
      >
        {value}
      </code>
      <Button
        type="button"
        variant="ghost"
        size={size === "compact" ? "compact" : undefined}
        data-testid={testId}
        onClick={() => void onCopy()}
      >
        {copied ? "Copied" : `Copy ${label}`}
      </Button>
    </div>
  );
}
