import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { TEXT } from "../../theme/tokens";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";

/**
 * Page title block. Pen `Page / Head`: optional kicker in yellow, title,
 * support line, actions. `back` is the pen's back link (arrow leads the label).
 */
export function PageHeader({
  kicker,
  title,
  description,
  actions,
  back,
  className,
  descriptionClassName,
  align = "end",
}: {
  kicker?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
  className?: string;
  /**
   * Extra classes for the support line. The 8px step suits a one-line subtitle;
   * a quoted block with its own left rule needs more air above it to read as a
   * separate voice rather than a second line of the title.
   */
  descriptionClassName?: string;
  /**
   * Cross-axis alignment of the action cluster. `end` sits the actions on the
   * last line of the title block, which is right for a one-line description.
   * `start` keeps them beside the title when the description runs to several
   * lines and bottom-aligning would strand them far below the title.
   */
  align?: "start" | "end";
}) {
  return (
    <header className={cn("mb-6 flex flex-col gap-3", className)}>
      {back}
      <div
        className={cn(
          "flex flex-wrap justify-between gap-4",
          align === "start" ? "items-start" : "items-end",
        )}
      >
        <div className="min-w-0">
          {kicker ? (
            <p className="mb-2 text-xs font-medium tracking-[0.04em] text-accent">
              {kicker}
            </p>
          ) : null}
          <h1 className={TEXT.h1}>{title}</h1>
          {description ? (
            <p
              className={cn(
                TEXT.bodyLong,
                "mt-2 max-w-2xl text-buzz-inkMuted",
                descriptionClassName,
              )}
            >
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

/** Pen `Link / Back`. The arrow leads the label. */
export function BackLink({
  to,
  children,
  className,
}: {
  to: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "inline-flex items-center gap-2 self-start text-sm text-buzz-inkMuted transition hover:text-buzz-fg",
        focusRingClass,
        className,
      )}
    >
      <ArrowLeft size={14} aria-hidden />
      {children}
    </Link>
  );
}
