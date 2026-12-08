/**
 * `/brand/drops/:dropId` — per-drop detail.
 *
 * Renders from the real backend (GET /api/brands/me/drops/:id).
 */
import { Navigate, useParams } from "react-router-dom";
import BrandDropTrackerStepper from "../../components/brand/BrandDropTrackerStepper";
import { BrandFulfillmentCard } from "../../components/brand/BrandFulfillmentCard";
import ApiDropOrgTable, {
  AddressPending,
} from "../../components/brand/ApiDropOrgTable";
import DropStageBadge from "../../components/brand/DropStageBadge";
import {
  useBrandDropDetail,
  usePatchBrandDropCreative,
  useSendDecisions,
  useSetSeatDecision,
} from "../../api/hooks/useBrandHooks";
import type { BrandDropDetail, BrandDropApplicant } from "../../api/hooks/useBrandHooks";
import { ApiError } from "../../api/errors";
import { userFacingApiError } from "../../api/userFacingError";
import { useEffect, useMemo, useRef, useState } from "react";
import { orgCategoryLabel } from "../../types/orgCategory";
import {
  SeatDecisionSelect,
  SendDecisionsBar,
  type SeatDecision,
} from "../../components/drop/SeatDecisions";
import PageShell from "../../components/site/PageShell";
import { Card, CardHeader } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { Modal, ModalActions } from "../../components/ui/Modal";
import { Tabs } from "../../components/ui/Tabs";
import { CompactEmptyState, Loader } from "../../components/ui/EmptyState";
import { BackLink, PageHeader } from "../../components/ui/PageHeader";
import { StatePanel } from "../../components/ui/StatePanel";
import { Table, TBody, THead, Td, Th, Tr } from "../../components/ui/Table";
import {
  Button,
  ErrorBanner,
  Select,
  Notice,
  TextArea,
  TextField,
} from "../../components/forms/controls";
import { STACK, SURFACE, TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { useMdUp } from "../../hooks/useMdUp";
import CopyPublicDropUrl from "../../components/drop/CopyPublicDropUrl";
import { shortDate } from "../../utils/dropStatus";
import { ENDED_DECISIONS, FULFILLMENT_MODE_LABEL } from "../../utils/dropStage";
import { displayableImageSrc, RemoteImage } from "../../components/ui/RemoteImage";
import { formatDateTime } from "../../components/admin/labels";

const backLink = <BackLink to="/brand/dashboard">Back to dashboard</BackLink>;

function applicantDecisionLabel(decision: string): string {
  switch (decision) {
    case "accepted":
      return "Accepted";
    case "denied":
      return "Declined";
    case "applied":
      return "Pending";
    case "removed":
      return "Removed by BUZZ";
    case "not_sent":
      return "Not sent";
    default:
      return decision.charAt(0).toUpperCase() + decision.slice(1);
  }
}

function formatCapacityLine(
  applicants: readonly BrandDropApplicant[],
  capacityTotal: number,
  totalProductUnits: number | null | undefined,
  ended = false,
): string {
  // Active drops count drafted + sent acceptances; ended drops count sent seats only.
  const accepted = applicants.filter(
    (a) => a.decision === "accepted" && (!ended || a.decisionSentAt != null),
  );
  const unitsTaken = accepted.reduce((s, a) => s + (a.allocatedUnits ?? 0), 0);
  return (
    `${accepted.length} of ${capacityTotal} spots` +
    (totalProductUnits != null ? ` · ${unitsTaken} of ${totalProductUnits} units` : "")
  );
}

type ApplicantTableMode = "watching" | "deciding" | "summary";

/**
 * Applicants table: read-only while watching (`choosableFrom`), interactive
 * draft/send while deciding, or read-only summary once decisions are sent.
 */
function ApiApplicantTable({
  applicants,
  dropId,
  capacityTotal,
  totalProductUnits,
  mode,
  choosableFrom,
  ended = false,
  shipsProduct = true,
}: {
  applicants: BrandDropApplicant[];
  dropId: string;
  capacityTotal: number;
  totalProductUnits: number | null | undefined;
  mode: ApplicantTableMode;
  choosableFrom?: number;
  ended?: boolean;
  /** False on link/instructions drops: no address to show or collect. */
  shipsProduct?: boolean;
}) {
  const mdUp = useMdUp();
  const decide = useSetSeatDecision(dropId);
  const send = useSendDecisions(dropId);
  const watchingOnly = mode === "watching";
  const decisionsSent = mode === "summary";
  const readOnly = mode !== "deciding";
  const showUnits = totalProductUnits != null && !watchingOnly;
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  const open = useMemo(
    () =>
      applicants.filter(
        (a) =>
          !a.accountErased &&
          (decisionsSent
            ? true
            : watchingOnly
              ? !ENDED_DECISIONS.has(a.decision)
              : a.decisionSentAt == null && !ENDED_DECISIONS.has(a.decision)),
      ),
    [applicants, decisionsSent, watchingOnly],
  );
  const capacityNote = formatCapacityLine(applicants, capacityTotal, totalProductUnits);

  const categories = useMemo(() => {
    const present = new Set<string>();
    open.forEach((a) => {
      if (a.category) present.add(a.category);
    });
    return Array.from(present).sort();
  }, [open]);

  const visible =
    categoryFilter === "all" ? open : open.filter((a) => a.category === categoryFilter);

  const setDecision = (app: BrandDropApplicant, decision: SeatDecision, units?: number) =>
    decide.mutate({
      applicationId: app.id,
      decision,
      allocatedUnits: decision === "accepted" && showUnits ? (units ?? app.allocatedUnits ?? 0) : null,
    });

  const decisionField = (app: BrandDropApplicant) => (
    <SeatDecisionSelect
      id={app.id}
      orgName={app.orgName}
      value={app.decision}
      disabled={decide.isPending}
      onChange={(next) => setDecision(app, next)}
    />
  );

  const unitsField = (
    app: BrandDropApplicant,
    props: { label?: string; className: string },
  ) => (
    <TextField
      key={`${app.id}-${app.allocatedUnits ?? 0}`}
      id={`units-${app.orgId}`}
      type="number"
      min={0}
      size="compact"
      disabled={app.decision !== "accepted" || decide.isPending}
      defaultValue={app.decision === "accepted" ? (app.allocatedUnits ?? 0) : 0}
      onBlur={(e) => {
        const units = Math.max(0, parseInt(e.target.value, 10) || 0);
        if (units !== (app.allocatedUnits ?? 0)) setDecision(app, "accepted", units);
      }}
      {...props}
    />
  );

  const effectiveDecision = (app: BrandDropApplicant) => {
    if (decisionsSent && ended && app.decisionSentAt == null) {
      return app.decision === "withdrew" || app.decision === "removed"
        ? app.decision
        : "not_sent";
    }
    return app.decision;
  };

  // Quiet paper falls just under AA on the yellow wash, so an accepted row uses muted.
  const subtle = (app: BrandDropApplicant) =>
    effectiveDecision(app) === "accepted" ? "text-muted" : "text-quiet";

  // Addresses come only with an accepted seat (D-3), and only when the drop
  // actually ships — a link/instructions drop has no address to collect.
  const shipToLine = (app: BrandDropApplicant) => {
    if (!shipsProduct) return null;
    if (app.accountErased || effectiveDecision(app) !== "accepted") return null;
    if (!app.deliveryAddress && ended) return null;
    return (
      <p className={cn("mt-1 text-xs", subtle(app))}>
        Ship to: {app.deliveryAddress || <AddressPending />}
      </p>
    );
  };

  return (
    <Card kind="panel" pad="card" className="flex flex-col gap-5">
      <CardHeader
        title="Applicants"
        description={
          watchingOnly && choosableFrom != null
            ? `You can choose once applications close on ${shortDate(choosableFrom)}.`
            : decisionsSent
              ? ended
                ? "Applications and final seat decisions for this drop."
                : "All applicant decisions have been sent."
              : "Decisions stay private drafts until you send them."
        }
        actions={
          categories.length > 0 ? (
            <Select
              aria-label="Filter by organization type"
              size="compact"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">All types</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {orgCategoryLabel(c)}
                </option>
              ))}
            </Select>
          ) : null
        }
        className="mb-0"
      />
      {visible.length === 0 ? (
        <CompactEmptyState>
          {watchingOnly ? "No applications yet." : decisionsSent ? (ended ? "No applications for this drop." : "No applications yet.") : "No applicants waiting on a decision."}
        </CompactEmptyState>
      ) : !mdUp ? (
        <ul className="flex flex-col gap-3">
          {visible.map((app) => (
            <li
              key={app.id}
              className={cn(
                SURFACE.inset,
                "flex flex-col gap-3 p-4",
                effectiveDecision(app) === "accepted" && "bg-accent-wash",
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className={cn(TEXT.body, "font-medium text-primary")}>{app.orgName}</p>
                  {decisionsSent ? (
                    <Chip tone={effectiveDecision(app) === "accepted" ? "success" : "neutral"}>
                      {applicantDecisionLabel(effectiveDecision(app))}
                    </Chip>
                  ) : null}
                </div>
                <p className={cn(TEXT.body, subtle(app))}>
                  {app.university}
                  {app.category ? ` · ${orgCategoryLabel(app.category)}` : ""}
                  {` · ${app.followerCount ?? "-"} followers`}
                </p>
                <p className={cn(TEXT.body, "mt-1", subtle(app))}>{app.instagramHandle}</p>
                <p className={cn(TEXT.body, "mt-2 text-primary")}>{app.pitch ?? "—"}</p>
                {shipToLine(app)}
              </div>
              {readOnly ? (
                decisionsSent && showUnits && effectiveDecision(app) === "accepted" ? (
                  <p className={cn(TEXT.body, subtle(app))}>
                    Units: {app.allocatedUnits ?? 0}
                  </p>
                ) : null
              ) : (
                <div className="flex flex-wrap items-end gap-3">
                  {decisionField(app)}
                  {showUnits ? unitsField(app, { label: "Units", className: "w-24" }) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Table>
          <THead>
            <tr>
              {!readOnly || decisionsSent ? <Th className="w-36">Decision</Th> : null}
              <Th>Organization</Th>
              <Th className="w-48">University</Th>
              <Th className="w-28">Type</Th>
              <Th className="w-32">Instagram</Th>
              <Th className="w-24 text-right">Followers</Th>
              <Th className="w-48">Pitch</Th>
              {showUnits ? <Th className="w-24">Units</Th> : null}
            </tr>
          </THead>
          <TBody>
            {visible.map((app) => (
              <Tr key={app.id} className={cn(effectiveDecision(app) === "accepted" && "bg-accent-wash")}>
                {!readOnly ? (
                  <Td>{decisionField(app)}</Td>
                ) : decisionsSent ? (
                  <Td>
                    <Chip tone={effectiveDecision(app) === "accepted" ? "success" : "neutral"}>
                      {applicantDecisionLabel(effectiveDecision(app))}
                    </Chip>
                  </Td>
                ) : null}
                <Td>
                  <div className="text-primary">{app.orgName}</div>
                  {shipToLine(app)}
                </Td>
                <Td muted>{app.university}</Td>
                <Td muted>{orgCategoryLabel(app.category)}</Td>
                <Td muted>{app.instagramHandle}</Td>
                <Td className="text-right tabular-nums">{app.followerCount ?? "-"}</Td>
                <Td muted className="max-w-48 truncate">
                  {app.pitch ?? "-"}
                </Td>
                {showUnits ? (
                  <Td className={decisionsSent ? "tabular-nums" : undefined}>
                    {decisionsSent
                      ? effectiveDecision(app) === "accepted"
                        ? (app.allocatedUnits ?? 0)
                        : "—"
                      : unitsField(app, { className: "w-16" })}
                  </Td>
                ) : null}
              </Tr>
            ))}
          </TBody>
        </Table>
      )}

      {readOnly ? null : (
        <SendDecisionsBar
          seats={applicants}
          pending={send.isPending}
          error={decide.error ? decide.error.message : null}
          onSend={() => send.mutateAsync()}
          note={capacityNote}
        />
      )}
    </Card>
  );
}

/** Campaign creative modal — only when admin sets brandCanEditCreative. */
function BrandCampaignModal({
  detail,
  onClose,
}: {
  detail: BrandDropDetail;
  onClose: () => void;
}) {
  const patch = usePatchBrandDropCreative(detail.id);
  /**
   * The values this dialog opened with. Comparison is against this baseline,
   * not the live `detail`: a background refetch can move `detail` underneath
   * an open dialog, and diffing against it would PATCH fields the brand never
   * touched and clobber whatever the refetch brought in.
   */
  const [baseline] = useState(() => ({
    title: detail.title,
    description: detail.description,
    image: detail.image,
  }));
  const [title, setTitle] = useState(detail.title);
  const [description, setDescription] = useState(detail.description);
  const [image, setImage] = useState(detail.image);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * Mirrors the in-flight save synchronously. `patch.isPending` only flips on
   * the next render, so an Enter immediately followed by Escape (or a second
   * Enter) could otherwise close the dialog or fire a duplicate PATCH.
   */
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const busy = saving || patch.isPending;

  const httpsPreview = (() => {
    try {
      return new URL(image.trim()).protocol === "https:";
    } catch {
      return false;
    }
  })();

  const onSave = async () => {
    if (savingRef.current) return;
    setError(null);
    setNotice(null);
    const body: { title?: string; description?: string; image?: string } = {};
    if (title.trim() !== baseline.title) body.title = title.trim();
    if (description.trim() !== baseline.description) {
      body.description = description.trim();
    }
    if (image.trim() !== baseline.image) body.image = image.trim();
    if (Object.keys(body).length === 0) {
      setNotice("No changes to save.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await patch.mutateAsync(body);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const parsed = userFacingApiError(err, "Could not save campaign.");
        setError(
          parsed.banner ?? Object.values(parsed.fields)[0] ?? "Could not save campaign.",
        );
      } else {
        setError(err instanceof Error ? err.message : "Could not save campaign.");
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal title="Edit campaign" onClose={onClose} dismissible={!busy}>
      <form
        noValidate
        data-testid="brand-campaign-editor"
        className={STACK.default}
        onSubmit={(e) => {
          e.preventDefault();
          void onSave();
        }}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          {httpsPreview ? (
            <RemoteImage
              src={image.trim()}
              label={title || detail.title}
              alt=""
              fallback="placeholder"
              className="aspect-video w-full shrink-0 overflow-hidden rounded-buzzCard object-cover sm:w-44"
            />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <TextField
              type="text"
              label="Title"
              size="compact"
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
            <TextArea
              label="Description"
              size="compact"
              rows={3}
              placeholder="e.g. Cold brew for tailgates and study-night tables"
              value={description}
              disabled={busy}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>
        <TextField
          type="url"
          label="Image (https)"
          size="compact"
          value={image}
          disabled={busy}
          onChange={(e) => setImage(e.target.value)}
        />
        {notice ? <Notice tone="neutral">{notice}</Notice> : null}
        {error ? <ErrorBanner>{error}</ErrorBanner> : null}
        <ModalActions onCancel={onClose} cancelDisabled={busy}>
          <Button
            type="submit"
            data-testid="brand-save-creative"
            loading={busy}
            loadingLabel="Saving..."
          >
            Save
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}

/** A sent acceptance opens results early; a sent denial/withdrawal must not. */
function showsResultsNow(
  stage: BrandDropDetail["stage"],
  applications: BrandDropApplicant[],
): boolean {
  if (stage === "live" || stage === "wrapped" || stage === "canceled") return true;
  return applications.some((a) => a.decision === "accepted" && a.decisionSentAt != null);
}

/** GET /api/brands/me/drops/:id. */
function ApiDropDetail({ dropId }: { dropId: string }) {
  const { data: detail, isLoading, error } = useBrandDropDetail(dropId);
  const [selectedTab, setSelectedTab] = useState<"posts" | "applicants" | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    if (!detail || selectedTab !== null) return;
    const apps = detail.applications ?? [];
    const showsTabs = showsResultsNow(detail.stage, apps);
    if (!showsTabs) return;
    const waiting = apps.some(
      (a: BrandDropApplicant) =>
        !a.accountErased && a.decisionSentAt == null && !ENDED_DECISIONS.has(a.decision),
    );
    setSelectedTab(detail.stage === "live" && waiting ? "applicants" : "posts");
  }, [detail, selectedTab]);

  if (isLoading) {
    return (
      <PageShell width="wide">
        <Loader label="Loading drop…" />
      </PageShell>
    );
  }

  if (error instanceof ApiError && error.status === 404) {
    return <Navigate to="/brand/dashboard" replace />;
  }

  if (error || !detail) {
    return (
      <PageShell width="wide" className={STACK.group}>
        {backLink}
        <StatePanel tone="danger">
          {error instanceof Error
            ? error.message
            : "Couldn’t load this drop. Please try again."}
        </StatePanel>
      </PageShell>
    );
  }

  const stage = detail.stage;
  const applications: BrandDropApplicant[] = detail.applications ?? [];
  // Results (tabs, posts) normally wait for live/wrapped/canceled. A sent
  // acceptance opens them early so a first activation is visible before the
  // apply window closes — sent denials, withdrawals and removals must not.
  const showResults = showsResultsNow(stage, applications);
  // Brands decide after applications close and until BUZZ wraps the drop;
  // before that they watch who applies.
  const canDecide = stage === "selecting" || stage === "live";
  const watching = stage === "upcoming" || stage === "applying";
  const waitingOnDecision = applications.some(
    (applicant) =>
      !applicant.accountErased &&
      applicant.decisionSentAt == null &&
      !ENDED_DECISIONS.has(applicant.decision),
  );
  const ended = stage === "wrapped" || stage === "canceled";
  const hasApplications = applications.some((applicant) => !applicant.accountErased);
  const applicantMode: ApplicantTableMode = watching
    ? "watching"
    : canDecide && (waitingOnDecision || (!showResults && !hasApplications))
      ? "deciding"
      : "summary";
  const activeTab =
    selectedTab ?? (canDecide && waitingOnDecision ? "applicants" : "posts");
  const capacityLine = formatCapacityLine(
    applications,
    detail.capacityTotal,
    detail.totalProductUnits,
    ended,
  );
  const campaignImageSrc = campaignImage(detail.image);
  const canEditCreative = detail.brandCanEditCreative && !ended;
  // Absent (older payloads/tests) means physical: never hide a shipment on a guess.
  const shipsProduct = detail.fulfillmentMode == null || detail.fulfillmentMode === "physical";

  // Editing can be revoked, or the drop can end, while the dialog is open.
  // Dropping the flag here (React's adjust-state-during-render pattern) keeps
  // a later restore from popping the dialog back open on its own. It runs
  // after the loading/error returns, so it cannot live in an effect.
  if (!canEditCreative && editOpen) setEditOpen(false);

  return (
    <PageShell width="wide" className={STACK.section}>
      <div className="flex flex-col gap-5">
        <PageHeader
          back={backLink}
          title={detail.title}
          description={detail.description}
          actions={<DropStageBadge stage={stage} />}
          className="mb-0"
        />
        {detail.publishedAt != null ? <CopyPublicDropUrl dropId={detail.id} /> : null}
      </div>

      <BrandDropTrackerStepper currentStage={stage} applyCloseAt={detail.applyCloseAt} />

      <Card kind="panel" pad="card" className="flex flex-col gap-5" data-testid="brand-drop-configuration">
        <CardHeader
          title="Campaign configuration"
          description={canEditCreative ? "Campaign setup." : "Read-only campaign setup."}
          actions={
            canEditCreative ? (
              <Button
                type="button"
                size="compact"
                aria-haspopup="dialog"
                data-testid="brand-edit-creative"
                onClick={() => setEditOpen(true)}
              >
                Edit campaign
              </Button>
            ) : undefined
          }
        />
        <div
          className={cn(
            campaignImageSrc && "grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]",
          )}
        >
          {campaignImageSrc ? (
            <RemoteImage
              src={campaignImageSrc}
              label={detail.title}
              alt={`${detail.title} campaign`}
              fallback="placeholder"
              className="aspect-video w-full overflow-hidden rounded-buzzCard object-cover"
            />
          ) : null}
          <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <ConfigurationValue label="Location" value={detail.location} />
            <ConfigurationValue label="Spots" value={String(detail.capacityTotal)} />
            <ConfigurationValue
              label="Product units"
              value={detail.totalProductUnits == null ? "Spot-only" : String(detail.totalProductUnits)}
            />
            <ConfigurationValue
              label="Applications open"
              value={`${formatDateTime(detail.applyOpenAt)} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}
            />
            <ConfigurationValue
              label="Applications close"
              value={`${formatDateTime(detail.applyCloseAt)} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}
            />
            <ConfigurationValue label="Campaign hashtag" value={detail.campaignHashtag || "Not set"} />
            <ConfigurationValue
              label="Fulfillment"
              value={
                FULFILLMENT_MODE_LABEL[
                  (detail.fulfillmentMode ?? "physical") as keyof typeof FULFILLMENT_MODE_LABEL
                ]
              }
            />
          </dl>
        </div>
      </Card>

      {stage !== "canceled" ? <BrandFulfillmentCard detail={detail} /> : null}

      {canEditCreative && editOpen ? (
        <BrandCampaignModal detail={detail} onClose={() => setEditOpen(false)} />
      ) : null}

      {showResults ? (
        <div className="flex flex-col gap-5">
          <Tabs
            label="Drop activity"
            tabs={[
              { id: "posts", label: "Posts by organization" },
              { id: "applicants", label: "Applicants" },
            ]}
            value={activeTab}
            onChange={setSelectedTab}
          />
          {activeTab === "posts" ? (
            <ApiDropOrgTable
              applicants={applications}
              description={capacityLine}
              canEditShipments={stage !== "canceled" && shipsProduct}
              shipsProduct={shipsProduct}
            />
          ) : (
            <ApiApplicantTable
              applicants={applications}
              dropId={detail.id}
              capacityTotal={detail.capacityTotal}
              totalProductUnits={detail.totalProductUnits}
              mode={applicantMode}
              ended={ended}
              shipsProduct={shipsProduct}
            />
          )}
        </div>
      ) : (
        <>
          {watching || canDecide ? (
            <ApiApplicantTable
              applicants={applications}
              dropId={detail.id}
              capacityTotal={detail.capacityTotal}
              totalProductUnits={detail.totalProductUnits}
              mode={applicantMode}
              choosableFrom={watching ? detail.applyCloseAt : undefined}
              shipsProduct={shipsProduct}
            />
          ) : null}
          {!canDecide ? (
            <StatePanel>Posts will appear here once your drop goes live.</StatePanel>
          ) : null}
        </>
      )}
    </PageShell>
  );
}

/** A placehold.co box is not a campaign image. */
function campaignImage(src: string | null | undefined): string | null {
  const value = displayableImageSrc(src);
  if (!value) return null;
  try {
    const host = new URL(value, "https://example.invalid").hostname.toLowerCase();
    if (host === "placehold.co" || host.endsWith(".placehold.co")) return null;
  } catch {
    return null;
  }
  return value;
}

function ConfigurationValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-quiet">{label}</dt>
      <dd className="mt-1 break-words text-sm text-primary">{value}</dd>
    </div>
  );
}

export default function BrandDropDetailPage() {
  const { dropId = "" } = useParams<{ dropId: string }>();
  return <ApiDropDetail key={dropId} dropId={dropId} />;
}
