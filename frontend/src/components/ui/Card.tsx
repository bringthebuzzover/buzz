import type { HTMLAttributes, ReactNode } from "react";
import { PAD, SURFACE, TEXT, type PadStep, type SurfaceKind } from "../../theme/tokens";
import { cn } from "../../theme/cn";

/**
 * The surface primitive. Before this existed, cards were assembled per file,
 * which is why the app carried 11 `rounded-*` variants and 5 shadow families —
 * often two or three inside a single component tree.
 *
 * Pick `kind` by role (see `SURFACE`), not by how it looks today.
 */
export function Card({
  kind = "card",
  pad = "card",
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  kind?: SurfaceKind;
  pad?: PadStep | "none";
}) {
  return (
    <div
      className={cn(SURFACE[kind], pad !== "none" && PAD[pad], className)}
      {...rest}
    >
      {children}
    </div>
  );
}

/**
 * Card title + optional supporting line. `max-w-prose` on the description is
 * deliberate: uncapped panel descriptions were running ~1150px on wide admin
 * screens.
 */
export function CardHeader({
  title,
  description,
  actions,
  className,
  headingLevel = 3,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** `2` when the card title is the page title block's only heading below `h1`. */
  headingLevel?: 2 | 3;
}) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-start justify-between gap-4", className)}>
      {/*
       * `lg:` not `sm:`. The narrowest caller is the brand dashboard's right
       * column — 1fr of a 1.6fr/1fr split, ~219px of content at 768 — where a
       * zero-basis flex-1 title collapses to a few characters per line. Below
       * lg the title keeps its natural width and the actions wrap beneath it.
       */}
      <div className="lg:min-w-0 lg:flex-1">
        {headingLevel === 2 ? (
          <h2 className={TEXT.h3}>{title}</h2>
        ) : (
          <h3 className={TEXT.h3}>{title}</h3>
        )}
        {description && (
          <p className={cn(TEXT.meta, "mt-1 max-w-prose")}>{description}</p>
        )}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2 lg:shrink-0">{actions}</div>}
    </div>
  );
}

/** Pen `Stat`: a quiet label over a big number on a paper-04 tile. */
export function StatCard({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <Card kind="stat" pad="default" className="flex min-w-0 flex-col gap-3">
      <p className={cn(TEXT.body, "text-quiet")}>{label}</p>
      <p className={cn(TEXT.h2, "leading-none tabular-nums")}>{value}</p>
    </Card>
  );
}
