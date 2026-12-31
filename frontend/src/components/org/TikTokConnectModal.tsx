import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BadgeCheck, Check, Link2 } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import {
  useTikTokBindStart,
  useTikTokDiscardUnconfirmed,
} from "../../api/hooks/useTikTokHooks";
import { ApiError } from "../../api/errors";
import type { components } from "../../api/generated/schema";
import { Button, ErrorBanner } from "../forms/controls";
import { Chip } from "../ui/Chip";
import { Modal, ModalActions } from "../ui/Modal";
import { RemoteImage } from "../ui/RemoteImage";
import { entityLinkClass } from "../ui/navItem";
import { safeHttpUrl } from "../../utils/safeHttpUrl";
import { tiktokProfileUrl } from "../../utils/tiktokProfileUrl";
import { formatCompactCount } from "../admin/labels";
import { atTikTokHandle } from "../../types/orgTikTok";
import { cn } from "../../theme/cn";
import { SURFACE, TEXT } from "../../theme/tokens";

type TiktokProfile = components["schemas"]["OrgTiktokProfileResponse"];

const PROFILE_PATH = "/org/profile";

/** Query value the OAuth callback returns for a failed or cancelled connect. */
const FAILED_PARAM = "tiktokError";

/**
 * Where the OAuth round trip resumes. The profile page only opens this modal
 * from one of these values, so a stray URL cannot pop it open.
 */
export type TikTokModalStage = "handle" | "success";

export function tiktokStageFromStatus(
  stageParam: string | null,
  cancelled: boolean,
): TikTokModalStage | null {
  if (cancelled) return "handle";
  if (stageParam === "connected") return "success";
  return null;
}

/**
 * Connect TikTok in one place: continue to TikTok, then land back here on the
 * result card.
 *
 * There is no handle prompt. The account that gets linked is whichever one the
 * org approves at TikTok, so for a brand-new connection the result card asks
 * the org to confirm that account and offers to undo the link otherwise.
 * Reconnects skip the question; they already enforce the same `open_id`.
 */
export default function TikTokConnectModal({
  initialStage,
  hasConnection,
  tiktokProfile,
  effectiveHandle,
  initialError,
  connectMode,
  confirmOpenId,
  onClose,
}: {
  initialStage: TikTokModalStage;
  hasConnection: boolean;
  tiktokProfile: TiktokProfile | null | undefined;
  effectiveHandle: string | null;
  initialError: string | null;
  /** `new` only for the link this navigation just created, else null. */
  connectMode: "new" | "reconnect" | null;
  /** The `open_id` the callback stored; the discard is bound to it. */
  confirmOpenId: string | null;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const bindStart = useTikTokBindStart();
  const discard = useTikTokDiscardUnconfirmed();

  // The stage is fixed for the life of the modal: after the OAuth redirect the
  // page remounts it on the result stage, so it never needs to change in place.
  const stage: TikTokModalStage = initialStage;
  const [error, setError] = useState<string | null>(initialError);
  const [discardError, setDiscardError] = useState<string | null>(null);
  // Set when TikTok accepted the link but the local undo could not revoke it.
  const [finishInTikTok, setFinishInTikTok] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Block queued submits before React renders the pending state.
  const submittingRef = useRef(false);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    return () => { cancelledRef.current = true; };
  }, []);

  // Clear the resume marker so a refresh or Back does not reopen the modal.
  useEffect(() => {
    if (searchParams.has("tiktok") || searchParams.has(FAILED_PARAM)) {
      const next = new URLSearchParams(searchParams);
      next.delete("tiktok");
      next.delete(FAILED_PARAM);
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const viewingAs = Boolean(user?.impersonatedBy);
  const linkedHandle = atTikTokHandle(effectiveHandle);
  const profileUrl = tiktokProfileUrl(effectiveHandle);

  const onContinue = async () => {
    if (submittingRef.current || cancelledRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const { authorizeUrl } = await bindStart.mutateAsync();
      if (cancelledRef.current) return;
      // Full-page redirect to TikTok; the app returns to /org/profile.
      window.location.href = authorizeUrl;
    } catch (err) {
      if (cancelledRef.current) return;
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not start TikTok connect. Please try again.",
      );
    } finally {
      submittingRef.current = false;
      if (!cancelledRef.current) setSubmitting(false);
    }
  };

  const close = () => {
    cancelledRef.current = true;
    onClose();
    if (searchParams.toString() === "") {
      navigate(PROFILE_PATH, { replace: true });
    }
  };

  // Only a brand-new link with a matching receipt earns the destructive
  // question. Without both, the card is informational and Done is the only exit.
  const askToConfirm = stage === "success" && connectMode === "new" && !!confirmOpenId;

  const onDiscard = async () => {
    if (!confirmOpenId || discard.isPending) return;
    setDiscardError(null);
    setFinishInTikTok(false);
    try {
      const { revoked } = await discard.mutateAsync(confirmOpenId);
      if (revoked) {
        close();
        return;
      }
      // The local link is gone. Keep the card up so the org sees the one step
      // only they can finish; Done then closes it.
      setFinishInTikTok(true);
    } catch (err) {
      setDiscardError(
        err instanceof ApiError
          ? err.message
          : "Could not disconnect TikTok. Please try again.",
      );
    }
  };

  if (stage === "success") {
    const hasStats =
      tiktokProfile?.followerCount != null ||
      tiktokProfile?.likesCount != null ||
      tiktokProfile?.videoCount != null;

    const handleNode = profileUrl ? (
      <a
        href={profileUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cn("text-sm leading-tight hover:underline", entityLinkClass)}
        data-testid="tiktok-success-handle"
      >
        {linkedHandle}
      </a>
    ) : (
      <span className="text-sm leading-tight text-quiet" data-testid="tiktok-success-handle">
        {linkedHandle}
      </span>
    );

    const verifiedBadge = tiktokProfile?.isVerified ? (
      <BadgeCheck
        size={16}
        className="shrink-0 text-accent"
        aria-label="Verified on TikTok"
      />
    ) : null;

    return (
      <Modal
        onClose={close}
        initialFocus="container"
        title={finishInTikTok ? "TikTok disconnected" : "TikTok connected"}
        description={
          finishInTikTok ? (
            "This account was unlinked from BUZZ."
          ) : askToConfirm ? (
            <span data-testid="tiktok-confirm-question">
              Is this your organization&apos;s TikTok account?
            </span>
          ) : (
            "This account is now linked to your organization."
          )
        }
      >
        {viewingAs ? (
          <ErrorBanner>
            TikTok connect is unavailable while viewing as this organization.
          </ErrorBanner>
        ) : null}

        {discardError ? (
          <div data-testid="tiktok-discard-error">
            <ErrorBanner>{discardError}</ErrorBanner>
          </div>
        ) : null}

        {finishInTikTok ? (
          <div data-testid="tiktok-discard-finish-notice">
            <ErrorBanner>
              TikTok still lists BUZZ in this account&apos;s authorized apps. Open TikTok,
              go to Settings and privacy → Security and permissions → Apps and
              services permissions, find BUZZ, and remove access.
            </ErrorBanner>
          </div>
        ) : null}

        <div
          className={cn(SURFACE.inset, "flex flex-col gap-4 p-4 sm:p-5")}
          data-testid="tiktok-connect-success"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
              <div className="shrink-0" data-testid="tiktok-success-avatar">
                <RemoteImage
                  src={safeHttpUrl(tiktokProfile?.avatarUrl)}
                  label={tiktokProfile?.displayName || linkedHandle}
                  alt=""
                  className="h-12 w-12 rounded-full object-cover min-[360px]:h-14 min-[360px]:w-14"
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
                {tiktokProfile?.displayName ? (
                  <>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-base font-medium leading-tight text-primary">
                        {tiktokProfile.displayName}
                      </span>
                      {verifiedBadge}
                    </div>
                    <div className="truncate">{handleNode}</div>
                  </>
                ) : (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 truncate">{handleNode}</span>
                    {verifiedBadge}
                  </div>
                )}
              </div>
            </div>
            {!finishInTikTok ? (
              <Chip tone="pending" dot className="hidden shrink-0 sm:inline-flex">
                Connected
              </Chip>
            ) : null}
          </div>

          {tiktokProfile?.bioDescription ? (
            <>
              <div className="border-t border-line" />
              <div>
                <p className="text-xs text-quiet">Bio</p>
                <p className="mt-1 text-sm leading-relaxed text-primary">
                  {tiktokProfile.bioDescription}
                </p>
              </div>
            </>
          ) : null}

          {hasStats ? (
            <>
              <div className="border-t border-line" />
              <div
                className="grid grid-cols-3 gap-4"
                data-testid="tiktok-success-stats"
              >
                <div>
                  <div className={cn(TEXT.metric, "text-primary")}>
                    {formatCompactCount(tiktokProfile?.followerCount)}
                  </div>
                  <div className="mt-0.5 text-xs text-quiet">Followers</div>
                </div>
                <div>
                  <div className={cn(TEXT.metric, "text-primary")}>
                    {formatCompactCount(tiktokProfile?.likesCount)}
                  </div>
                  <div className="mt-0.5 text-xs text-quiet">Likes</div>
                </div>
                <div>
                  <div className={cn(TEXT.metric, "text-primary")}>
                    {formatCompactCount(tiktokProfile?.videoCount)}
                  </div>
                  <div className="mt-0.5 text-xs text-quiet">Videos</div>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {askToConfirm && !finishInTikTok ? (
          <ModalActions stackOnMobile>
            <Button
              type="button"
              variant="danger"
              className="w-full sm:w-auto"
              onClick={() => void onDiscard()}
              loading={discard.isPending}
              loadingLabel="Disconnecting…"
              data-testid="tiktok-confirm-no"
            >
              No, disconnect
            </Button>
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={close}
              data-testid="tiktok-confirm-yes"
            >
              Yes, that&apos;s us
            </Button>
          </ModalActions>
        ) : (
          <div className="flex items-center justify-end gap-3 sm:justify-between">
            {!finishInTikTok ? (
              <span className="hidden items-center gap-2 text-xs text-quiet sm:flex">
                <Check size={15} className="shrink-0 text-accent" aria-hidden />
                Account linked successfully
              </span>
            ) : (
              <span className="hidden sm:block" />
            )}
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={close}
              data-testid="tiktok-success-done"
            >
              Done
            </Button>
          </div>
        )}
      </Modal>
    );
  }

  const canContinue = !viewingAs && !submitting && !bindStart.isPending;

  return (
    <Modal
      onClose={close}
      onCloseStart={() => { cancelledRef.current = true; }}
      title="Connect TikTok"
      description={
        hasConnection
          ? "Reconnect your TikTok account to resume syncing videos."
          : "You'll choose your TikTok account next. We'll ask you to confirm it afterwards."
      }
    >
      {viewingAs ? (
        <ErrorBanner>
          Exit View as to connect TikTok for this organization.
        </ErrorBanner>
      ) : null}

      {error ? (
        <div data-testid="tiktok-connect-error">
          <ErrorBanner>{error}</ErrorBanner>
        </div>
      ) : null}

      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canContinue) return;
          void onContinue();
        }}
      >
        <p className={cn(TEXT.body, "text-quiet")}>
          You will be sent to TikTok to approve access, then returned here.
        </p>

        <ModalActions
          onCancel={close}
          cancelTestId="tiktok-connect-cancel"
        >
          <Button
            type="submit"
            disabled={!canContinue}
            loading={bindStart.isPending}
            loadingLabel="Opening TikTok…"
            data-testid="tiktok-connect-continue"
          >
            <Link2 size={16} aria-hidden />
            Continue to TikTok
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
