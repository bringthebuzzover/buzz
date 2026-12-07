/**
 * Single row in My Campaigns. Pen `Campaign / Row`: 72px thumb, brand, title,
 * tracking meta when Accepted, the status badge, and a chevron to the detail
 * page (`/org/campaigns/:applicationId`).
 */
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import type { OrgCampaignStatus } from "../../types/orgCampaign";
import { ORG_CAMPAIGN_STATUS_LABELS } from "../../types/orgCampaign";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { RemoteImage } from "../ui/RemoteImage";
import { TEXT, type Tone } from "../../theme/tokens";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";

type CampaignRowProps = {
  applicationId: string;
  brandName: string;
  title: string;
  image: string;
  status: OrgCampaignStatus;
  shipments?: { trackingNumber: string }[];
};

/**
 * Pen badges: waiting on a decision is the yellow wash, a seat on its way is
 * the yellow outline, Posted is the paper fill, Wrapped and Canceled quiet.
 */
const STATUS_TONE: Record<OrgCampaignStatus, Tone> = {
  applied: "warn",
  under_review: "warn",
  accepted: "neutral",
  ready: "neutral",
  shipped: "pending",
  delivered: "pending",
  posted: "success",
  wrapped: "neutral",
  canceled: "neutral",
};

export function CampaignStatusBadge({
  status,
  className,
}: {
  status: OrgCampaignStatus;
  className?: string;
}) {
  return (
    <Chip
      tone={STATUS_TONE[status]}
      dot={status !== "wrapped" && status !== "canceled"}
      className={cn(status === "accepted" || status === "ready" ? "text-primary" : undefined, className)}
    >
      {ORG_CAMPAIGN_STATUS_LABELS[status]}
    </Chip>
  );
}

export default function CampaignRow({
  applicationId,
  brandName,
  title,
  image,
  status,
  shipments,
}: CampaignRowProps) {
  return (
    <Link
      to={`/org/campaigns/${applicationId}`}
      className={cn("block rounded-buzzBoard", focusRingClass)}
    >
      <Card
        kind="tile"
        pad="default"
        className="flex items-center gap-5 transition hover:border-primary"
      >
        <RemoteImage
          src={image}
          label={brandName}
          alt=""
          fallback="placeholder"
          className="h-[72px] w-[72px] shrink-0 rounded-buzzCard object-cover"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="truncate text-xs uppercase tracking-[0.05em] text-quiet max-md:line-clamp-2 max-md:whitespace-normal max-md:text-muted">
            {brandName}
          </p>
          <h3 className="text-xl font-medium leading-tight text-primary max-md:line-clamp-2">
            {title}
          </h3>
          {status === "accepted" && shipments && shipments.length > 0 ? (
            <p className={cn(TEXT.body, "text-muted")}>
              {shipments.length === 1
                ? `Tracking #${shipments[0].trackingNumber}`
                : `${shipments.length} tracking numbers`}
            </p>
          ) : null}
          <CampaignStatusBadge status={status} className="self-start md:hidden" />
        </div>
        <CampaignStatusBadge status={status} className="max-md:hidden" />
        <ChevronRight size={18} className="shrink-0 text-quiet" aria-hidden />
      </Card>
    </Link>
  );
}
