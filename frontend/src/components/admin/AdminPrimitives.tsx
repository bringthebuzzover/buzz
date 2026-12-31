/**
 * Shared presentational pieces for the admin panel.
 *
 * Denser than the marketing components on purpose: small type, tight rows, and
 * coral reserved for primary actions and non-zero counts so a page full of zeros
 * reads as calm. Same `buzz-*` palette as the rest of the app — no new colors.
 */
import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useCallback,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { STAGE_LABELS, STATUS_LABELS } from "./labels";
import { Button, Checkbox, ErrorBanner, LinkButton } from "../forms/controls";
import { Card, CardHeader } from "../ui/Card";
import { CompactEmptyState } from "../ui/EmptyState";
import { PageHeader, BackLink } from "../ui/PageHeader";
import { tableHeadClass } from "../ui/Table";
import { filterChipClass } from "../ui/navItem";
import { StatePanel } from "../ui/StatePanel";
import { GAP, SURFACE, TEXT } from "../../theme/tokens";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";

/** Admin call sites keep `good`/`bad`. Mapped onto pen badge kinds. */
type Tone = "neutral" | "good" | "warn" | "bad" | "onWarm";

type BadgeKind = "done" | "live" | "attention" | "quiet" | "danger" | "onWarm";

const BADGE_CLASS: Record<BadgeKind, string> = {
  /** Active / approved / published: paper-08, paper dot. */
  done: "border-transparent bg-buzz-paper08 text-primary",
  /** Waiting on us: yellow wash, yellow dot. */
  live: "border-transparent bg-accent-wash text-accent",
  /** In progress: yellow line, yellow dot, no fill. */
  attention: "border-buzz-yellowLine bg-transparent text-accent",
  /** Closed / draft / quiet: paper-08, quiet type. */
  quiet: "border-transparent bg-buzz-paper08 text-quiet",
  danger: "border-buzz-dangerLine bg-buzz-dangerFaded text-buzz-danger",
  /**
   * Full-saturation accent fill, named for where it is needed: a badge sitting
   * on SURFACE.cardWarm, where the `live` yellow-on-yellow has no edge. Not a
   * general status tone — it says "on a warm surface", not "this status".
   */
  onWarm: "border-transparent bg-accent text-on-accent",
};

function badgeKindForStatus(status: string): BadgeKind {
  if (
    status === "active" ||
    status === "approved" ||
    status === "published" ||
    status === "converted" ||
    status === "accepted"
  ) {
    return "done";
  }
  if (status === "denied" || status === "erased") return "danger";
  if (
    status === "pending_approval" ||
    status === "pending_review" ||
    status === "received" ||
    status === "applied"
  ) {
    return "live";
  }
  if (
    status === "pending_org_profile" ||
    status === "draft" ||
    status === "hidden" ||
    status === "wrapped"
  ) {
    return "quiet";
  }
  if (
    status.startsWith("pending") ||
    status.startsWith("awaiting")
  ) {
    return "attention";
  }
  return "quiet";
}

const TONE_KIND: Record<Tone, BadgeKind> = {
  neutral: "quiet",
  good: "done",
  warn: "live",
  bad: "danger",
  onWarm: "onWarm",
};

function AdminBadge({
  kind,
  dot = true,
  children,
}: {
  kind: BadgeKind;
  dot?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1 font-medium",
        // Chip scale, per the kit's 12px badge rank.
        TEXT.micro,
        BADGE_CLASS[kind],
      )}
    >
      {dot ? (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden />
      ) : null}
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  const kind = badgeKindForStatus(status);
  return (
    <AdminBadge kind={kind} dot={kind !== "danger"}>
      {STATUS_LABELS[status] ?? status.replace(/_/g, " ")}
    </AdminBadge>
  );
}

export function Pill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  const kind = TONE_KIND[tone];
  return (
    <AdminBadge kind={kind} dot={kind === "live" || kind === "done" || kind === "attention"}>
      {children}
    </AdminBadge>
  );
}

export { entityLinkClass } from "../ui/navItem";

/** Quiet text actions in a table row (View as, Open, Remove). */
export const rowActionClass = cn(
  "text-sm text-muted hover:text-primary",
  focusRingClass,
);

/** Apply-time claimed handle not confirmed yet. Hidden once Active — Graph bind confirms. */
export function UnconfirmedIgChip() {
  return (
    <AdminBadge kind="attention" dot={false}>
      Unconfirmed IG
    </AdminBadge>
  );
}

export function IgBindMismatchChip() {
  return <AdminBadge kind="live">IG bind mismatch</AdminBadge>;
}

/** Drop stage. Live wash while applying, yellow line while it is moving, quiet when draft or wrapped. */
export function StagePill({ stage }: { stage: string }) {
  let kind: BadgeKind = "quiet";
  if (stage === "applying") kind = "live";
  else if (stage === "upcoming" || stage === "selecting" || stage === "live") {
    kind = "attention";
  }
  return (
    <AdminBadge kind={kind}>
      {STAGE_LABELS[stage] ?? stage.replace(/_/g, " ")}
    </AdminBadge>
  );
}

/**
 * Count on a warning or health row. Pen: 40px-wide numeral, yellow when the
 * row needs a person, quiet when the count is clear. Not a circle.
 */
export function CountMark({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  const hot = tone === "warn" || tone === "bad" || tone === "good";
  return (
    <span
      className={cn(
        "inline-flex w-10 shrink-0 text-xl font-medium tabular-nums",
        hot ? "text-accent" : "text-quiet",
      )}
    >
      {children}
    </span>
  );
}

export function PageHeading({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return <PageHeader title={title} description={subtitle} actions={actions} />;
}

/** Pen `Link / Back`. Arrow leads the label. */
export function AdminBackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <BackLink to={to} className="mb-5">
      {children}
    </BackLink>
  );
}

export function Panel({
  title,
  description,
  actions,
  headingLevel,
  className,
  children,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card
      kind="panel"
      pad="none"
      className={cn("mb-8 overflow-hidden", className)}
    >
      {title && (
        <header className="px-6 pt-6">
          <CardHeader
            title={title}
            description={description}
            actions={actions}
            headingLevel={headingLevel}
            className="mb-0"
          />
        </header>
      )}
      {children}
    </Card>
  );
}

/**
 * Below `md`, rows become hybrid cards (title + 2-col labeled facts + actions).
 * Desktop stays a table. Labels come from `headers` so pages do not duplicate copy.
 */
function withHybridCellMeta(
  headers: readonly string[],
  children: ReactNode,
): ReactNode {
  const last = headers.length - 1;
  return Children.map(children, (row) => {
    if (!isValidElement<{ children?: ReactNode }>(row)) return row;
    // JSX whitespace between <Cell>s is a child. Index only real cells or
    // labels attach to the wrong column (title would show "University", etc.).
    let cellIndex = 0;
    const cells = Children.map(row.props.children, (cell) => {
      if (!isValidElement(cell) || cell.type !== Cell) return cell;
      const i = cellIndex++;
      const header = headers[i] ?? "";
      return cloneElement(cell as ReactElement<CellProps>, {
        label: header || undefined,
        isTitle: i === 0,
        isActions: i === last && header === "",
      });
    });
    return cloneElement(row, { children: cells });
  });
}

export function AdminTable({
  headers,
  children,
  empty,
  isEmpty,
  inPanel = false,
  clearFilters = false,
  cards,
}: {
  headers: readonly string[];
  children: ReactNode;
  empty: string;
  isEmpty: boolean;
  inPanel?: boolean;
  clearFilters?: boolean;
  /**
   * Phone layout for a page whose columns don't survive the hybrid grid.
   * Pass a list of cards and the table is desktop-only; omit it and the
   * existing hybrid rows are untouched.
   */
  cards?: ReactNode;
}) {
  if (isEmpty) {
    return (
      <CompactEmptyState
        className={inPanel ? "mx-3 my-4" : undefined}
        action={
          clearFilters ? (
            <LinkButton to={{ search: "" }} variant="ghost" size="compact">
              Clear filters
            </LinkButton>
          ) : undefined
        }
      >
        {empty}
      </CompactEmptyState>
    );
  }

  return (
    <div className="md:overflow-x-auto">
      {cards ? (
        <div className="flex flex-col gap-3 md:hidden">{cards}</div>
      ) : null}
      <table className={cn("w-full text-left text-sm max-md:block", cards ? "max-md:hidden" : undefined)}>
        <thead className="max-md:hidden">
          <tr>
            {headers.map((header, i) => (
              <th
                key={header || `actions-${i}`}
                className={tableHeadClass}
              >
                {/* A blank header is a deliberate spacer for an actions column. */}
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:flex max-md:flex-col max-md:gap-3 max-md:p-3">
          {withHybridCellMeta(headers, children)}
        </tbody>
      </table>
    </div>
  );
}

export function Row({
  children,
  attention = false,
}: {
  children: ReactNode;
  /**
   * Warm surface for a record that is waiting on a decision: the same
   * SURFACE.cardWarm the phone card uses, so the table and list agree.
   */
  attention?: boolean;
}) {
  return (
    <tr
      className={cn(
        "border-b border-line align-middle last:border-0",
        attention ? "bg-accent-wash" : "hover:bg-buzz-paper04",
        "buzz-admin-table-row max-md:grid max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-3 max-md:rounded-buzzBoard max-md:border max-md:border-line max-md:p-4",
        attention && "max-md:bg-accent-wash",
      )}
    >
      {children}
    </tr>
  );
}

type CellProps = {
  children: ReactNode;
  muted?: boolean;
  align?: "left" | "right";
  /** Injected by AdminTable from `headers`. */
  label?: string;
  isTitle?: boolean;
  isActions?: boolean;
};

export function Cell({
  children,
  muted = false,
  align = "left",
  label,
  isTitle = false,
  isActions = false,
}: CellProps) {
  const showLabel = Boolean(label) && !isTitle && !isActions;
  return (
    <td
      className={cn(
        "px-4 py-4 text-sm text-primary",
        muted && "text-quiet",
        align === "right" && "text-right",
        // Grid items default to min-width:auto and will blow out the 375px
        // card; wrap long emails / handles instead of clipping in the Panel.
        "max-md:flex max-md:min-w-0 max-md:flex-col max-md:gap-0.5 max-md:break-words max-md:px-0 max-md:py-0",
        isTitle && "max-md:col-span-2 max-md:text-base max-md:font-medium",
        isActions &&
          "max-md:col-span-2 max-md:flex-row max-md:flex-wrap max-md:justify-end",
      )}
    >
      {showLabel ? (
        <span className={cn(TEXT.micro, "hidden max-md:block")}>{label}</span>
      ) : null}
      {children}
    </td>
  );
}

/** Status/stage filter chips. Each chip is a real link so views are shareable. */
export function FilterChips({
  options,
  active,
  basePath,
  param,
}: {
  options: ReadonlyArray<{ value: string | null; label: string }>;
  active: string | null;
  basePath: string;
  param: string;
}) {
  const [searchParams] = useSearchParams();
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {options.map((option) => {
        const selected = option.value === active;
        const next = new URLSearchParams(searchParams);
        if (option.value) next.set(param, option.value);
        else next.delete(param);
        const qs = next.toString();
        const to = qs ? `${basePath}?${qs}` : basePath;
        return (
          <Link
            key={option.label}
            to={to}
            className={filterChipClass(selected)}
          >
            {option.label}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * Width of a `FilterSelect` / `FilterMultiSelect` panel, in px, so a trigger can
 * decide whether a left-anchored panel would hang off the viewport.
 */
const PANEL_WIDTH = 240;

/** Panel class shared by every filter dropdown so they cannot drift apart. */
const FILTER_PANEL_CLASS = cn(
  "absolute z-buzzDrawer mt-2 flex flex-col p-2",
  SURFACE.inset,
  "bg-surface-pop shadow-buzz",
  GAP.tight,
  "max-w-[calc(100vw-2rem)]",
);

/**
 * Dropdown for mutually exclusive list filters. Same trigger chip as
 * `FilterMultiSelect` so a filter row reads as one control family, but one
 * choice at a time; the trigger names the current choice, or the dimension
 * ("Status") while everything is shown. URL owned by caller.
 */
export function FilterSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: string | null; label: string }>;
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  /** Anchor right when a left-anchored panel would hang off the viewport. */
  const [alignRight, setAlignRight] = useState(false);
  /** Which option the keyboard is on while the list is open. */
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = options.find((option) => option.value === value);
  const summary = current && current.value ? current.label : label;

  const toggleOpen = () => {
    if (!open) {
      const box = triggerRef.current?.getBoundingClientRect();
      setAlignRight(Boolean(box && box.left + PANEL_WIDTH > window.innerWidth - 8));
      // Open on the current choice, so the first arrow key moves from there.
      const selected = options.findIndex((option) => option.value === value);
      setActiveIndex(selected >= 0 ? selected : 0);
    }
    setOpen((prev) => !prev);
  };

  const choose = useCallback(
    (index: number) => {
      const option = options[index];
      if (!option) return;
      onChange(option.value);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [options, onChange],
  );

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    // Arrows move, Enter picks, Escape closes — the same keyboard contract
    // SegmentedControl gives for the same choose-one-of-N job.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (!rootRef.current?.contains(event.target as Node)) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        // Focus stays on the trigger; the listbox reports the active row
        // through aria-activedescendant, so the panel never steals focus.
        setActiveIndex((prev) => (prev + delta + options.length) % options.length);
        return;
      }
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        setActiveIndex(event.key === "Home" ? 0 : options.length - 1);
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        const target = event.target as HTMLElement | null;
        // Let a focused option handle its own click; otherwise pick the
        // keyboard-active row. `target` can be `document` itself, which has no
        // getAttribute.
        if (target?.getAttribute?.("role") === "option") return;
        event.preventDefault();
        choose(activeIndex);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, activeIndex, options, value, choose]);

  return (
    <div ref={rootRef} className="relative min-w-0 shrink">
      <button
        ref={triggerRef}
        type="button"
        // Focus never leaves the trigger, so ARIA requires the active option
        // to be reported here rather than on the listbox, which is a sibling.
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined}
        aria-label={label}
        onClick={toggleOpen}
        className={cn(
          filterChipClass(Boolean(value)),
          // Never truncate and never wrap inside the pill: the chosen value is
          // the point of the control. The row wraps whole chips instead.
          "max-w-full",
        )}
      >
        <span className="min-w-0">{summary}</span>
        <ChevronDown size={12} className="ml-1 shrink-0" aria-hidden />
      </button>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className={cn(FILTER_PANEL_CLASS, alignRight ? "right-0" : "left-0")}
          style={{ width: PANEL_WIDTH }}
        >
          {options.map((option, index) => {
            const selected = option.value === value;
            return (
              <button
                key={option.label}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-selected={selected}
                tabIndex={-1}
                onClick={() => choose(index)}
                onMouseEnter={() => setActiveIndex(index)}
                className={cn(
                  "rounded-buzzControl px-3 py-2 text-left text-primary",
                  TEXT.body,
                  focusRingClass,
                  // The active row is what aria-activedescendant points at, so
                  // it has to be visible or the arrow keys look dead.
                  index === activeIndex && "bg-buzz-paper08",
                  selected && "bg-accent-wash text-accent",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Dropdown multiselect for combinable admin list filters (URL owned by caller). */
export function FilterMultiSelect({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  selected: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selectedSet = new Set(selected);
  const orderedSelected = options.filter((option) => selectedSet.has(option.value));

  let summary = label;
  if (orderedSelected.length === 1) {
    summary = orderedSelected[0].label;
  } else if (orderedSelected.length > 1) {
    summary = `${orderedSelected[0].label} +${orderedSelected.length - 1}`;
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggle = (value: string) => {
    if (selectedSet.has(value)) {
      onChange(selected.filter((item) => item !== value));
      return;
    }
    onChange([...selected, value]);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((prev) => !prev)}
        className={filterChipClass(selected.length > 0)}
      >
        {summary}
        <ChevronDown size={12} className="ml-1" aria-hidden />
      </button>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-multiselectable="true"
          aria-label={label}
          className={cn(FILTER_PANEL_CLASS, "left-0")}
          style={{ width: 280 }}
        >
          {options.map((option) => {
            const checked = selectedSet.has(option.value);
            return (
              <div
                key={option.value}
                className={cn(
                  "rounded-buzzControl p-3 text-primary",
                  checked ? "bg-accent-wash" : "hover:bg-buzz-paper08",
                )}
              >
                <Checkbox
                  role="option"
                  aria-selected={checked}
                  checked={checked}
                  onChange={() => toggle(option.value)}
                  label={
                    <span className="text-sm">{option.label}</span>
                  }
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Field({
  label,
  span = 1,
  className,
  children,
}: {
  label: string;
  span?: 1 | 2;
  /** Cell padding and dividers when `Field` is the direct child of a `dl`. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(span === 2 && "lg:col-span-2", className)}>
      <dt className="text-xs text-quiet">{label}</dt>
      <dd className="mt-1 break-words text-sm text-primary">
        {children}
      </dd>
    </div>
  );
}

export function FieldGrid({
  children,
  columns = 3,
}: {
  children: ReactNode;
  columns?: 2 | 3 | 4 | 5;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-1 gap-5 px-6 py-5 sm:grid-cols-2",
        columns === 3 && "lg:grid-cols-3",
        columns === 4 && "lg:grid-cols-4",
        columns === 5 && "lg:grid-cols-5",
      )}
    >
      {children}
    </dl>
  );
}

export function QueryState({
  isPending,
  isError,
  label,
}: {
  isPending: boolean;
  isError: boolean;
  label: string;
}) {
  if (isPending) {
    return <StatePanel>Loading {label}…</StatePanel>;
  }
  if (isError) {
    return <StatePanel tone="danger">Could not load {label}.</StatePanel>;
  }
  return null;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="mb-4">
      <ErrorBanner>{children}</ErrorBanner>
    </div>
  );
}

export function ActionButton({
  children,
  onClick,
  disabled,
  variant = "secondary",
  quiet = false,
  testId,
  className,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "danger";
  /** Table-row action: paper-60 text, no pill. Detail-page actions stay pills. */
  quiet?: boolean;
  testId?: string;
  className?: string;
}) {
  const variants = {
    primary: "primary",
    secondary: "outline",
    danger: "danger",
  } as const;
  return (
    <Button
      type="button"
      variant={quiet ? "ghost" : variants[variant]}
      size="compact"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        quiet &&
          "h-auto border-0 bg-transparent px-0 text-sm text-muted hover:bg-transparent hover:text-primary",
        className,
      )}
    >
      {children}
    </Button>
  );
}

/** Heading chrome (hide, erase): icon only, no circle; fill on hover. */
export function HeadingIconButton({
  children,
  onClick,
  disabled,
  testId,
  className,
  "aria-label": ariaLabel,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
  className?: string;
  "aria-label": string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="compact"
      data-testid={testId}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "h-10 w-10 border-primary p-0 text-primary hover:bg-primary hover:text-on-accent hover:no-underline",
        className,
      )}
    >
      {children}
    </Button>
  );
}
