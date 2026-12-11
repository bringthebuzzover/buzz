/**
 * /admin/requests/:id — the brand's request beside the draft drop it becomes
 * (buzz-ops engineering/plans/archive/2026-seeded-launch.md Phase B).
 *
 * Layout intent: this is an admin workbench, not a brand-facing receipt. It
 * reads top to bottom in the order the admin actually works:
 *
 *   1. Who asked, what state it is in, and the brief itself — the brand's own
 *      words, quoted under the title. Nothing is a panel that you cannot act in.
 *   2. Three decision facts (deadline, allocation, location) as one compact
 *      strip, so the admin sees what the brand asked for in one glance without
 *      a row of equal-weight cards.
 *   3. The form, with a publish-readiness bar in its header. The bar is the
 *      only place the gate is explained: six segments, what is missing, and the
 *      button that copies the request. Everything an organization sees lives
 *      below it and nothing repeats the requirement list.
 *
 * There is no side column on purpose. The old rail was shorter than the form,
 * which left a dead 300px column at every wide width; the reference is now a
 * band above the work, so the page fills its width at any height.
 *
 * Save and Publish stay in the page header. Prefill copies title, location,
 * hashtag, capacity, and total units only.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import {
  useAdminDrop,
  useAdminDropRequest,
  useCreateAdminDrop,
  usePatchAdminDropConfig,
  usePublishDrop,
  type AdminDropDetail,
  type AdminDropRequest,
} from "../../api/hooks/useAdminHooks";
import {
  ActionButton,
  AdminBackLink,
  ErrorNote,
  Field,
  FieldGrid,
  Panel,
  QueryState,
  StatusPill,
} from "../../components/admin/AdminPrimitives";
import { PageHeader } from "../../components/ui/PageHeader";
import { Chip } from "../../components/ui/Chip";
import { formatDate } from "../../components/admin/labels";
import { SuccessBanner } from "../../components/forms/controls";
import { Card } from "../../components/ui/Card";
import { TEXT } from "../../theme/tokens";
import {
  DropFormFields,
  dropToForm,
  emptyForm,
  isValidHeroImage,
  parseDropForm,
  dropFormError,
  type DropFormState,
} from "../../components/admin/DropForm";
import { cn } from "../../theme/cn";
import { focusRingClass } from "../../theme/controls";

/**
 * Copy logistics the brand already named. The org-facing description is left
 * untouched — the admin writes it. Missing optionals are left alone so a blank
 * ticket does not wipe capacity or a hashtag the admin already typed. Total
 * units are set only when both organization count and units per org exist.
 */
function applyRequestPrefill(
  form: DropFormState,
  ticket: {
    title?: string | null;
    location?: string | null;
    campaignHashtag?: string | null;
    orgCount?: number | null;
    unitsPerOrg?: number | null;
  },
): DropFormState {
  const next = { ...form };
  const title = ticket.title?.trim();
  if (title) next.title = title;
  const location = ticket.location?.trim();
  if (location) next.location = location;
  const hashtag = ticket.campaignHashtag?.trim();
  if (hashtag) next.hashtag = hashtag;
  if (ticket.orgCount != null) next.capacity = String(ticket.orgCount);
  if (ticket.orgCount != null && ticket.unitsPerOrg != null) {
    next.units = String(ticket.orgCount * ticket.unitsPerOrg);
  }
  return next;
}

/** Which fields a prefill carried, so the admin can see the brand's marks. */
function prefillLabels(ticket: AdminDropRequest): string[] {
  const out: string[] = [];
  if (ticket.title?.trim()) out.push("title");
  if (ticket.location?.trim()) out.push("location");
  if (ticket.campaignHashtag?.trim()) out.push("hashtag");
  if (ticket.orgCount != null) out.push("capacity");
  if (ticket.orgCount != null && ticket.unitsPerOrg != null) out.push("total units");
  return out;
}

function formatTargetDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Whole days from today to a `yyyy-mm-dd` target. Null when the date is absent
 * or not in that shape, so the strip can simply omit the hint.
 */
function daysUntil(iso: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!match) return null;
  const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function requiredReady(form: DropFormState): boolean {
  return (
    form.title.trim().length > 0 &&
    form.description.trim().length > 0 &&
    isValidHeroImage(form.image.trim()) &&
    form.location.trim().length > 0 &&
    Number.isInteger(Number(form.capacity)) &&
    Number(form.capacity) >= 1 &&
    Number.isFinite(new Date(form.openAt).getTime()) &&
    Number.isFinite(new Date(form.closeAt).getTime())
  );
}

type ChecklistItem = { key: string; short: string; done: boolean };

/**
 * The publish gate, itemised. `short` is the name used in the one-line
 * "missing …" summary; the window is a single entry because it is a single
 * control. The shared parser still has the final word on save: it also checks
 * the window order and the optional unit count.
 */
function publishChecklist(form: DropFormState): ChecklistItem[] {
  const openMs = new Date(form.openAt).getTime();
  const closeMs = new Date(form.closeAt).getTime();
  const windowReady =
    Number.isFinite(openMs) && Number.isFinite(closeMs) && openMs < closeMs;
  const capacity = Number(form.capacity);
  return [
    { key: "title", short: "title", done: form.title.trim().length > 0 },
    {
      key: "description",
      short: "description",
      done: form.description.trim().length > 0,
    },
    {
      key: "image",
      short: "hero image",
      done: isValidHeroImage(form.image.trim()),
    },
    {
      key: "location",
      short: "location",
      done: form.location.trim().length > 0,
    },
    {
      key: "capacity",
      short: "capacity",
      done: Number.isInteger(capacity) && capacity >= 1,
    },
    { key: "window", short: "dates", done: windowReady },
  ];
}

/**
 * A request value the brand left blank. "Not set" is the admin panel's existing
 * wording for an empty field; the chip is what it lacked — a mark, in the pen's
 * attention tone (yellow outline, no fill), so an empty fact cannot be mistaken
 * for a fact that simply reads quietly.
 */
function NotSet({ children = "Not set" }: { children?: ReactNode }) {
  return <Chip tone="pending">{children}</Chip>;
}

/** One decision fact in the strip: the kit's label/value pair, in a cell. */
function AskFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Field label={label} className="px-4 py-3">
      {children}
    </Field>
  );
}

/**
 * What the brand asked for, as one strip rather than five equal cards. Brand
 * and status belong to the page header — they are not facts the admin works
 * with, they are who and where in the queue this request is.
 */
function AskStrip({ ticket }: { ticket: AdminDropRequest }) {
  const days = daysUntil(ticket.targetDate);
  const orgs = ticket.orgCount;
  const each = ticket.unitsPerOrg;
  const total = orgs != null && each != null ? orgs * each : null;

  return (
    <dl
      className="mb-6 grid grid-cols-1 divide-y divide-line overflow-hidden rounded-buzzBoard border border-line sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      data-testid="request-facts"
    >
      <AskFact label="Live by">
        {ticket.targetDate ? (
          <>
            {formatTargetDate(ticket.targetDate)}
            {days != null ? (
              <span
                className={cn(
                  "ml-2 text-xs font-normal",
                  days < 0 ? "text-accent" : "text-quiet",
                )}
              >
                {days < 0
                  ? `${-days} ${-days === 1 ? "day" : "days"} overdue`
                  : days === 0
                    ? "today"
                    : days === 1
                      ? "tomorrow"
                      : `in ${days} days`}
              </span>
            ) : null}
          </>
        ) : (
          <NotSet />
        )}
      </AskFact>
      <AskFact label="Allocation">
        {total != null ? (
          <>
            <span className="tabular-nums">{total} units</span>
            <span className="ml-1.5 text-xs font-normal tabular-nums text-quiet">
              {orgs} {orgs === 1 ? "org" : "orgs"} × {each} each
            </span>
          </>
        ) : orgs != null ? (
          <span className="tabular-nums">
            {orgs} {orgs === 1 ? "org" : "orgs"}
          </span>
        ) : (
          <NotSet />
        )}
      </AskFact>
      <AskFact label="Location">
        {ticket.location?.trim() ? ticket.location : <NotSet />}
      </AskFact>
    </dl>
  );
}

/**
 * The card header doubles as the gate: one row with the title, six segments,
 * what is missing, and the button that copies the request. One band instead of
 * a heading stacked on a status bar, so the form starts 60px higher.
 */
function DraftHeader({
  checklist,
  onPrefill,
  busy,
  prefilled,
}: {
  checklist: ChecklistItem[];
  onPrefill: () => void;
  busy: boolean;
  prefilled: string[];
}) {
  const done = checklist.filter((item) => item.done).length;
  const missing = checklist.filter((item) => !item.done);
  const allDone = missing.length === 0;

  return (
    <div className="px-6 py-4" data-testid="publish-checklist">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
          <h2 className={cn(TEXT.h3, "shrink-0 whitespace-nowrap")}>Draft drop</h2>
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <span aria-hidden className="flex shrink-0 gap-1">
              {checklist.map((item, index) => (
                <span
                  key={item.key}
                  className={cn(
                    "h-1.5 w-5 rounded-full",
                    /* A meter, not a map: the first `done` segments fill, so it
                       reads left to right the way a progress bar should. Which
                       items are done is the sentence's job, not the bar's. */
                    index < done ? "bg-accent" : "bg-buzz-paper08",
                  )}
                />
              ))}
            </span>
            <p className="text-xs leading-relaxed text-quiet">
              <span className="tabular-nums text-primary">
                {done} of {checklist.length}
              </span>
              {allDone ? (
                <span className="text-primary"> · ready to publish</span>
              ) : (
                <>
                  {" · missing "}
                  {/* Accent, because these are the things standing between the
                      admin and Publish. Quiet grey made them look like help. */}
                  <span className="text-accent">
                    {missing.map((item) => item.short).join(", ")}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>
        <ActionButton
          testId="prefill-from-request"
          disabled={busy}
          onClick={onPrefill}
          className="self-start sm:self-auto"
        >
          Fill from request
        </ActionButton>
      </div>
      {prefilled.length > 0 ? (
        <p
          className="mt-2 text-xs leading-relaxed text-quiet"
          data-testid="prefilled-note"
        >
          Filled from the request: {prefilled.join(", ")}. Nothing is saved until
          you save the draft.
        </p>
      ) : null}
    </div>
  );
}

function PublishedDropSummary({ drop }: { drop: AdminDropDetail }) {
  return (
    <Panel
      title="Published"
      description="Creative and logistics live on drop detail. This ticket stays the intake record."
      headingLevel={2}
      className="mb-0 overflow-hidden"
    >
      <FieldGrid>
        <Field label="Title">{drop.title}</Field>
        <Field label="Location">{drop.location}</Field>
        <Field label="Published">
          {drop.publishedAt != null ? formatDate(drop.publishedAt) : "—"}
        </Field>
      </FieldGrid>
      <div className="border-t border-line px-6 py-4">
        <p className="whitespace-pre-wrap text-sm text-primary">{drop.description}</p>
        <Link
          to={`/admin/drops/${drop.id}?tab=config`}
          className={cn(
            "mt-3 inline-block text-sm text-accent hover:underline",
            focusRingClass,
          )}
        >
          Open drop config
        </Link>
      </div>
    </Panel>
  );
}

/** The brand, in the kicker, is a link: the admin leaves for context, not work. */
function RequestKicker({ ticket }: { ticket: AdminDropRequest }) {
  return (
    <>
      <Link
        to={`/admin/brands/${ticket.brandId}`}
        className={cn("hover:underline", focusRingClass)}
      >
        {ticket.brandName}
      </Link>
      <span className="text-quiet">
        {" · "}request received {formatDate(ticket.createdAt)}
      </span>
    </>
  );
}

/**
 * The brief, quoted under the title. It is the reason the ticket exists, so it
 * is content rather than a panel: a quote rule, the words, and the logistics
 * the brand attached. Notes appear only when the brand wrote some.
 */
function RequestBrief({ ticket }: { ticket: AdminDropRequest }) {
  const message = ticket.message?.trim();
  const product = ticket.product?.trim();
  const raw = ticket.campaignHashtag?.trim();
  const hashtag = raw ? (raw.startsWith("#") ? raw : `#${raw}`) : null;
  const line = [product, hashtag].filter(Boolean).join(" · ");
  const notes = ticket.notes?.trim();

  return (
    <span
      className={cn(
        "block",
        message && "border-l-2 border-buzz-yellowLine pl-4",
      )}
    >
      {message ? (
        <span
          className="block whitespace-pre-wrap text-buzzBody leading-relaxed text-primary"
          data-testid="request-message"
        >
          {message}
        </span>
      ) : (
        <NotSet>No message from the brand</NotSet>
      )}
      {line ? (
        <span className="mt-2 block text-buzzLabel text-buzz-inkMuted">{line}</span>
      ) : null}
      {notes ? (
        <span className="mt-1 block whitespace-pre-wrap text-buzzLabel text-buzz-inkMuted">
          Notes: {notes}
        </span>
      ) : null}
    </span>
  );
}

function DraftEditor({
  ticket,
  linkedDrop,
  linkedPending,
  linkedError,
}: {
  ticket: AdminDropRequest;
  linkedDrop: AdminDropDetail | undefined;
  linkedPending: boolean;
  linkedError: boolean;
}) {
  const create = useCreateAdminDrop();
  const [minted, setMinted] = useState<AdminDropDetail | undefined>(undefined);
  const drop = linkedDrop ?? minted;
  const dropId = drop?.id ?? "";
  const patch = usePatchAdminDropConfig(dropId);
  const publish = usePublishDrop(dropId);
  const [form, setForm] = useState<DropFormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Which fields the request filled, so the bar can say where they came from.
  const [prefilled, setPrefilled] = useState<string[]>([]);

  useEffect(() => {
    if (linkedDrop) {
      setForm(dropToForm(linkedDrop));
      setPrefilled([]);
    }
  }, [linkedDrop]);

  const published = linkedDrop?.publishedAt != null || minted?.publishedAt != null;
  const ready = requiredReady(form);
  const busy = create.isPending || patch.isPending || publish.isPending;
  const checklist = publishChecklist(form);

  const setField = <K extends keyof DropFormState>(
    key: K,
    value: DropFormState[K],
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // A success banner describes the form as it was saved. The first keystroke
    // makes that untrue, so the banner leaves with it.
    setNotice(null);
  };

  const onSaveDraft = async () => {
    setError(null);
    setNotice(null);
    try {
      const body = parseDropForm(form);
      if (drop) {
        await patch.mutateAsync(body);
        // The saved draft now holds these values: "nothing is saved" would be
        // false until the refetch lands.
        setPrefilled([]);
        setNotice("Draft updated.");
      } else {
        const created = (await create.mutateAsync({
          brandId: ticket.brandId,
          dropRequestId: ticket.id,
          ...body,
        })) as AdminDropDetail | undefined;
        if (created?.id) setMinted(created);
        setPrefilled([]);
        setNotice("Draft saved. You can publish when ready.");
      }
    } catch (err) {
      setError(dropFormError(err, "Could not save draft."));
    }
  };

  const onPublish = async () => {
    setError(null);
    setNotice(null);
    if (!drop) {
      setError("Save a draft before publishing.");
      return;
    }
    if (!ready) {
      setError("Fill required creative and logistics fields before publishing.");
      return;
    }
    try {
      await patch.mutateAsync(parseDropForm(form));
      await publish.mutateAsync(undefined);
      setMinted({ ...drop, publishedAt: Date.now() });
      setNotice("Drop published. Brand was emailed the monitor link.");
    } catch (err) {
      setError(dropFormError(err, "Could not publish."));
    }
  };

  const prefill = () => {
    setForm((prev) => applyRequestPrefill(prev, ticket));
    setPrefilled(prefillLabels(ticket));
    setError(null);
    setNotice(null);
  };

  const saveLabel = create.isPending || patch.isPending ? "Saving…" : "Save draft";
  const headerActions = published ? null : (
    <div className="flex flex-wrap items-center gap-4">
      {/* The drop's own page holds applications and orgs; this page is intake. */}
      {drop ? (
        <Link
          to={`/admin/drops/${drop.id}`}
          className={cn("text-xs text-quiet hover:text-accent", focusRingClass)}
        >
          Open drop detail
        </Link>
      ) : null}
      <div className="flex items-center gap-2">
        <ActionButton
          testId="save-draft"
          disabled={busy || !ready}
          onClick={() => void onSaveDraft()}
        >
          {saveLabel}
        </ActionButton>
        {drop ? (
          <ActionButton
            variant="primary"
            testId="publish-drop"
            disabled={busy || !ready}
            onClick={() => void onPublish()}
          >
            {publish.isPending ? "Publishing…" : "Publish"}
          </ActionButton>
        ) : (
          /* The span carries the hint: a disabled button drops its own tooltip. */
          <span title="Save a draft first">
            <ActionButton variant="primary" disabled onClick={() => undefined}>
              Publish
            </ActionButton>
          </span>
        )}
      </div>
    </div>
  );

  const editor =
    published && drop ? (
      <PublishedDropSummary drop={drop} />
    ) : (
      <Card kind="panel" pad="none" className="overflow-hidden">
        <DraftHeader
          checklist={checklist}
          onPrefill={prefill}
          busy={busy}
          prefilled={prefilled}
        />

        {/* px-2 so the sections' own px-4 lands the fields on the same 24px
            gutter as the card header and the bar above. */}
        <div className="px-2">
          <DropFormFields
            form={form}
            setField={setField}
            prefix="draft"
            disabled={busy}
          />
        </div>
      </Card>
    );

  return (
    <div>
      <PageHeader
        kicker={<RequestKicker ticket={ticket} />}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {ticket.title?.trim() || ticket.brandName}
            <StatusPill status={ticket.status} />
          </span>
        }
        description={<RequestBrief ticket={ticket} />}
        descriptionClassName="mt-4"
        actions={headerActions}
        align="start"
      />

      <AskStrip ticket={ticket} />

      {linkedPending && (
        <QueryState isPending isError={false} label="the linked draft" />
      )}
      {linkedError && <ErrorNote>Could not load the linked drop.</ErrorNote>}

      {notice && (
        <div className="mb-6">
          <SuccessBanner>{notice}</SuccessBanner>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}

      {editor}
    </div>
  );
}

export default function AdminDropRequestDetailPage() {
  const { requestId } = useParams<{ requestId: string }>();
  const ticket = useAdminDropRequest(requestId);
  const linkedId = ticket.data?.convertedDropId ?? undefined;
  const linked = useAdminDrop(linkedId);

  return (
    <div>
      <AdminBackLink to="/admin/requests">All requests</AdminBackLink>

      <QueryState
        isPending={ticket.isPending}
        isError={ticket.isError}
        label="this request"
      />

      {ticket.data && (
        <DraftEditor
          ticket={ticket.data}
          linkedDrop={linked.data}
          linkedPending={Boolean(linkedId && linked.isPending)}
          linkedError={Boolean(linkedId && linked.isError)}
        />
      )}
    </div>
  );
}
