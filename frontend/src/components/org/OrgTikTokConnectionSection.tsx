import { useState } from "react";
import { Link2, RefreshCw, Unlink } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import {
  useTikTokBindStart,
  useTikTokDisconnect,
} from "../../api/hooks/useTikTokHooks";
import { ApiError } from "../../api/errors";
import { ErrorBanner, Notice, TextField } from "../forms/controls";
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

export default function OrgTikTokConnectionSection({
  status,
  effectiveHandle,
  draftHandle,
  onDraftHandleChange,
  profileFormId,
}: {
  status: TiktokConnectionStatus;
  effectiveHandle: string | null;
  draftHandle: string;
  onDraftHandleChange: (value: string) => void;
  /** Associates the optional handle field with the profile save form when rendered outside it. */
  profileFormId?: string;
}) {
  const { user } = useAuth();
  const viewingAs = Boolean(user?.impersonatedBy);
  const bindStart = useTikTokBindStart();
  const disconnect = useTikTokDisconnect();
  const [actionError, setActionError] = useState<string | null>(null);
  const [localDisconnectNotice, setLocalDisconnectNotice] = useState(false);

  const linked = isTikTokLinkedStatus(status);
  const showConnect = canTikTokConnect(status) && !viewingAs;
  const showReconnect = status === "reconnect_required" && !viewingAs;
  const showDisconnect = linked && !viewingAs;
  const actionPending = bindStart.isPending || disconnect.isPending;

  const profileUrl = linked ? tiktokProfileUrl(effectiveHandle) : null;
  const handleDisplay = atTikTokHandle(effectiveHandle);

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

  return (
    <Card
      kind="panel"
      pad="card"
      className="flex flex-col gap-5"
      data-testid="org-tiktok-section"
    >
      <h2 className={TEXT.h3}>TikTok identity</h2>

      {status === "reconnect_required" ? (
        <Notice tone="accent" data-testid="org-tiktok-reconnect-notice">
          TikTok authorization expired. Reconnect to keep campaign features working.
        </Notice>
      ) : null}

      {linked ? (
        <div>
          <p className="text-xs text-quiet">Handle</p>
          {profileUrl ? (
            <a
              href={profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={cn("mt-1 inline-block text-sm hover:underline", entityLinkClass)}
              data-testid="org-tiktok-linked-handle"
            >
              {handleDisplay}
            </a>
          ) : (
            <p
              className="mt-1 text-sm text-primary"
              data-testid="org-tiktok-linked-handle"
            >
              {handleDisplay}
            </p>
          )}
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
            open TikTok → Settings → Security → Apps and websites, find BUZZ,
            and revoke access.
          </Notice>
        </div>
      ) : null}

      {actionError ? <ErrorBanner>{actionError}</ErrorBanner> : null}

      {showConnect || showReconnect || showDisconnect ? (
        <div className="flex flex-col items-start gap-2">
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