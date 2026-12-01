import { useRef } from "react";
import { focusRingClass } from "../../theme/controls";
import { MOTION } from "../../theme/motion";
import { cn } from "../../theme/cn";

/**
 * Segmented control — a small set of mutually exclusive view options inside a
 * panel header (chart range, ranking metric).
 *
 * Not `Tabs`: tabs imply switching panels of content and carry underline
 * styling. This is a filter, so it is a radiogroup and the segments are radios.
 * `role="radio"` is what makes "Week / Month / Year" announce as one choice,
 * and it gives arrow-key movement for free (the Tabs roving-tabindex pattern).
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  className,
}: {
  /** Accessible name for the group, e.g. "Chart range". */
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  function move(next: number) {
    const index = (next + options.length) % options.length;
    onChange(options[index].id);
    buttons.current[index]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-line bg-buzz-paper04 p-1",
        className,
      )}
      onKeyDown={(event) => {
        if (disabled) return;
        const index = options.findIndex((option) => option.id === value);
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault();
          move(index + 1);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault();
          move(index - 1);
        } else if (event.key === "Home") {
          event.preventDefault();
          move(0);
        } else if (event.key === "End") {
          event.preventDefault();
          move(options.length - 1);
        }
      }}
    >
      {options.map((option, index) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.id)}
            className={cn(
              "rounded-full px-3 py-1 text-buzzLabel",
              MOTION.transitionColors,
              focusRingClass,
              selected
                ? "bg-accent font-medium text-on-accent"
                : "text-muted hover:text-primary",
              disabled && "cursor-not-allowed opacity-60",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
