/**
 * `/org/campaigns/:campaignId` — per-status detail view.
 *
 * Renders from the real backend (GET /api/campaigns/:id + derived status).
 */
import { useState, type ReactNode } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import ApiPostSelector from "../../components/org/ApiPostSelector";
import CopyField from "../../components/drop/CopyField";
import { CampaignStatusBadge } from "../../components/org/CampaignRow";
import {
  useCampaignAggregate,
  useCampaignDetail,
  type CampaignDetail,
  useSetCampaignDelivered,
  useWithdrawCampaign,
} from "../../api/hooks/useOrgHooks";
import { Button, ErrorBanner } from "../../components/forms/controls";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { ApiError } from "../../api/errors";
import { SEATED_STATUSES, deriveOrgCampaignStatus } from "../../utils/orgCampaignStatus";
import type { SeatProgress } from "../../utils/dropStage";
import PageShell from "../../components/site/PageShell";
import { Card, CardHeader, StatCard } from "../../components/ui/Card";
import { BackLink, PageHeader } from "../../components/ui/PageHeader";
import { Loader } from "../../components/ui/EmptyState";
import { StatePanel } from "../../components/ui/StatePanel";
import { SURFACE, TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { OrgTracking } from "../../components/org/OrgTracking";

/** Pen `Stat` row: Posts, Likes, Comments, Instagram Reach. */
function CampaignMetrics({
  agg,
}: {
  agg: {
    postCount: number;
    likes: number;
    comments: number;
    estimatedReach: number;
  };
}) {
  const stats = [
    { label: "Posts", value: agg.postCount },
    { label: "Likes", value: agg.likes },
    { label: "Comments", value: agg.comments },
    { label: "Instagram Reach", value: agg.estimatedReach },
  ];
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      {stats.map((stat) => (
        <StatCard
          key={stat.label}
          label={stat.label}
          value={stat.value.toLocaleString()}
        />
      ))}
    </div>
  );
}

/** Leave the drop. The API refuses once a package has shipped (BUZZ handles that). */
function WithdrawButton({ applicationId, dropId }: { applicationId: string; dropId: string }) {
  const withdraw = useWithdrawCampaign(applicationId, dropId);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="compact"
        data-testid="campaign-withdraw"
        onClick={() => setOpen(true)}
      >
        Withdraw
      </Button>
      {open ? (
        <ConfirmDialog
          title="Withdraw from this drop"
          description="Your seat goes back to the brand and the drop leaves My campaigns. You can apply again while applications are open."
          confirmLabel="Withdraw"
          pendingLabel="Withdrawing…"
          destructive
          pending={withdraw.isPending}
          fallbackError="Could not withdraw."
          submitTestId="campaign-withdraw-confirm"
          onConfirm={async () => {
            await withdraw.mutateAsync(undefined);
            navigate("/org/campaigns", { replace: true });
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** "I received the package": the org confirms the product arrived; undo if tapped by mistake. */
function DeliveredControl({ detail }: { detail: CampaignDetail }) {
  const setDelivered = useSetCampaignDelivered(detail.id);
  const delivered = detail.deliveredAt != null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        {delivered ? (
          <span className={cn(TEXT.body, "text-muted")} data-testid="campaign-delivered">
            Received {new Date(detail.deliveredAt as number).toLocaleDateString()}
          </span>
        ) : null}
        <Button
          type="button"
          variant={delivered ? "ghost" : "primary"}
          size="compact"
          data-testid="campaign-delivered-toggle"
          loading={setDelivered.isPending}
          onClick={() => setDelivered.mutate(!delivered)}
        >
          {delivered ? "Undo" : "I received the package"}
        </Button>
      </div>
      {setDelivered.error ? (
        <ErrorBanner>{setDelivered.error.message}</ErrorBanner>
      ) : null}
    </div>
  );
}

const backLink = <BackLink to="/org/campaigns">Back to My campaigns</BackLink>;

/** What the org sees instead of shipping on a link/instructions drop. */
function ActivationKitPanel({
  kit,
  wideInstructions,
  mode,
  posted,
}: {
  kit: CampaignDetail["activationKit"];
  wideInstructions: CampaignDetail["fulfillmentInstructions"];
  mode: CampaignDetail["fulfillmentMode"];
  posted: boolean;
}) {
  const hasKit = Boolean(
    kit && (kit.code != null || kit.url != null || kit.instructions != null),
  );
  if (!hasKit && !wideInstructions) {
    // A seat can post before the details are filled in; don't claim it's pending then.
    if (posted) return null;
    return <StatePanel>This brand is still preparing your details. Check back soon.</StatePanel>;
  }
  return (
    <div className="flex flex-col gap-3">
      {wideInstructions ? (
        <p className={cn(TEXT.body, "whitespace-pre-wrap text-muted")}>{wideInstructions}</p>
      ) : null}
      {mode === "code" && kit?.code ? (
        <CopyField label="code" value={kit.code} testId="activation-kit-code" size="compact" />
      ) : null}
      {mode === "link" && kit?.url ? (
        <CopyField label="link" value={kit.url} testId="activation-kit-url" size="compact" />
      ) : null}
      {mode === "instructions" && kit?.instructions ? (
        <p className={cn(SURFACE.inset, TEXT.body, "whitespace-pre-wrap p-4 text-muted")}>
          {kit.instructions}
        </p>
      ) : null}
    </div>
  );
}

/** What the org reads once accepted, shaped by how the drop is fulfilled. */
function acceptedCopy(mode: CampaignDetail["fulfillmentMode"]): { title: string; description: ReactNode } {
  if (mode == null || mode === "physical") {
    return { title: "Accepted", description: "Accepted — awaiting shipping." };
  }
  if (mode === "code") {
    return { title: "Your code", description: "Accepted — your code is below." };
  }
  if (mode === "link") {
    return { title: "Your link", description: "Accepted — your link is below." };
  }
  return { title: "Your instructions", description: "Accepted — here is what to post." };
}

/** What the org reads at each step of its own seat (plan §3.3), once accepted. */
const SEAT_COPY: Record<Exclude<SeatProgress, "accepted" | "ready">, { title: string; description: ReactNode }> = {
  shipped: {
    title: "On the way",
    description: (
      <>
        You are accepted! Your shipment is on the way.{" "}
        <span className="text-accent">
          Once it arrives, mark it received and link a post or reel below.
        </span>
      </>
    ),
  },
  delivered: {
    title: "Delivered",
    description: (
      <>
        Your product arrived. <span className="text-accent">Link a post or reel below.</span>
      </>
    ),
  },
  posted: {
    title: "Posted",
    description: (
      <>
        Your posts are linked. Metrics update below;{" "}
        <span className="text-accent">link more any time.</span>
      </>
    ),
  },
};

function seatHeading(
  status: SeatProgress,
  mode: CampaignDetail["fulfillmentMode"],
): { title: string; description: ReactNode } {
  if (status === "accepted" || status === "ready") {
    return acceptedCopy(mode);
  }
  return SEAT_COPY[status];
}

function ApiCampaignDetail() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const { data: detail, isLoading, error } = useCampaignDetail(campaignId);
  const { data: aggregate } = useCampaignAggregate(campaignId);

  if (isLoading) {
    return (
      <PageShell width="wide">
        <Loader className="py-16" />
      </PageShell>
    );
  }

  if (error instanceof ApiError && error.status === 404) {
    return <Navigate to="/org/campaigns" replace />;
  }

  if (error || !detail) {
    return (
      <PageShell width="wide">
        <div className="mb-6">{backLink}</div>
        <StatePanel tone="danger">
          {error instanceof Error
            ? error.message
            : "Couldn’t load this campaign. Please try again."}
        </StatePanel>
      </PageShell>
    );
  }

  const status = deriveOrgCampaignStatus(detail);
  if (status == null) {
    return <Navigate to="/org/campaigns" replace />;
  }

  const agg = aggregate ?? {
    postCount: 0,
    likes: 0,
    comments: 0,
    engagement: 0,
    estimatedReach: 0,
  };
  const shipments = detail.shipments ?? [];
  const onTheWay = shipments.length > 0;
  const seated = SEATED_STATUSES.includes(status);
  // Self-withdrawal ends when the drop ends or anything ships.
  const canWithdraw =
    detail.stage !== "wrapped" &&
    detail.stage !== "canceled" &&
    (status === "applied" || status === "under_review" || (seated && !onTheWay));
  // Absent (older payloads/tests) means physical: never hide shipping on a guess.
  const physical = detail.fulfillmentMode == null || detail.fulfillmentMode === "physical";
  const hasKitContent = Boolean(
    detail.fulfillmentInstructions ||
      (detail.activationKit &&
        (detail.activationKit.code != null ||
          detail.activationKit.url != null ||
          detail.activationKit.instructions != null)),
  );
  // Keep a filled activation kit visible after wrap-up so the org still has its
  // code/link during the post-wrap grace window, and skip an empty card when posted without a kit.
  const showKitCard = !physical && (hasKitContent || (seated && status !== "posted"));
  // The "your code/link is below" line may only appear once that artifact is
  // actually there. Wide instructions alone (the normal order of work) are not
  // enough; for instructions mode the wide text is the artifact.
  const artifactReady =
    detail.fulfillmentMode === "instructions"
      ? Boolean(detail.fulfillmentInstructions?.trim()) ||
        detail.activationKit?.instructions != null
      : detail.fulfillmentMode === "code"
        ? detail.activationKit?.code != null
        : detail.fulfillmentMode === "link"
          ? detail.activationKit?.url != null
          : false;
  const seatCopy = seated ? seatHeading(status as SeatProgress, detail.fulfillmentMode) : null;
  // "Your code/link" only once that artifact exists. Before then the card is a
  // plain acceptance with whatever the brand has shared so far.
  const seatTitle =
    status === "accepted" && showKitCard && !artifactReady ? "Accepted" : seatCopy?.title;
  // Physical drops can carry drop-wide notes too; an accepted seat keeps seeing
  // them after wrap, when the status leaves the seated set.
  const physicalInstructions =
    physical && detail.decision === "accepted" && detail.fulfillmentInstructions
      ? detail.fulfillmentInstructions
      : null;

  return (
    <PageShell width="wide" className="flex flex-col gap-10">
      <PageHeader
        className="mb-0"
        back={backLink}
        kicker={
          <span className="uppercase tracking-[0.05em] text-accent">
            {detail.brandName}
          </span>
        }
        title={detail.title}
        description={detail.description ?? ""}
        actions={
          <div className="flex items-center gap-3">
            {canWithdraw ? <WithdrawButton applicationId={detail.id} dropId={detail.dropId} /> : null}
            <CampaignStatusBadge status={status} />
          </div>
        }
      />

      {status === "canceled" ? (
        <Card kind="panel" pad="card">
          <CardHeader
            className="mb-0"
            title="This drop was canceled"
            description="BUZZ canceled this drop. Nothing more is needed from you; any posts you linked stay as they are."
          />
        </Card>
      ) : null}

      {status === "applied" || status === "under_review" ? (
        <Card kind="panel" pad="card">
          <CardHeader
            className="mb-5"
            title={`${detail.brandName} is reviewing your application`}
            description={`Submitted on ${new Date(detail.appliedAt).toLocaleDateString()}. We will let you know once a decision has been made.`}
          />
          {detail.pitch ? (
            <blockquote className={cn(SURFACE.inset, TEXT.body, "p-4 text-muted")}>
              {detail.pitch}
            </blockquote>
          ) : null}
        </Card>
      ) : null}

      {seatCopy || status === "wrapped" ? (
        <>
          {seatCopy || onTheWay || showKitCard || physicalInstructions ? (
            <Card kind="panel" pad="card">
              <CardHeader
                className={onTheWay || showKitCard ? "mb-5" : "mb-0"}
                title={
                  seatTitle ??
                  (showKitCard
                    ? acceptedCopy(detail.fulfillmentMode).title
                    : physicalInstructions
                      ? "Campaign instructions"
                      : "Shipments")
                }
                // Only the accepted line promises the artifact is below, so it
                // is the only one hidden until the artifact exists. A posted
                // seat keeps its own line even when the card is showing.
                description={
                  status === "accepted" && showKitCard && !artifactReady
                    ? undefined
                    : seatCopy?.description
                }
              />
              {physicalInstructions ? (
                <p className={cn(TEXT.body, "mb-5 whitespace-pre-wrap text-muted")}>
                  {physicalInstructions}
                </p>
              ) : null}
              {showKitCard ? (
                <ActivationKitPanel
                  kit={detail.activationKit}
                  wideInstructions={detail.fulfillmentInstructions}
                  mode={detail.fulfillmentMode}
                  posted={status === "posted"}
                />
              ) : onTheWay ? (
                <>
                  <OrgTracking shipments={shipments} />
                  {seated ? (
                    <div className="mt-5">
                      <DeliveredControl detail={detail} />
                    </div>
                  ) : null}
                </>
              ) : null}
            </Card>
          ) : null}
          <CampaignMetrics agg={agg} />
          {status === "wrapped" ? (
            <Card kind="panel" pad="card">
              <CardHeader
                className="mb-0"
                title="Final results"
                description={
                  detail.linksOpen
                    ? "This campaign has wrapped. You can still link late posts for a few weeks."
                    : "This campaign has ended. Your linked posts are read-only — final metrics are shown above."
                }
              />
            </Card>
          ) : null}
          <ApiPostSelector applicationId={detail.id} readOnly={!detail.linksOpen} />
        </>
      ) : null}
    </PageShell>
  );
}

export default function OrgCampaignDetailPage() {
  return <ApiCampaignDetail />;
}
