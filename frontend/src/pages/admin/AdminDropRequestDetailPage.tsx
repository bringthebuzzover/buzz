/**
 * /admin/requests/:id — the brand's request beside the draft drop it becomes
 * (buzz-ops engineering/plans/archive/2026-seeded-launch.md Phase B).
 *
 * Layout intent: this is an admin workbench, not a brand-facing receipt. The
 * request's decision facts (brand, where, deadline, allocation) sit in a strip
 * above the form so nothing important hides in a side column; the rail keeps
 * the brand's own words, what the request left blank, and a live publish
 * checklist that turns the gate into something visible rather than a sentence
 * under the form. The rail is sticky on wide screens: the reference never
 * scrolls away while the admin writes.
 *
 * Save and Publish stay in the page header. Prefill copies title, location,
 * capacity, total units, and hashtag only.
 */
import { useEffect, useState } from "react";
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
  entityLinkClass,
  PageHeading,
  Pill,
  QueryState,
  StatusPill,
} from "../../components/admin/AdminPrimitives";
import { formatDate, formatDateTime } from "../../components/admin/labels";
import { SuccessBanner } from "../../components/forms/controls";
import { Card } from "../../components/ui/Card";
import { PAD, STACK, SURFACE, TEXT } from "../../theme/tokens";
import {
  DropFormFields,
  DropFormSection,
  dropToForm,
  emptyForm,
  isValidHeroImage,
  parseDropForm,
  dropFormError,
  type DropFormState,
} from "../../components/admin/DropForm";
import { cn } from "../../theme/cn";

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

/** Which fields a prefill actually carried, so the admin can see the brand's marks. */
function prefilledFields(
  ticket: AdminDropRequest,
): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  if (ticket.title?.trim()) out.push({ key: "title", label: "title" });
  if (ticket.location?.trim()) out.push({ key: "location", label: "location" });
  if (ticket.campaignHashtag?.trim()) out.push({ key: "hashtag", label: "hashtag" });
  if (ticket.orgCount != null) out.push({ key: "capacity", label: "capacity" });
  if (ticket.orgCount != null && ticket.unitsPerOrg != null) {
    out.push({ key: "units", label: "total units" });
  }
  return out;
}

function display(value: string | number | null | undefined): string {
  if (value == null) return "—";
  const text = String(value).trim();
  return text || "—";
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

type ChecklistItem = { key: string; label: string; done: boolean };

/**
 * The publish gate, itemised. Mirrors what Save/Publish and the shared parser
 * actually require, so "6 of 6" means the button will fire rather than merely
 * look ready. The window is one row because it is one control, and it counts as
 * done only when the times are in order.
 */
function publishChecklist(form: DropFormState): ChecklistItem[] {
  const openMs = new Date(form.openAt).getTime();
  const closeMs = new Date(form.closeAt).getTime();
  const windowReady =
    Number.isFinite(openMs) && Number.isFinite(closeMs) && openMs < closeMs;
  const capacity = Number(form.capacity);
  return [
    { key: "title", label: "Title", done: form.title.trim().length > 0 },
    {
      key: "description",
      label: "Description",
      done: form.description.trim().length > 0,
    },
    {
      key: "image",
      label: "Image (https)",
      done: isValidHeroImage(form.image.trim()),
    },
    { key: "location", label: "Location", done: form.location.trim().length > 0 },
    {
      key: "capacity",
      label: "Capacity",
      done: Number.isInteger(capacity) && capacity >= 1,
    },
    { key: "window", label: "Apply window", done: windowReady },
  ];
}

/** One decision fact. Tile surface so the strip reads as the kit's, not a table. */
function FactTile({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn(SURFACE.tile, PAD.default)}>
      <dt className="text-xs text-quiet">{label}</dt>
      <dd className="mt-1 text-sm font-medium text-primary">{children}</dd>
    </div>
  );
}

/**
 * Request facts, above the work. The admin decides whether to act on these
 * before touching a field, so they must not live in a column that scrolls.
 */
function RequestFacts({ ticket }: { ticket: AdminDropRequest }) {
  const allocation =
    ticket.orgCount != null
      ? {
          orgs: ticket.orgCount,
          each: ticket.unitsPerOrg,
          total:
            ticket.unitsPerOrg != null
              ? ticket.orgCount * ticket.unitsPerOrg
              : null,
        }
      : null;

  return (
    <dl
      className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      data-testid="request-facts"
    >
      <FactTile label="Brand">
        <Link to={`/admin/brands/${ticket.brandId}`} className={entityLinkClass}>
          {ticket.brandName}
        </Link>
      </FactTile>
      <FactTile label="Status">
        <StatusPill status={ticket.status} />
      </FactTile>
      <FactTile label="Where">{display(ticket.location)}</FactTile>
      <FactTile label="Live by">{formatTargetDate(ticket.targetDate)}</FactTile>
      <FactTile label="Allocation">
        {allocation ? (
          // One line, because 3 orgs × 2 each = 6 is a single thought. Null
          // units per org is real data (the brand did not say), so it reads as
          // "6 orgs" alone rather than inventing a multiplication.
          <span className="tabular-nums">
            {allocation.each != null ? (
              <>
                {allocation.orgs} × {allocation.each}
                {allocation.total != null ? ` = ${allocation.total}` : ""} units
              </>
            ) : (
              `${allocation.orgs} orgs`
            )}
          </span>
        ) : (
          "—"
        )}
      </FactTile>
    </dl>
  );
}

/**
 * The brand's own words, plus the gate. Read-only by design: the message and
 * product stay here and are never copied into the org-facing description.
 */
function TicketPanel({
  ticket,
  checklist,
  onPrefill,
  busy,
  published,
}: {
  ticket: AdminDropRequest;
  checklist: ChecklistItem[];
  onPrefill: () => void;
  busy: boolean;
  published: boolean;
}) {
  const done = checklist.filter((item) => item.done).length;
  const missing = checklist.filter((item) => !item.done);

  return (
    <Card kind="panel" pad="none" className="overflow-hidden">
      <header className="px-6 pt-6">
        <h2 className={TEXT.h3}>In the brand's words</h2>
        <p className={cn(TEXT.meta, "mt-1")}>
          Read-only. The message and product stay here — they are not copied into
          the org-facing description.
        </p>
      </header>

      <div className="px-6 pt-4">
        <p
          className={cn(
            "rounded-buzzCard border border-line bg-white/[0.02] px-4 py-3 text-sm leading-relaxed text-primary",
          )}
          data-testid="request-message"
        >
          {display(ticket.message)}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-6 py-5">
        <div className="col-span-2">
          <dt className="text-xs text-quiet">What you're sending</dt>
          <dd className="mt-1 text-sm text-primary">{display(ticket.product)}</dd>
        </div>
        <div>
          <dt className="text-xs text-quiet">Campaign hashtag</dt>
          <dd
            className={cn(
              "mt-1 text-sm text-primary",
              !ticket.campaignHashtag?.trim() && "text-quiet",
            )}
          >
            {display(ticket.campaignHashtag)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-quiet">When do you want this live?</dt>
          <dd className="mt-1 text-sm text-primary">
            {formatTargetDate(ticket.targetDate)}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-quiet">Notes</dt>
          <dd
            className={cn(
              "mt-1 whitespace-pre-wrap text-sm text-primary",
              !ticket.notes?.trim() && "text-quiet",
            )}
          >
            {ticket.notes?.trim() ? ticket.notes : "—"}
          </dd>
        </div>
      </dl>

      {!published ? (
        <div className="border-t border-line px-6 py-5" data-testid="publish-checklist">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className={cn(TEXT.micro, "uppercase tracking-wide text-quiet")}>
              To publish
            </h3>
            <span className="text-xs tabular-nums text-quiet">
              {done} of {checklist.length}
            </span>
          </div>
          <ul className={cn(STACK.tight, "mt-3")}>
            {checklist.map((item) => (
              <li key={item.key} className="flex items-center gap-2 text-sm">
                <span
                  aria-hidden
                  className={cn(
                    "grid h-4 w-4 shrink-0 place-items-center rounded-buzzCard",
                    item.done
                      ? "bg-accent text-on-accent"
                      : "border border-line text-transparent",
                  )}
                >
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                <span className={item.done ? "text-quiet" : "text-primary"}>
                  {item.label}
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-4">
            <ActionButton
              testId="prefill-from-request"
              disabled={busy}
              onClick={onPrefill}
            >
              Prefill from request
            </ActionButton>
          </div>
          <p className={cn(TEXT.meta, "mt-2")}>
            Copies what the brand named. Nothing is saved until you save the draft.
          </p>
        </div>
      ) : null}

      <div className="border-t border-line px-6 py-4">
        <p className={cn(TEXT.meta)}>
          Created {formatDateTime(ticket.createdAt)} · updated{" "}
          {formatDateTime(ticket.updatedAt)}
        </p>
        {ticket.convertedDropId ? (
          <p className={cn(TEXT.meta, "mt-1")}>
            Linked drop:{" "}
            <Link
              to={`/admin/drops/${ticket.convertedDropId}`}
              className="text-accent hover:underline"
            >
              open drop detail
            </Link>
          </p>
        ) : (
          <p className={cn(TEXT.meta, "mt-1")}>No linked drop yet.</p>
        )}
        {!published && missing.length > 0 ? (
          <p className={cn(TEXT.meta, "mt-3")} data-testid="what-remains">
            {missing.length === 1
              ? `${missing[0].label} is the last thing left.`
              : `Still to write: ${missing.map((item) => item.label).join(", ")}.`}
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function PublishedDropSummary({ drop }: { drop: AdminDropDetail }) {
  return (
    <Card kind="panel" pad="none" className="overflow-hidden">
      <header className="px-6 pt-6">
        <h2 className={TEXT.h3}>Published drop</h2>
        <p className={cn(TEXT.meta, "mt-1")}>
          Creative and logistics live on drop detail. This ticket stays the intake
          record.
        </p>
      </header>
      <dl className="grid grid-cols-1 gap-5 px-6 py-5 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-quiet">Title</dt>
          <dd className="mt-1 text-sm text-primary">{drop.title}</dd>
        </div>
        <div>
          <dt className="text-xs text-quiet">Location</dt>
          <dd className="mt-1 text-sm text-primary">{drop.location}</dd>
        </div>
        <div>
          <dt className="text-xs text-quiet">Published</dt>
          <dd className="mt-1 text-sm text-primary">
            {drop.publishedAt != null ? formatDate(drop.publishedAt) : "—"}
          </dd>
        </div>
      </dl>
      <div className="border-t border-line px-6 py-4">
        <p className="whitespace-pre-wrap text-sm text-primary">{drop.description}</p>
        <Link
          to={`/admin/drops/${drop.id}?tab=config`}
          className="mt-3 inline-block text-sm text-accent hover:underline"
        >
          Open drop config
        </Link>
      </div>
    </Card>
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
  // Which fields the request filled, so the form can say where they came from.
  const [prefilled, setPrefilled] = useState<string[]>([]);

  useEffect(() => {
    if (linkedDrop) {
      setForm(dropToForm(linkedDrop));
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
  };

  const onSaveDraft = async () => {
    setError(null);
    setNotice(null);
    try {
      const body = parseDropForm(form);
      if (drop) {
        await patch.mutateAsync(body);
        setNotice("Draft updated.");
      } else {
        const created = (await create.mutateAsync({
          brandId: ticket.brandId,
          dropRequestId: ticket.id,
          ...body,
        })) as AdminDropDetail | undefined;
        if (created?.id) setMinted(created);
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
    setPrefilled(prefilledFields(ticket).map((field) => field.key));
    setError(null);
    setNotice(
      "Filled from the request. Nothing is saved until you save the draft.",
    );
  };

  const saveLabel = create.isPending || patch.isPending ? "Saving…" : "Save draft";
  const headerActions = published ? null : (
    <div className="flex flex-wrap gap-2">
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
        <ActionButton variant="primary" disabled onClick={() => undefined}>
          Publish
        </ActionButton>
      )}
    </div>
  );

  const editor =
    published && drop ? (
      <PublishedDropSummary drop={drop} />
    ) : (
      <Card kind="panel" pad="none" className="overflow-hidden">
        <header className="px-6 pt-6">
          <h2 className={TEXT.h3}>Draft drop</h2>
          <p className={cn(TEXT.meta, "mt-1")}>
            Everything an organization sees once this publishes.
          </p>
          {prefilled.length > 0 ? (
            /* Provenance without touching the shared form's labels: the admin
               needs to know which values are the brand's words and which are
               their own copy, and only the request-filled ones are the brand's. */
            <p
              className="mt-2 inline-flex items-center gap-2 rounded-full border border-buzz-yellowLine bg-accent-wash px-3 py-1 text-xs text-primary"
              data-testid="prefilled-note"
            >
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />
              Filled from the request: {prefilled.join(", ")}
            </p>
          ) : null}
        </header>
        <div className="px-6 pt-6">
          <DropFormFields
            form={form}
            setField={setField}
            prefix="draft"
            disabled={busy}
          />
        </div>

        <DropFormSection
          title="Drop"
          description="Unpublished until you publish. Organizations cannot see it yet."
        >
          <Pill tone="warn">Draft</Pill>
          {!ready && (
            <p className="text-xs font-medium text-muted">
              Fill title, description, https image, location, capacity, and apply
              window to enable Save and Publish.
            </p>
          )}
        </DropFormSection>
      </Card>
    );

  return (
    <div>
      <PageHeading
        title={`Request · ${ticket.title?.trim() || ticket.brandName}`}
        subtitle={`${ticket.brandName} · request received ${formatDate(ticket.createdAt)}. The first Save creates the drop, later saves update it.`}
        actions={headerActions}
      />

      <RequestFacts ticket={ticket} />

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

      {/* Form first on a phone, rail second: the admin's job is the form, and
          the strip above already carries the facts they need to start.
          A plain div, not <aside>: the e2e suite locates the admin nav with
          `page.locator("aside")`, which would become ambiguous here. */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(19rem,0.85fr)]">
        {editor}
        <div className="lg:sticky lg:top-6" data-testid="request-rail">
          <TicketPanel
            ticket={ticket}
            checklist={checklist}
            onPrefill={prefill}
            busy={busy}
            published={published}
          />
        </div>
      </div>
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
