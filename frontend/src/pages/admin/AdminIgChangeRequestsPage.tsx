/** Shared review queue for organization and brand Instagram requests and org address changes. */
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import {
  useAdminBrandIgChangeRequests,
  useAdminIgChangeRequests,
  useAdminShippingChangeRequests,
} from "../../api/hooks/useAdminHooks";
import {
  AdminTable,
  Cell,
  FilterSelect,
  PageHeading,
  Pill,
  entityLinkClass,
  QueryState,
  Row,
  rowActionClass,
} from "../../components/admin/AdminPrimitives";
import { formatDate } from "../../components/admin/labels";
import { formatShippingAddress } from "../../utils/shippingAddress";
import { GAP, PAD, SURFACE, TEXT } from "../../theme/tokens";
import { focusRingClass } from "../../theme/controls";
import { cn } from "../../theme/cn";

const STATUS_FILTERS = [
  { value: null, label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "denied", label: "Denied" },
] as const;

const ACCOUNT_FILTERS = [
  { value: null, label: "All accounts" },
  { value: "organization", label: "Orgs" },
  { value: "brand", label: "Brands" },
] as const;

const CHANGE_FILTERS = [
  { value: null, label: "Any change" },
  { value: "instagram", label: "Instagram" },
  // "Shipping address" is the longest label and it forced the row to wrap on a
  // phone; "Address" is the same change in half the width.
  { value: "address", label: "Address" },
] as const;

const HEADERS = ["Account", "Type", "Change", "Status", "Created", ""] as const;

type ListedRequest = {
  key: string;
  type: "Organization" | "Brand";
  name: string;
  accountTo: string;
  change: string;
  status: string;
  createdAt: number | null;
  openTo: string;
};

function statusTone(status: string): "good" | "warn" | "bad" | "neutral" {
  if (status === "approved") return "good";
  if (status === "pending") return "warn";
  if (status === "denied") return "bad";
  return "neutral";
}

function atHandle(raw: string): string {
  const handle = raw.replace(/^@/, "").trim();
  return handle ? `@${handle}` : "—";
}

/** `old → new` split so the pair can be laid out on two lines on a phone. */
function splitChange(change: string): { from: string; to: string } {
  const [from, to] = change.split(" → ");
  return { from: from ?? change, to: to ?? "" };
}

/**
 * Phone card for one request. The whole card opens the request (stretched
 * link on the chevron) and the name stays a link to the account, which is the
 * secondary action the desktop table offers in its own column.
 */
function ChangeCard({ ticket }: { ticket: ListedRequest }) {
  const { from, to } = splitChange(ticket.change);
  const pending = ticket.status === "pending";
  return (
    <div
      data-change-card
      className={cn(
        "relative",
        // Pending takes the kit's warm surface (accent border + wash); every
        // other request sits on the standard nested tile.
        pending ? SURFACE.cardWarm : SURFACE.tile,
        PAD.default,
      )}
    >
      <div className={cn("flex items-start", GAP.tight)}>
        <div className="min-w-0 flex-1">
          <Link
            to={ticket.accountTo}
            className={cn(
              "relative z-10 break-words text-primary hover:text-accent",
              TEXT.body,
              focusRingClass,
            )}
          >
            {ticket.name}
          </Link>
          <p className={cn("mt-0.5 text-quiet", TEXT.micro)}>{ticket.type}</p>
        </div>
        <Link
          to={ticket.openTo}
          aria-label={`Open request for ${ticket.name}`}
          className={cn(
            "shrink-0 text-quiet after:absolute after:inset-0 after:content-[''] hover:text-primary",
            focusRingClass,
          )}
        >
          <ChevronRight size={16} aria-hidden />
        </Link>
      </div>

      <div
        className={cn(
          "mt-3 grid grid-cols-[minmax(0,1fr)_6.75rem] border-t pt-3",
          pending ? "border-buzz-yellowLine" : "border-line",
          GAP.default,
        )}
      >
        <div className={cn("min-w-0", GAP.tight)}>
          <p className={cn("text-quiet", TEXT.micro)}>Change</p>
          {/* Breaks between the two values, never inside a handle. */}
          <p className={cn("flex flex-wrap items-baseline gap-x-1", TEXT.body)}>
            <span className="text-muted">{from}</span>
            {to ? (
              <>
                <span className="text-quiet" aria-hidden>
                  →
                </span>
                <span className="text-primary">{to}</span>
              </>
            ) : null}
          </p>
        </div>
        <div
          className={cn(
            "min-w-0 border-l pl-4",
            pending ? "border-buzz-yellowLine" : "border-line",
          )}
        >
          <p className={cn("text-quiet", TEXT.micro)}>Created</p>
          <p className={cn("mt-0.5 text-primary", TEXT.body)}>
            {formatDate(ticket.createdAt)}
          </p>
        </div>
      </div>

      <div className="mt-3">
        <span data-change-card-status className="contents">
          {pending ? (
            // `onWarm` is the accent-fill pill: on the warm card surface the
            // `warn` tone's yellow-on-yellow would have no edge.
            <Pill tone="onWarm">{ticket.status}</Pill>
          ) : (
            <Pill tone={statusTone(ticket.status)}>{ticket.status}</Pill>
          )}
        </span>
      </div>
    </div>
  );
}

export default function AdminIgChangeRequestsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get("status");
  const account = searchParams.get("account");
  const change = searchParams.get("change");

  /** Set or clear one filter param, keeping the others and replacing history. */
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };
  const hasFilters = Boolean(status || account || change);
  const showOrgInstagram = account !== "brand" && change !== "address";
  const showBrandInstagram = account !== "organization" && change !== "address";
  const showAddress = account !== "brand" && change !== "instagram";
  const orgRequests = useAdminIgChangeRequests(status ?? undefined);
  const brandRequests = useAdminBrandIgChangeRequests(status ?? undefined);
  const addressRequests = useAdminShippingChangeRequests(status ?? undefined);

  if (searchParams.has("type")) {
    const next = new URLSearchParams(searchParams);
    if (!next.has("account")) next.set("account", next.get("type") ?? "");
    next.delete("type");
    return <Navigate to={`/admin/changes?${next.toString()}`} replace />;
  }

  const rows: ListedRequest[] = [];
  if (showOrgInstagram) {
    for (const ticket of orgRequests.data ?? []) {
      rows.push({
        key: `org-instagram-${ticket.id}`,
        type: "Organization",
        name: ticket.orgName ?? "Organization",
        accountTo: `/admin/orgs/${ticket.userId}`,
        change: `${atHandle(ticket.currentHandle)} → ${atHandle(ticket.requestedHandle)}`,
        status: ticket.status,
        createdAt: ticket.createdAt,
        openTo: `/admin/changes/ig/${ticket.id}`,
      });
    }
  }
  if (showBrandInstagram) {
    for (const ticket of brandRequests.data ?? []) {
      rows.push({
        key: `brand-instagram-${ticket.id}`,
        type: "Brand",
        name: ticket.brandName,
        accountTo: `/admin/brands/${ticket.brandId}`,
        change: `${atHandle(ticket.currentHandle)} → ${atHandle(ticket.requestedHandle)}`,
        status: ticket.status,
        createdAt: ticket.createdAt,
        openTo: `/admin/brands/${ticket.brandId}`,
      });
    }
  }
  if (showAddress) {
    for (const ticket of addressRequests.data ?? []) {
      rows.push({
        key: `org-address-${ticket.id}`,
        type: "Organization",
        name: ticket.orgName ?? "Organization",
        accountTo: `/admin/orgs/${ticket.requesterUserId}`,
        change: `${formatShippingAddress(ticket.currentAddress)} → ${formatShippingAddress(ticket.requestedAddress)}`,
        status: ticket.status,
        createdAt: ticket.createdAt,
        openTo: `/admin/changes/address/${ticket.id}`,
      });
    }
  }
  rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

  const pending = (showOrgInstagram && orgRequests.isPending) ||
    (showBrandInstagram && brandRequests.isPending) ||
    (showAddress && addressRequests.isPending);
  const failed = (showOrgInstagram && orgRequests.isError) ||
    (showBrandInstagram && brandRequests.isError) ||
    (showAddress && addressRequests.isError);
  const ready = (!showOrgInstagram || Boolean(orgRequests.data)) &&
    (!showBrandInstagram || Boolean(brandRequests.data)) &&
    (!showAddress || Boolean(addressRequests.data));

  return (
    <div>
      <PageHeading
        title="Changes"
        subtitle="Review organization and brand Instagram requests, plus organization shipping address changes."
      />
      {/* Three dropdowns on one row where they fit; the row wraps whole chips
          rather than clipping a chosen value when they do not. */}
      <div className={cn("mb-3 flex flex-wrap items-center", GAP.tight)}>
        <FilterSelect
          label="Account"
          options={ACCOUNT_FILTERS}
          value={account}
          onChange={(next) => setParam("account", next)}
        />
        <FilterSelect
          label="Change"
          options={CHANGE_FILTERS}
          value={change}
          onChange={(next) => setParam("change", next)}
        />
        <FilterSelect
          label="Status"
          options={STATUS_FILTERS}
          value={status}
          onChange={(next) => setParam("status", next)}
        />
      </div>
      <QueryState isPending={pending} isError={failed} label="change requests" />
      {ready && (
        <AdminTable
          headers={HEADERS}
          isEmpty={rows.length === 0}
          empty={hasFilters ? "No change requests match these filters." : "No change requests yet."}
          clearFilters={hasFilters}
          cards={rows.map((ticket) => (
            <ChangeCard key={ticket.key} ticket={ticket} />
          ))}
        >
          {rows.map((ticket) => (
            <Row key={ticket.key} attention={ticket.status === "pending"}>
              <Cell><Link to={ticket.accountTo} className={entityLinkClass}>{ticket.name}</Link></Cell>
              <Cell>{ticket.type}</Cell>
              <Cell>{ticket.change}</Cell>
              <Cell>
                {/* On the warm row the `warn` pill's yellow-on-yellow has no
                    edge, so pending takes the accent fill here too. */}
                <Pill tone={ticket.status === "pending" ? "onWarm" : statusTone(ticket.status)}>
                  {ticket.status}
                </Pill>
              </Cell>
              <Cell>{formatDate(ticket.createdAt)}</Cell>
              <Cell align="right"><Link to={ticket.openTo} className={rowActionClass}>Open</Link></Cell>
            </Row>
          ))}
        </AdminTable>
      )}
    </div>
  );
}
