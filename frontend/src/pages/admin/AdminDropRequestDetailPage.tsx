/**
 * /admin/requests/:id — side-by-side ticket | draft-drop editor (buzz-ops engineering/plans/archive/2026-seeded-launch.md Phase B).
 *
 * Left: draft editor (Campaign, Logistics, Settings, Drop). Save and Publish
 * sit in the page header. Right: the brand request, read-only.
 * Fulfillment starts from the request. Prefill copies title, location,
 * capacity, total units, and hashtag, and does not overwrite a fulfillment
 * mode the admin already changed.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  useAdminDrop,
  useAdminDropRequest,
  useCreateAdminDrop,
  usePatchAdminDropConfig,
  usePublishDrop,
  type AdminDropConfigPatch,
  type AdminDropCreateInput,
  type AdminDropDetail,
  type AdminDropRequest,
} from "../../api/hooks/useAdminHooks";
import {
  ActionButton,
  AdminBackLink,
  ErrorNote,
  entityLinkClass,
  Field,
  FieldGrid,
  PageHeading,
  Panel,
  Pill,
  QueryState,
} from "../../components/admin/AdminPrimitives";
import { formatDate, formatDateTime } from "../../components/admin/labels";
import { Notice, SuccessBanner } from "../../components/forms/controls";
import { TEXT } from "../../theme/tokens";
import {
  DropFormFields,
  DropFormSection,
  dropToForm,
  emptyForm,
  followServer,
  isValidHeroImage,
  parseDropForm,
  dropFormError,
  releaseMatching,
  touchedAfterEdit,
  type DropFormState,
} from "../../components/admin/DropForm";
import { cn } from "../../theme/cn";
import {
  fulfillmentIntentLabel,
  fulfillmentModeFromIntent,
} from "../../utils/dropStage";

const UNSURE_FULFILLMENT_NOTE =
  "The brand was not sure yet, so this starts as physical product.";
const UNSET_FULFILLMENT_NOTE =
  "The brand did not say how this reaches orgs, so this starts as physical product.";

/**
 * Copy logistics the brand already named. The org-facing description is left
 * untouched — the admin writes it. Missing optionals are left alone so a blank
 * ticket does not wipe capacity or a hashtag the admin already typed. Total
 * units are set only when both organization count and units per org exist.
 * Fulfillment follows the request unless the admin already changed that mode.
 */
function applyRequestPrefill(
  form: DropFormState,
  ticket: {
    title?: string | null;
    location?: string | null;
    campaignHashtag?: string | null;
    orgCount?: number | null;
    unitsPerOrg?: number | null;
    fulfillmentIntent?: AdminDropRequest["fulfillmentIntent"];
  },
  options?: { keepFulfillmentMode?: boolean },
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
  if (!options?.keepFulfillmentMode) {
    next.fulfillmentMode = fulfillmentModeFromIntent(ticket.fulfillmentIntent);
  }
  return next;
}

/**
 * A new draft starts blank except for the one answer the brand already gave.
 * Copying the rest on mount would turn "Prefill" into a no-op and risk saving
 * a ticket title the admin never looked at.
 */
function draftFromTicket(ticket: AdminDropRequest): DropFormState {
  return {
    ...emptyForm(),
    fulfillmentMode: fulfillmentModeFromIntent(ticket.fulfillmentIntent),
  };
}

/**
 * The request page never shows fulfillment instructions: they live on drop
 * config, and the brand can edit them from their own portal. Sending this
 * page's empty field would clear text someone saved elsewhere, so it is always
 * omitted here, on create and on update.
 */
function parseRequestDropForm(form: DropFormState) {
  const {
    fulfillmentInstructions: _fulfillmentInstructions,
    ...rest
  } = parseDropForm(form);
  return rest;
}

function requestCreateBody(
  form: DropFormState,
): Omit<AdminDropCreateInput, "brandId" | "dropRequestId"> {
  return parseRequestDropForm(form);
}

/**
 * The same draft is also edited from drop config and the brand portal. Send
 * only the controls the admin used here, so a refetch that changed the drop
 * elsewhere cannot make a stale copy of a field win on save or publish.
 */
function requestPatchBody(
  form: DropFormState,
  touched: Partial<Record<keyof DropFormState, true>>,
): AdminDropConfigPatch {
  const {
    title,
    description,
    image,
    location,
    capacityTotal,
    totalProductUnits,
    campaignHashtag,
    applyOpenAt,
    applyCloseAt,
    fulfillmentMode,
    brandCanEditCreative,
  } = parseRequestDropForm(form);
  return {
    ...(touched.title && { title }),
    ...(touched.description && { description }),
    ...(touched.image && { image }),
    ...(touched.location && { location }),
    ...(touched.capacity && { capacityTotal }),
    ...(touched.units && { totalProductUnits }),
    ...(touched.hashtag && { campaignHashtag }),
    ...(touched.brandCanEditCreative && { brandCanEditCreative }),
    ...(touched.openAt && { applyOpenAt }),
    ...(touched.closeAt && { applyCloseAt }),
    ...(touched.fulfillmentMode && { fulfillmentMode }),
  };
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

function TicketPanel({ ticket }: { ticket: AdminDropRequest }) {
  return (
    <Panel
      title="Brand request"
      description="Read-only. The message and product stay here — they are not copied into the org-facing description."
    >
      <FieldGrid columns={2}>
        <Field label="Brand">
          <Link
            to={`/admin/brands/${ticket.brandId}`}
            className={entityLinkClass}
          >
            {ticket.brandName}
          </Link>
        </Field>
        <Field label="Status">
          <Pill
            tone={
              ticket.status === "converted"
                ? "good"
                : ticket.status === "received"
                  ? "warn"
                  : "neutral"
            }
          >
            {ticket.status}
          </Pill>
        </Field>
        <Field label="Created">{formatDateTime(ticket.createdAt)}</Field>
        <Field label="Updated">{formatDateTime(ticket.updatedAt)}</Field>
      </FieldGrid>
      <div className="space-y-3 border-t border-line px-4 py-4">
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Title</p>
          <p className="text-sm font-medium text-primary">{display(ticket.title)}</p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Tell us about the campaign</p>
          <p className="whitespace-pre-wrap text-sm font-medium text-primary">
            {ticket.message}
          </p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>What you're sending</p>
          <p className="whitespace-pre-wrap text-sm font-medium text-primary">
            {display(ticket.product)}
          </p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>How it will reach orgs</p>
          <div className="mt-1">
            <Pill>{fulfillmentIntentLabel(ticket.fulfillmentIntent)}</Pill>
          </div>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Campuses or area</p>
          <p className="text-sm font-medium text-primary">{display(ticket.location)}</p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>When do you want this live?</p>
          <p className="text-sm font-medium text-primary">
            {formatTargetDate(ticket.targetDate)}
          </p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Organizations</p>
          <p className="text-sm font-medium text-primary">{display(ticket.orgCount)}</p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Units per organization</p>
          <p className="text-sm font-medium text-primary">{display(ticket.unitsPerOrg)}</p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Campaign hashtag</p>
          <p className="text-sm font-medium text-primary">
            {display(ticket.campaignHashtag)}
          </p>
        </div>
        <div>
          <p className={cn(TEXT.micro, "text-muted")}>Notes</p>
          <p className="whitespace-pre-wrap text-sm font-medium text-muted">
            {ticket.notes?.trim() ? ticket.notes : "—"}
          </p>
        </div>
        {ticket.convertedDropId && (
          <p className="text-xs font-medium text-muted">
            Linked drop:{" "}
            <Link
              to={`/admin/drops/${ticket.convertedDropId}`}
              className="text-accent hover:underline"
            >
              open drop detail
            </Link>
          </p>
        )}
      </div>
    </Panel>
  );
}

function PublishedDropSummary({ drop }: { drop: AdminDropDetail }) {
  return (
    <Panel
      title="Published drop"
      description="Creative and logistics live on drop detail. This ticket stays the intake record."
    >
      <FieldGrid columns={2}>
        <Field label="Title">{drop.title}</Field>
        <Field label="Location">{drop.location}</Field>
        <Field label="Published">
          {drop.publishedAt != null ? formatDate(drop.publishedAt) : "—"}
        </Field>
      </FieldGrid>
      <div className="space-y-3 border-t border-line px-4 py-4">
        <p className="whitespace-pre-wrap text-sm font-medium text-primary">
          {drop.description}
        </p>
        <Link
          to={`/admin/drops/${drop.id}?tab=config`}
          className="inline-block text-sm text-accent hover:underline"
        >
          Open drop config
        </Link>
      </div>
    </Panel>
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
  const [form, setForm] = useState<DropFormState>(() =>
    linkedDrop ? dropToForm(linkedDrop) : draftFromTicket(ticket),
  );
  const formRef = useRef(form);
  formRef.current = form;
  // The same draft can change on drop config while this page is open. Only the
  // controls the admin used here are sent, and untouched fields follow the
  // server, so a save never writes an older copy over a newer one.
  const [touched, setTouched] = useState<Partial<Record<keyof DropFormState, true>>>({});
  const touchedRef = useRef(touched);
  touchedRef.current = touched;
  // The values the form last followed from the server. A control counts as used
  // only while its value differs from this, so changing a value and putting it
  // back releases it instead of holding off a newer value someone else saved.
  const baselineRef = useRef<DropFormState>(
    linkedDrop ? dropToForm(linkedDrop) : draftFromTicket(ticket),
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Load the saved draft into the form once. Later refetches of the same drop
  // merge into untouched fields only, so edits typed here are not replaced.
  const loadedDropId = useRef(linkedDrop?.id);

  useEffect(() => {
    if (!linkedDrop) return;
    const server = dropToForm(linkedDrop);
    if (loadedDropId.current !== linkedDrop.id) {
      loadedDropId.current = linkedDrop.id;
      setForm(server);
      // The editor stays disabled while the draft loads, so nothing typed here
      // can be lost when it arrives.
      setTouched({});
      baselineRef.current = server;
      return;
    }
    setForm((current) => followServer(current, server, touchedRef.current));
    // A refetch that lands on the value the admin already typed ends that edit.
    setTouched((prev) => releaseMatching(prev, formRef.current, server));
    baselineRef.current = server;
  }, [linkedDrop]);

  const published =
    linkedDrop?.publishedAt != null || minted?.publishedAt != null;
  const ready = requiredReady(form);
  // The linked drop can arrive one render before the effect above copies it
  // into the form. Saving in that frame would send the ticket's mode over the
  // draft's saved mode, so the editor stays disabled until the copy lands.
  const linkedFormPending =
    linkedDrop != null && loadedDropId.current !== linkedDrop.id;
  const busy =
    create.isPending ||
    patch.isPending ||
    publish.isPending ||
    linkedPending ||
    linkedFormPending ||
    // A converted ticket whose draft failed to load is not a blank slate:
    // saving would try to create a second drop for the same ticket.
    linkedError;

  const setField = <K extends keyof DropFormState>(
    key: K,
    value: DropFormState[K],
  ) => {
    // The shared window control reports both edges on every change, so an
    // untouched edge arrives equal to what is shown and must not count.
    setTouched((prev) => touchedAfterEdit(prev, baselineRef.current, key, value));
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const onSaveDraft = async () => {
    setError(null);
    setNotice(null);
    try {
      if (drop) {
        await patch.mutateAsync(requestPatchBody(form, touched));
        setTouched({});
        baselineRef.current = form;
        setNotice("Draft updated.");
      } else {
        // Mode is sent now so conversion does not leave every new drop on physical.
        const created = (await create.mutateAsync({
          ...requestCreateBody(form),
          brandId: ticket.brandId,
          dropRequestId: ticket.id,
        })) as AdminDropDetail | undefined;
        if (created?.id) setMinted(created);
        setTouched({});
        baselineRef.current = form;
        setNotice("Draft saved. You can publish when ready.");
      }
    } catch (err) {
      setError(
        dropFormError(err, "Could not save draft."),
      );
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
      await patch.mutateAsync(requestPatchBody(form, touched));
      await publish.mutateAsync(undefined);
      setMinted({ ...drop, publishedAt: Date.now() });
      setTouched({});
      baselineRef.current = form;
      setNotice("Drop published. Brand was emailed the monitor link.");
    } catch (err) {
      setError(
        dropFormError(err, "Could not publish."),
      );
    }
  };

  const prefill = () => {
    // A saved drop's mode is the truth, and so is a mode the admin just typed.
    // Only a draft that is still untouched takes the brand's answer again.
    const keepFulfillmentMode = Boolean(touched.fulfillmentMode) || linkedDrop != null;
    const next = applyRequestPrefill(form, ticket, { keepFulfillmentMode });
    const changed = (Object.keys(next) as (keyof DropFormState)[]).filter(
      (key) => next[key] !== form[key],
    );
    setForm(next);
    if (changed.length > 0) {
      setTouched((prev) => {
        let marked = prev;
        for (const key of changed) {
          marked = touchedAfterEdit(marked, baselineRef.current, key, next[key]);
        }
        return marked;
      });
    }
    setError(null);
    setNotice(
      Boolean(touched.fulfillmentMode)
        ? "Filled from the request. Your fulfillment choice was kept. Nothing is saved until you save the draft."
        : linkedDrop != null
          ? "Filled from the request. The mode saved on the draft was kept. Nothing is saved until you save the draft."
          : "Filled from the request. Nothing is saved until you save the draft.",
    );
  };

  const saveLabel =
    create.isPending || patch.isPending ? "Saving…" : "Save draft";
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
      <Panel title="Draft drop">
        <div className="pt-6">
          <DropFormFields
            form={form}
            setField={setField}
            prefix="draft"
            disabled={busy}
            fulfillmentNote={
              form.fulfillmentMode === "physical"
                ? ticket.fulfillmentIntent === "unsure"
                  ? UNSURE_FULFILLMENT_NOTE
                  : ticket.fulfillmentIntent == null
                    ? UNSET_FULFILLMENT_NOTE
                    : undefined
                : undefined
            }
          />
        </div>

        <DropFormSection
          title="Drop"
          description="Unpublished until you publish. Organizations cannot see it yet."
        >
          <Pill tone="warn">Draft</Pill>
          {!ready && (
            <p className="text-xs font-medium text-muted">
              Fill title, description, https image, location, capacity, and
              apply window to enable Save and Publish.
            </p>
          )}
        </DropFormSection>
      </Panel>
    );

  return (
    <div>
      <PageHeading
        title={`Request · ${ticket.title?.trim() || ticket.brandName}`}
        subtitle={`${ticket.brandName} · request received ${formatDate(ticket.createdAt)}. The first Save creates the drop, later saves update it.`}
        actions={headerActions}
      />

      {linkedPending && (
        <QueryState isPending isError={false} label="the linked draft" />
      )}
      {linkedError && <ErrorNote>Could not load the linked drop.</ErrorNote>}

      {!published && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Notice>
            How this drop is fulfilled starts from the request. Prefill also copies
            title, location, capacity, total units, and the hashtag, and keeps a
            mode the admin already changed or a saved draft already set. Nothing
            is saved until you save the draft.
          </Notice>
          <ActionButton
            testId="prefill-from-request"
            disabled={busy}
            onClick={prefill}
          >
            Prefill from request
          </ActionButton>
        </div>
      )}

      {notice && (
        <div className="mb-6">
          <SuccessBanner>{notice}</SuccessBanner>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]">
        {editor}
        <TicketPanel ticket={ticket} />
      </div>
    </div>
  );
}

export default function AdminDropRequestDetailPage() {
  const { requestId } = useParams<{ requestId: string }>();
  // Moving between two tickets reuses this route element, so the form state
  // would survive. Key the screen on the id to start each ticket clean.
  return <AdminDropRequestScreen key={requestId ?? ""} requestId={requestId} />;
}

function AdminDropRequestScreen({ requestId }: { requestId: string | undefined }) {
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
