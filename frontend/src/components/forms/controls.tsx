import {
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2, X } from "lucide-react";
import { Link, type LinkProps } from "react-router-dom";
import {
  fieldClass,
  fieldErrorClass,
  fieldHintClass,
  fieldLabelClass,
  fieldLabelCompactClass,
  focusRingClass,
  selectChevronClass,
  selectWrapClass,
  textAreaClass,
  type ControlSize,
} from "../../theme/controls";
import FieldError from "./FieldError";
import { TONE, type Tone } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import {
  Calendar,
  CalendarGrid,
  DatePicker,
  DateRangePicker,
  DateTimePicker,
  PickerField,
  TimeList,
  TimePicker,
  type CalendarGridProps,
  type CalendarProps,
  type DatePickerProps,
  type DateRange,
  type DateRangePickerProps,
  type DateTimePickerProps,
  type PickerFieldProps,
  type TimeListProps,
  type TimePickerProps,
} from "../ui/Calendar";

export {
  Calendar,
  CalendarGrid,
  DatePicker,
  DateRangePicker,
  DateTimePicker,
  PickerField,
  TimeList,
  TimePicker,
  type CalendarGridProps,
  type CalendarProps,
  type DatePickerProps,
  type DateRange,
  type DateRangePickerProps,
  type DateTimePickerProps,
  type PickerFieldProps,
  type TimeListProps,
  type TimePickerProps,
};

export { fieldClass, fieldLabelClass, fieldLabelCompactClass };

function FieldLabel({
  htmlFor,
  size,
  children,
}: {
  htmlFor?: string;
  size: ControlSize;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={size === "compact" ? fieldLabelCompactClass : fieldLabelClass}
    >
      {children}
    </label>
  );
}

function joinDescribedBy(
  ...parts: Array<string | undefined>
): string | undefined {
  const value = parts
    .flatMap((part) => (part ? part.split(/\s+/) : []))
    .filter(Boolean);
  return value.length ? value.join(" ") : undefined;
}

/**
 * Stable id for the control, plus hint/error ids. A caller `aria-describedby`
 * is merged in so an external error (org apply) does not drop the hint.
 */
function useDescribedField(
  id: string | undefined,
  hint: ReactNode | undefined,
  error: string | undefined,
  ariaDescribedBy: string | undefined,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = hint ? `${fieldId}-hint` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy = joinDescribedBy(
    error ? errorId : hintId,
    ariaDescribedBy,
  );
  return { fieldId, hintId, errorId, describedBy };
}

export function TextField({
  id,
  label,
  hint,
  error,
  size = "default",
  /** Static leading text drawn inside the box, e.g. the `@` of a handle. */
  prefix,
  className,
  "aria-describedby": ariaDescribedBy,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label?: ReactNode;
  /** Quiet helper under the field. Hidden while `error` is set. */
  hint?: ReactNode;
  error?: string;
  size?: ControlSize;
  prefix?: ReactNode;
}) {
  const { fieldId, hintId, errorId, describedBy } = useDescribedField(
    id,
    hint,
    error,
    ariaDescribedBy,
  );
  return (
    <div>
      {label && (
        <FieldLabel htmlFor={fieldId} size={size}>
          {label}
        </FieldLabel>
      )}
      {prefix ? (
        // The box is the wrapper so the prefix sits on the field's own fill and
        // shares its focus edge; the input itself goes transparent and borderless.
        <div
          className={cn(
            fieldClass[size],
            "flex items-center gap-1",
            error && fieldErrorClass,
          )}
        >
          <span className="shrink-0 text-sm text-quiet" aria-hidden>
            {prefix}
          </span>
          <input
            className="min-w-0 flex-1 bg-transparent text-sm text-primary outline-none placeholder:text-quiet"
            {...props}
            id={fieldId}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
          />
        </div>
      ) : (
        <input
          className={cn(fieldClass[size], error && fieldErrorClass, className)}
          {...props}
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      )}
      {error ? <FieldError id={errorId ?? `${fieldId}-error`} message={error} /> : null}
      {hint && !error ? (
        <p id={hintId} className={fieldHintClass}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextArea({
  id,
  label,
  hint,
  error,
  size = "default",
  resizable = false,
  className,
  wrapperClassName,
  "aria-describedby": ariaDescribedBy,
  ...props
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "size"> & {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string;
  size?: ControlSize;
  wrapperClassName?: string;
  /**
   * Off by default: the OS resize grabber was the last piece of native chrome
   * left on the auth surfaces. Opt in where a user genuinely needs more room.
   */
  resizable?: boolean;
}) {
  const { fieldId, hintId, errorId, describedBy } = useDescribedField(
    id,
    hint,
    error,
    ariaDescribedBy,
  );
  return (
    <div className={wrapperClassName}>
      {label && (
        <FieldLabel htmlFor={fieldId} size={size}>
          {label}
        </FieldLabel>
      )}
      <textarea
        className={cn(
          textAreaClass[size],
          resizable ? "resize-y" : "resize-none",
          error && fieldErrorClass,
          className,
        )}
        {...props}
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      {error ? <FieldError id={errorId ?? `${fieldId}-error`} message={error} /> : null}
      {hint && !error ? (
        <p id={hintId} className={fieldHintClass}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function DateTimeField({
  id,
  name,
  label,
  size = "compact",
  className,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  min,
  max,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label?: ReactNode;
  size?: ControlSize;
}) {
  return (
    <DateTimePicker
      id={id}
      name={name}
      label={label}
      size={size}
      className={className}
      value={value !== undefined ? String(value) : undefined}
      defaultValue={
        defaultValue !== undefined ? String(defaultValue) : undefined
      }
      onChange={onChange as any}
      disabled={disabled}
      required={required}
      min={min !== undefined ? String(min) : undefined}
      max={max !== undefined ? String(max) : undefined}
      {...(props as any)}
    />
  );
}

/**
 * Native `<select>` on purpose: it keeps the OS picker on mobile (better than
 * any custom listbox on a phone), stays accessible for free, and keeps
 * `selectOption` working in E2E. Only the chrome is ours — `appearance-none`
 * plus our own chevron.
 */
export function Select({
  id,
  label,
  hint,
  error,
  size = "default",
  className,
  children,
  "aria-describedby": ariaDescribedBy,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string;
  size?: ControlSize;
}) {
  const { fieldId, hintId, errorId, describedBy } = useDescribedField(
    id,
    hint,
    error,
    ariaDescribedBy,
  );
  return (
    <div>
      {label && (
        <FieldLabel htmlFor={fieldId} size={size}>
          {label}
        </FieldLabel>
      )}
      <div className={selectWrapClass}>
        <select
          className={cn(
            fieldClass[size],
            "cursor-pointer appearance-none pr-10",
            error && fieldErrorClass,
            className,
          )}
          {...props}
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        >
          {children}
        </select>
        <svg
          className={selectChevronClass}
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
            clipRule="evenodd"
          />
        </svg>
      </div>
      {error ? <FieldError id={errorId ?? `${fieldId}-error`} message={error} /> : null}
      {hint && !error ? (
        <p id={hintId} className={fieldHintClass}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export { Checkbox } from "./Checkbox";
export { Radio } from "../ui/Radio";

/**
 * One button contract for the whole app.
 *
 * `self-center` matters: `AUTH_SHELL.center` is a stretching flex column, so
 * without it a hugging CTA rendered full-bleed with padding sized for a
 * hugging button. `fullWidth` is how a form submit opts back in.
 *
 * Pen pills: primary is yellow with ink type (40px), secondary is the dark pill
 * (36px, paper-09 line), ghost and outline are the stroked 44px pill, danger
 * is the solid red pill. Labels on yellow are `on-accent` (#0b0b0b, 13.4:1).
 * Light paper type on yellow is 1.29:1 and is not used.
 *
 * Disabled is a designed state, not `opacity` alone.
 */
const GHOST_PILL =
  "h-11 border border-primary bg-transparent px-6 text-sm text-primary hover:border-accent hover:bg-accent hover:text-on-accent disabled:border-transparent disabled:bg-transparent disabled:text-quiet";

export const buttonVariants = cva(
  `inline-flex select-none items-center justify-center gap-2 self-center whitespace-nowrap rounded-full font-normal cursor-pointer transition-all duration-100 active:scale-95 motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:active:scale-100 ${focusRingClass}`,
  {
    variants: {
      variant: {
        // Pen Pill / Yellow: 40px, 14px, weight 400.
        primary:
          "h-10 bg-accent px-4 text-sm text-on-accent hover:bg-buzz-yellowHover active:bg-buzz-yellowHover focus-visible:bg-buzz-yellowHover disabled:bg-buzz-neutral disabled:text-quiet",
        // Pen Pill / Dark: 36px, paper-09 line; inverts to solid yellow pill on hover and scales on click.
        secondary:
          "h-9 border border-line bg-buzz-inkBtn px-3.5 text-xs text-primary hover:border-accent hover:bg-accent hover:text-on-accent active:border-buzz-yellowHover active:bg-buzz-yellowHover active:text-on-accent disabled:border-transparent disabled:bg-buzz-neutral disabled:text-quiet",
        // Pen Pill / Ghost: 44px, paper stroke, padding 24. `outline` keeps the old name.
        outline: GHOST_PILL,
        ghost: GHOST_PILL,
        // Pen Pill / Danger: 40px, solid red, paper label, weight 400.
        danger:
          "h-10 bg-buzz-dangerFill px-4 text-sm text-primary hover:bg-buzz-dangerInk hover:text-on-accent active:bg-buzz-dangerInk disabled:bg-buzz-neutral disabled:text-quiet",
      },
      size: {
        default: "",
        compact: "h-9 px-3 text-xs",
        /** 48px. Only for a button sitting on the same row as a field. */
        field: "h-12 px-4 text-sm",
      },
      fullWidth: {
        true: "w-full",
        false: "",
      },
    },
    defaultVariants: { variant: "primary", size: "default", fullWidth: false },
  },
);

export type ButtonVariants = VariantProps<typeof buttonVariants>;

export function Button({
  variant,
  size,
  fullWidth,
  className,
  loading = false,
  loadingLabel,
  disabled,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> &
  ButtonVariants & {
    /** Disables the control and shows `loadingLabel` while a submit is in flight. */
    loading?: boolean;
    loadingLabel?: ReactNode;
  }) {
  const busy = Boolean(loading);
  return (
    <button
      className={cn(buttonVariants({ variant, size, fullWidth }), className)}
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy && loadingLabel != null ? (
        <>
          {/* A spinner plus the label: the swap alone reads as a different
              button, not as the same one working. On the yellow pill the
              spinner keeps the accent so busy reads as active, not disabled. */}
          <Loader2
            size={16}
            className={cn(
              "shrink-0 animate-spin motion-reduce:animate-none",
              (variant ?? "primary") === "primary" && "text-accent",
            )}
            aria-hidden
          />
          {loadingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}

/**
 * Router link that looks exactly like a `Button`. Marketing CTAs and success
 * screens used to hand-roll coral fills with their own padding and radius;
 * this keeps them navigable (real `href`, middle-clickable) and on-system.
 */
export function LinkButton({
  variant,
  size,
  fullWidth,
  className,
  ...props
}: LinkProps & ButtonVariants) {
  return (
    <Link
      className={cn(buttonVariants({ variant, size, fullWidth }), className)}
      {...props}
    />
  );
}

/** Same, for external/`mailto:` destinations. */
export function AnchorButton({
  variant,
  size,
  fullWidth,
  className,
  children,
  ...props
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & ButtonVariants) {
  return (
    <a
      className={cn(buttonVariants({ variant, size, fullWidth }), className)}
      {...props}
    >
      {children}
    </a>
  );
}

/**
 * Status banner. `ErrorBanner` kept its name and role (`alert`) because it is
 * used in ~20 places; success and warning now share its box instead of each
 * page inventing a green or amber wash from the stock palette.
 */
export function Banner({
  tone,
  className,
  children,
}: {
  tone: Tone;
  className?: string;
  children: ReactNode;
}) {
  if (!children) return null;
  return (
    <div
      className={cn(
        "rounded-buzzControl border px-3 py-2 text-sm font-medium",
        TONE[tone],
        className,
      )}
      role={tone === "danger" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

export function ErrorBanner({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <Banner tone="danger" className="text-center">
      {children}
    </Banner>
  );
}

/**
 * Pen Notice. Accent is the yellow wash used for a real success. Neutral is
 * the info note: paper-08 fill, paper-09 line, paper text. Danger is the
 * failure note: it also takes a bold heading and an optional dismiss control,
 * which is what a recoverable error needs (a bare sentence cannot say what
 * broke and how to retry in one line).
 */
export function Notice({
  tone = "neutral",
  title,
  onDismiss,
  dismissLabel = "Dismiss",
  children,
  icon,
}: {
  tone?: "neutral" | "accent" | "success" | "danger";
  /** Bold first line. Only danger notices use it today. */
  title?: ReactNode;
  /** Renders a dismiss control. Omit for a notice the user cannot clear. */
  onDismiss?: () => void;
  dismissLabel?: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  if (!children && !title) return null;
  const accent = tone === "accent";
  const success = tone === "success";
  const danger = tone === "danger";
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-buzzField border px-4 py-4 text-sm text-primary",
        success
          ? "border-[#4ade80]/30 bg-[#4ade80]/15"
          : danger
            ? "border-buzz-dangerLine bg-buzz-dangerFaded"
            : accent
              ? "border-buzz-yellowLine bg-accent-wash"
              : "border-line bg-buzz-paper08",
      )}
      role={danger ? "alert" : "status"}
    >
      {icon ? (
        <span
          className={cn(
            "flex h-[1.25rem] shrink-0 items-center",
            success && "text-[#4ade80]",
            danger && "text-buzz-danger",
          )}
        >
          {icon}
        </span>
      ) : (
        <span
          className={cn(
            "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
            success
              ? "bg-[#4ade80]"
              : danger
                ? "bg-buzz-danger"
                : accent
                  ? "bg-accent"
                  : "bg-quiet",
          )}
          aria-hidden
        />
      )}
      <div className="min-w-0 flex-1">
        {title ? (
          <p className={cn("font-medium", danger && "text-buzz-danger")}>
            {title}
          </p>
        ) : null}
        {children ? (
          <p className={cn(title ? "mt-1" : false, "text-primary")}>{children}</p>
        ) : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className={cn(
            "-m-1 shrink-0 rounded-full p-1 text-quiet transition hover:bg-buzz-paper08 hover:text-primary",
            focusRingClass,
          )}
        >
          <X size={16} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/** Pen Notice, accent tone. Not the paper success chip. */
export function SuccessBanner({
  children,
  icon,
}: {
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <Notice tone="accent" icon={icon}>
      {children}
    </Notice>
  );
}

export function WarningBanner({ children }: { children: ReactNode }) {
  return <Banner tone="warn">{children}</Banner>;
}
