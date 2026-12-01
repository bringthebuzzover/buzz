import { useState } from "react";
import { BadgeCheck, Link2, RefreshCw, Unlink } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import {
  useTikTokBindStart,
  useTikTokDisconnect,
  useTikTokRefreshProfile,
} from "../../api/hooks/useTikTokHooks";
import type { components } from "../../api/generated/schema";
import { ApiError } from "../../api/errors";
import { formatCompactCount } from "../admin/labels";
import { ErrorBanner, Notice, TextField } from "../forms/controls";
import { Card } from "../ui/Card";
import { RemoteImage } from "../ui/RemoteImage";
import { entityLinkClass, quietLinkClass } from "../ui/navItem";
import { TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { safeHttpUrl } from "../../utils/safeHttpUrl";
import { tiktokProfileUrl } from "../../utils/tiktokProfileUrl";
import {
  atTikTokHandle,
  canTikTokConnect,
  isTikTokLinkedStatus,
  type TiktokConnectionStatus,
} from "../../types/orgTikTok";

type TiktokProfile = components["schemas"]["OrgTiktokProfileResponse"];

export default function OrgTikTokConnectionSection({
  status,
  effectiveHandle,
  tiktokProfile,
  draftHandle,
  onDraftHandleChange,
  profileFormId,
}: {
  status: TiktokConnectionStatus;
  effectiveHandle: string | null;
  tiktokProfile: TiktokProfile | null | undefined;
  draftHandle: string;
  onDraftHandleChange: (value: string) => void;
  /** Associates the optional handle field with the profile save form when rendered outside it. */
  profileFormId?: string;
}) {
  const { user } = useAuth();
  const viewingAs = Boolean(user?.impersonatedBy);
  const bindStart = useTikTokBindStart();
  const disconnect = useTikTokDisconnect();
  const refreshProfile = useTikTokRefreshProfile();
  const [actionError, setActionError] = useState<string | null>(null);
  const [localDisconnectNotice, setLocalDisconnectNotice] = useState(false);

  const linked = isTikTokLinkedStatus(status);
  const showConnect = canTikTokConnect(status) && !viewingAs;
  const showReconnect = status === "reconnect_required" && !viewingAs;
  const showDisconnect = linked && !viewingAs;
  const showRefresh = linked && status !== "reconnect_required" && !viewingAs;
  const actionPending =
    bindStart.isPending || disconnect.isPending || refreshProfile.isPending;

  const profileUrl = linked ? tiktokProfileUrl(effectiveHandle) : null;
  const handleDisplay = atTikTokHandle(effectiveHandle);
  const displayName = tiktokProfile?.displayName?.trim() || null;
  const bio = tiktokProfile?.bioDescription?.trim() || null;
  const avatarSrc = safeHttpUrl(tiktokProfile?.avatarUrl);
  const verified = Boolean(tiktokProfile?.isVerified);

  const onConnect = async () => {
    setActionError(null);
    try {
      const { authorizeUrl } = await bindStart.mutateAsync();
      window.location.href = authorizeUrl;
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not start TikTok connect. Please try again.",
      );
    }
  };

  const onDisconnect = async () => {
    setActionError(null);
    setLocalDisconnectNotice(false);
    try {
      const { revoked } = await disconnect.mutateAsync();
      if (!revoked) {
        setLocalDisconnectNotice(true);
      }
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not disconnect TikTok. Please try again.",
      );
    }
  };

  const onRefresh = async () => {
    setActionError(null);
    try {
      await refreshProfile.mutateAsync();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not refresh TikTok profile. Please try again.",
      );
    }
  };

  return (
    <Card
      kind="panel"
      pad="card"
      className="flex flex-col gap-5"
      data-testid="org-tiktok-section"
    >
      <h2 className={TEXT.h3}>TikTok identity</h2>

      {status === "reconnect_required" ? (
        <div data-testid="org-tiktok-reconnect-notice">
          <Notice tone="accent">
            TikTok authorization expired. Reconnect to link this account again.
          </Notice>
        </div>
      ) : null}

      {linked ? (
        <div className="flex flex-col gap-5" data-testid="org-tiktok-linked-profile">
          <div className="flex items-start gap-4">
            <div className="shrink-0" data-testid="org-tiktok-avatar">
              <RemoteImage
                src={avatarSrc}
                label={handleDisplay}
                alt=""
                className="h-14 w-14 rounded-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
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
                    aria-label="Verified on TikTok"
                    data-testid="org-tiktok-verified"
                  />
                ) : null}
              </p>
              {displayName ? (
                <p className="mt-2 text-sm text-primary" data-testid="org-tiktok-display-name">
                  {displayName}
                </p>
              ) : null}
            </div>
          </div>
          {bio ? (
            <div>
              <p className="text-xs text-quiet">Bio</p>
              <p className="mt-1 text-sm text-primary" data-testid="org-tiktok-bio">
                {bio}
              </p>
            </div>
          ) : null}
          <div
            className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-primary"
            data-testid="org-tiktok-stats"
          >
            <span>
              <span className="text-quiet">Followers </span>
              {formatCompactCount(tiktokProfile?.followerCount)}
            </span>
            <span>
              <span className="text-quiet">Likes </span>
              {formatCompactCount(tiktokProfile?.likesCount)}
            </span>
            <span>
              <span className="text-quiet">Videos </span>
              {formatCompactCount(tiktokProfile?.videoCount)}
            </span>
          </div>
        </div>
      ) : (
        <TextField
          id="org-profile-tiktok"
          form={profileFormId}
          label={
            <>
              Handle{" "}
              <span className="font-normal text-quiet">(optional — saved with profile)</span>
            </>
          }
          value={draftHandle}
          onChange={(e) => onDraftHandleChange(e.target.value)}
          placeholder="@yourorg"
          data-testid="org-tiktok-draft-handle"
        />
      )}

      {viewingAs ? (
        <p className="text-sm text-quiet" data-testid="org-tiktok-view-as">
          TikTok connect and disconnect are unavailable while viewing as this
          organization.
        </p>
      ) : null}

      {localDisconnectNotice ? (
        <div data-testid="org-tiktok-finish-in-app">
          <Notice tone="accent">
            BUZZ stopped using your TikTok account. To finish disconnecting,
            open TikTok → Settings and privacy → Security and permissions →
            Apps and services permissions, find BUZZ, and remove access.
          </Notice>
        </div>
      ) : null}

      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {showConnect || showReconnect || showDisconnect || showRefresh ? (
        <div className="flex flex-col items-start gap-2">
          {showRefresh ? (
            <button
              type="button"
              disabled={actionPending}
              onClick={() => void onRefresh()}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-refresh"
            >
              <RefreshCw size={14} aria-hidden />
              {refreshProfile.isPending ? "Refreshing…" : "Refresh"}
            </button>
          ) : null}
          {showConnect ? (
            <button
              type="button"
              disabled={actionPending}
              onClick={() => void onConnect()}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-connect"
            >
              <Link2 size={14} aria-hidden />
              {bindStart.isPending ? "Starting…" : "Connect TikTok"}
            </button>
          ) : null}
          {showReconnect ? (
            <button
              type="button"
              disabled={actionPending}
              onClick={() => void onConnect()}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-reconnect"
            >
              <RefreshCw size={14} aria-hidden />
              {bindStart.isPending ? "Starting…" : "Reconnect TikTok"}
            </button>
          ) : null}
          {showDisconnect ? (
            <button
              type="button"
              disabled={actionPending}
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