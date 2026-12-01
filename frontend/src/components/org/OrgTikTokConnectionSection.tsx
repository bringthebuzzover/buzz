import { useState } from "react";
import { BadgeCheck, Link2, RefreshCw, Unlink } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useTikTokDisconnect } from "../../api/hooks/useTikTokHooks";
import type { components } from "../../api/generated/schema";
import { ApiError } from "../../api/errors";
import { ErrorBanner, Notice } from "../forms/controls";
import { Card } from "../ui/Card";
import { entityLinkClass, quietLinkClass } from "../ui/navItem";
import { TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { tiktokProfileUrl } from "../../utils/tiktokProfileUrl";
import {
  atTikTokHandle,
  canTikTokConnect,
  isTikTokLinkedStatus,
  type TiktokConnectionStatus,
} from "../../types/orgTikTok";

type TiktokProfile = components["schemas"]["OrgTiktokProfileResponse"];

/**
 * TikTok identity on Org Profile. Deliberately the same shape as the Instagram
 * and School email cards: one label, one value, one quiet action pinned to the
 * bottom — so the three stay the same height in every state.
 *
 * Connecting is not done here. The action opens ``TikTokConnectModal``, which
 * owns the handle prompt, the OAuth round trip, and the success/failure result.
 */
export default function OrgTikTokConnectionSection({
  status,
  effectiveHandle,
  onConnect,
}: {
  status: TiktokConnectionStatus;
  effectiveHandle: string | null;
  /** Opens the connect modal. Reconnect reuses the same flow. */
  onConnect: () => void;
  /** Accepted for call-site symmetry with the other identity cards. */
  tiktokProfile?: TiktokProfile | null | undefined;
}) {
  const { user } = useAuth();
  const viewingAs = Boolean(user?.impersonatedBy);
  const disconnect = useTikTokDisconnect();
  const [actionError, setActionError] = useState<string | null>(null);
  const [finishInTikTok, setFinishInTikTok] = useState(false);

  const linked = isTikTokLinkedStatus(status);
  const showConnect = canTikTokConnect(status) && !viewingAs;
  const showReconnect = status === "reconnect_required" && !viewingAs;
  const showDisconnect = linked && !viewingAs;

  const profileUrl = linked ? tiktokProfileUrl(effectiveHandle) : null;
  const handleDisplay = atTikTokHandle(effectiveHandle);
  const verified = Boolean(status === "connected" && effectiveHandle);

  const onDisconnect = async () => {
    setActionError(null);
    setFinishInTikTok(false);
    try {
      const { revoked } = await disconnect.mutateAsync();
      if (!revoked) setFinishInTikTok(true);
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not disconnect TikTok. Please try again.",
      );
    }
  };

  return (
    <Card
      kind="panel"
      pad="card"
      className="flex h-full flex-col gap-4"
      data-testid="org-tiktok-section"
    >
      <h2 className={TEXT.h3}>TikTok identity</h2>

      {linked ? (
        <div>
          <p className="text-xs text-quiet">Handle</p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-primary">
            {profileUrl ? (
              <a
                href={profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn("hover:underline", entityLinkClass)}
                data-testid="org-tiktok-linked-handle"
              >
                {handleDisplay}
              </a>
            ) : (
              <span data-testid="org-tiktok-linked-handle">{handleDisplay}</span>
            )}
            {verified ? (
              <BadgeCheck
                size={16}
                className="shrink-0 text-accent"
                aria-label="Connected on TikTok"
                data-testid="org-tiktok-verified"
              />
            ) : null}
          </p>
        </div>
      ) : (
        <div>
          <p className="text-xs text-quiet">Handle</p>
          <p className="mt-1 text-sm text-primary" data-testid="org-tiktok-none">
            Not connected
          </p>
        </div>
      )}

      {status === "reconnect_required" ? (
        <div data-testid="org-tiktok-reconnect-notice">
          <Notice tone="accent">
            TikTok authorization expired. Reconnect to link this account again.
          </Notice>
        </div>
      ) : null}

      {viewingAs ? (
        <p className="text-sm text-quiet" data-testid="org-tiktok-view-as">
          TikTok connect and disconnect are unavailable while viewing as this
          organization.
        </p>
      ) : null}

      {finishInTikTok ? (
        <div data-testid="org-tiktok-finish-in-app">
          <Notice tone="accent">
            BUZZ stopped using your TikTok account. To finish disconnecting, open
            TikTok → Settings and privacy → Security and permissions → Apps and
            services permissions, find BUZZ, and remove access.
          </Notice>
        </div>
      ) : null}

      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {showConnect || showReconnect || showDisconnect ? (
        <div className="mt-auto flex flex-col items-start gap-2">
          {showConnect ? (
            <button
              type="button"
              onClick={onConnect}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-connect"
            >
              <Link2 size={14} aria-hidden />
              Connect TikTok
            </button>
          ) : null}
          {showReconnect ? (
            <button
              type="button"
              onClick={onConnect}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-reconnect"
            >
              <RefreshCw size={14} aria-hidden />
              Reconnect TikTok
            </button>
          ) : null}
          {showDisconnect ? (
            <button
              type="button"
              disabled={disconnect.isPending}
              onClick={() => void onDisconnect()}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-disconnect"
            >
              <Unlink size={14} aria-hidden />
              {disconnect.isPending ? "Disconnecting…" : "Disconnect TikTok"}
            </button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
