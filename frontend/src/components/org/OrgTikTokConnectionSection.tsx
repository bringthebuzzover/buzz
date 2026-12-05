import { useState } from "react";
import { BadgeCheck, Link2, Pencil, RefreshCw, Unlink } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useUpdateOrgProfile } from "../../api/hooks/useOrgHooks";
import { useTikTokDisconnect } from "../../api/hooks/useTikTokHooks";
import type { components } from "../../api/generated/schema";
import { ApiError } from "../../api/errors";
import { Button, ErrorBanner, Notice, TextField } from "../forms/controls";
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

function normalizeManualHandle(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? "").trim().replace(/^@+/, "").trim();
  return cleaned || null;
}

function HandleValue({
  profileUrl,
  handleDisplay,
  testId,
}: {
  profileUrl: string | null;
  handleDisplay: string;
  testId: string;
}) {
  if (profileUrl) {
    return (
      <a
        href={profileUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cn("hover:underline", entityLinkClass)}
        data-testid={testId}
      >
        {handleDisplay}
      </a>
    );
  }
  return <span data-testid={testId}>{handleDisplay}</span>;
}

/**
 * TikTok identity on Org Profile. Deliberately the same shape as the Instagram
 * and School email cards: one label, one value, one quiet action pinned to the
 * bottom — so the three stay the same height in every state.
 *
 * Connecting is not done here. The action opens ``TikTokConnectModal``, which
 * owns the handle prompt, the OAuth round trip, and the success/failure result.
 * When TikTok OAuth is ``disabled``, orgs can still view and edit their manual
 * handle inline.
 */
export default function OrgTikTokConnectionSection({
  status,
  effectiveHandle,
  onConnect,
  onSaveManualHandle,
  featureEnabled = true,
}: {
  status: TiktokConnectionStatus;
  effectiveHandle: string | null;
  /** Opens the connect modal. Reconnect reuses the same flow. */
  onConnect: () => void;
  /** Saves a manual TikTok handle when OAuth is disabled. */
  onSaveManualHandle?: (value: string | null) => Promise<void>;
  /** Accepted for call-site symmetry with the other identity cards. */
  tiktokProfile?: TiktokProfile | null | undefined;
  /**
   * TikTok feature flag. False means the card still holds its slot in the row
   * but offers nothing: no handle, no actions. A hidden card would reflow the
   * other two and make the row jump whenever the flag changes, so "not
   * available" is a designed state, not an absent card.
   */
  featureEnabled?: boolean;
}) {
  const { user } = useAuth();
  const viewingAs = Boolean(user?.impersonatedBy);
  const disconnect = useTikTokDisconnect();
  const updateProfile = useUpdateOrgProfile();
  const [actionError, setActionError] = useState<string | null>(null);
  const [finishInTikTok, setFinishInTikTok] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftHandle, setDraftHandle] = useState("");
  const [savingHandle, setSavingHandle] = useState(false);

  const linked = isTikTokLinkedStatus(status);
  const disabled = status === "disabled";
  /** Unlinked is "OAuth is on, nothing connected yet"; the typed handle is still ours. */
  const manualOnly = disabled || status === "unlinked";
  const showConnect = canTikTokConnect(status) && !viewingAs;
  const showReconnect = status === "reconnect_required" && !viewingAs;
  const showDisconnect = linked && !viewingAs;
  const showManualEdit = manualOnly && !viewingAs && !editing;

  const profileUrl = linked || manualOnly ? tiktokProfileUrl(effectiveHandle) : null;
  const handleDisplay = atTikTokHandle(effectiveHandle);
  const verified = Boolean(status === "connected" && effectiveHandle);
  const manualBusy = savingHandle || updateProfile.isPending;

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

  const onSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (manualBusy) return;
    const nextHandle = normalizeManualHandle(draftHandle);
    if (nextHandle === normalizeManualHandle(effectiveHandle)) {
      setEditing(false);
      setActionError(null);
      return;
    }
    setActionError(null);
    setSavingHandle(true);
    try {
      if (onSaveManualHandle) {
        await onSaveManualHandle(nextHandle);
      } else {
        await updateProfile.mutateAsync({ tiktokHandle: nextHandle });
      }
      setEditing(false);
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not save TikTok handle. Please try again.",
      );
    } finally {
      setSavingHandle(false);
    }
  };

  return (
    <Card
      kind="panel"
      pad="card"
      className="flex flex-col gap-4"
      data-testid="org-tiktok-section"
    >
      <h2 className={TEXT.h3}>TikTok identity</h2>

      {!featureEnabled ? (
        // Flag off: the card keeps its column but promises nothing, so nobody
        // sees a handle or an action that cannot work.
        <div data-testid="org-tiktok-unavailable">
          <p className="text-sm text-quiet">
            TikTok isn&apos;t available yet. BUZZ will turn this on for your
            organization when it&apos;s ready.
          </p>
        </div>
      ) : linked ? (
        <div>
          <p className="text-xs text-quiet">Handle</p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-primary">
            <HandleValue
              profileUrl={profileUrl}
              handleDisplay={handleDisplay}
              testId="org-tiktok-linked-handle"
            />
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
      ) : manualOnly ? (
        editing && !viewingAs ? (
          <form
            onSubmit={(e) => void onSaveManual(e)}
            className="space-y-3"
            data-testid="org-tiktok-manual-form"
          >
            <TextField
              id="org-tiktok-manual-handle-input"
              label="Handle"
              placeholder="@yourorg"
              value={draftHandle}
              onChange={(e) => setDraftHandle(e.target.value)}
              autoComplete="off"
              data-testid="org-tiktok-manual-handle-input"
            />
            <div className="flex gap-2">
              <Button
                type="submit"
                size="compact"
                disabled={manualBusy}
                data-testid="org-tiktok-save-handle"
              >
                {manualBusy ? "Saving…" : "Save"}
              </Button>
              <Button
                type="button"
                size="compact"
                variant="ghost"
                disabled={manualBusy}
                onClick={() => {
                  setEditing(false);
                  setActionError(null);
                  setDraftHandle(effectiveHandle ?? "");
                }}
                data-testid="org-tiktok-cancel-handle"
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div>
            <p className="text-xs text-quiet">Handle</p>
            {effectiveHandle || disabled ? (
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-primary">
                <HandleValue
                  profileUrl={profileUrl}
                  handleDisplay={handleDisplay}
                  testId="org-tiktok-manual-handle"
                />
              </p>
            ) : (
              <p
                className="mt-1 text-sm text-primary"
                data-testid="org-tiktok-none"
              >
                Not connected
              </p>
            )}
          </div>
        )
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

      {featureEnabled && (showConnect || showReconnect || showDisconnect || showManualEdit) ? (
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
          {showManualEdit ? (
            <button
              type="button"
              onClick={() => {
                setDraftHandle(effectiveHandle ?? "");
                setActionError(null);
                setEditing(true);
              }}
              className={cn(quietLinkClass, "self-start")}
              data-testid="org-tiktok-edit-handle"
            >
              <Pencil size={14} aria-hidden />
              {effectiveHandle ? "Edit handle" : "Add handle"}
            </button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
