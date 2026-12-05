import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, BadgeCheck, Check, CircleX, ExternalLink, Info } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useTikTokBindStart } from "../../api/hooks/useTikTokHooks";
import { ApiError } from "../../api/errors";
import type { components } from "../../api/generated/schema";
import { Button, ErrorBanner, Notice, TextField } from "../forms/controls";
import { Chip } from "../ui/Chip";
import { Modal, ModalActions } from "../ui/Modal";
import { RemoteImage } from "../ui/RemoteImage";
import { entityLinkClass } from "../ui/navItem";
import { safeHttpUrl } from "../../utils/safeHttpUrl";
import { tiktokProfileUrl } from "../../utils/tiktokProfileUrl";
import { formatCompactCount } from "../admin/labels";
import { atTikTokHandle, tiktokErrorCopy } from "../../types/orgTikTok";
import { cn } from "../../theme/cn";
import { SURFACE, TEXT } from "../../theme/tokens";

type TiktokProfile = components["schemas"]["OrgTiktokProfileResponse"];

/** One count under the handle: number first, quiet label under it. */
function Stat({ label, value }: { label: string; value: string }) {
  // `flex-col-reverse` keeps the definition list's dt-before-dd order while the
  // number renders on top, as it reads in the design.
  return (
    <div className="flex flex-col-reverse">
      <dt className="mt-0.5 text-xs text-quiet">{label}</dt>
      <dd className={cn(TEXT.metric, "text-primary")}>{value}</dd>
    </div>
  );
}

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
 * Connect TikTok in one place: type the handle you want on file, continue to
 * TikTok, then land back here on the success card (or a failure message).
 *
 * For a new connection, BUZZ keeps the typed handle as the manual fallback
 * that comes back after a disconnect, so it must be captured before the
 * redirect. Reconnects skip this field. The linked handle always comes
 * from TikTok, never from this field.
 */
export default function TikTokConnectModal({
  initialStage,
  hasConnection,
  tiktokProfile,
  effectiveHandle,
  initialDraftHandle,
  onSaveDraftHandle,
  initialError,
  onClose,
}: {
  initialStage: TikTokModalStage;
  hasConnection: boolean;
  tiktokProfile: TiktokProfile | null | undefined;
  effectiveHandle: string | null;
  initialDraftHandle: string;
  /** Persists the typed handle before leaving for TikTok. */
  onSaveDraftHandle: (value: string) => Promise<void>;
  initialError: string | null;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const bindStart = useTikTokBindStart();

  // The stage is fixed for the life of the modal: after the OAuth redirect the
  // page remounts it on the result stage, so it never needs to change in place.
  const stage: TikTokModalStage = initialStage;
  // The field draws its own `@` prefix, so the stored handle is shown bare.
  // Handles saved before the prefix existed may still carry one, which would
  // otherwise render as `@@club` and be saved that way on the next connect.
  const [handle, setHandle] = useState(() =>
    initialDraftHandle.trim().replace(/^@/, ""),
  );
  const [error, setError] = useState<string | null>(initialError);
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

  // TikTok's profile payload fills these lazily: a freshly connected or seeded
  // org comes back with all three null, and three em dashes read as broken data
  // rather than as "not synced yet". One known count is enough to show the row.
  const followerCount = tiktokProfile?.followerCount;
  const likesCount = tiktokProfile?.likesCount;
  const videoCount = tiktokProfile?.videoCount;
  const hasCounts =
    followerCount != null || likesCount != null || videoCount != null;

  const onContinue = async () => {
    if (submittingRef.current || cancelledRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      if (!hasConnection) await onSaveDraftHandle(handle.trim());
      if (cancelledRef.current) return;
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

  if (stage === "success") {
    return (
      <Modal
        onClose={close}
        title="TikTok connected."
        description="This account is now linked to your organization."
      >
        {viewingAs ? (
          <ErrorBanner>
            TikTok connect is unavailable while viewing as this organization.
          </ErrorBanner>
        ) : null}

        {/* The account card: identity row, bio, then the three counts. One inset
            glass surface so the snapshot reads as a linked account, not as a
            second dialog. */}
        <div
          className={cn(SURFACE.inset, "flex flex-col")}
          data-testid="tiktok-connect-success"
        >
          <div className="flex items-center gap-4 p-4 max-[359px]:gap-3">
            <div className="shrink-0" data-testid="tiktok-success-avatar">
              <RemoteImage
                src={safeHttpUrl(tiktokProfile?.avatarUrl)}
                label={tiktokProfile?.displayName || linkedHandle}
                alt=""
                className="h-14 w-14 rounded-full border border-line object-cover max-[359px]:h-12 max-[359px]:w-12"
              />
            </div>
            {/* Centred against the avatar, with the two lines opened up so the
                pair fills its height instead of sitting as a tight block at
                the top. */}
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
              <p className="flex flex-wrap items-center gap-1.5 text-base leading-tight text-primary max-[359px]:gap-1 max-[359px]:text-sm">
                {tiktokProfile?.displayName ? (
                  <span className="font-semibold">
                    {tiktokProfile.displayName}
                  </span>
                ) : null}
                {tiktokProfile?.isVerified ? (
                  <BadgeCheck
                    size={16}
                    className="shrink-0 text-accent"
                    aria-label="Verified on TikTok"
                  />
                ) : null}
              </p>
              <p className="flex flex-wrap items-center gap-1.5 text-sm leading-tight text-quiet">
                {profileUrl ? (
                  <a
                    href={profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn("hover:underline", entityLinkClass)}
                    data-testid="tiktok-success-handle"
                  >
                    {linkedHandle}
                  </a>
                ) : (
                  <span data-testid="tiktok-success-handle">{linkedHandle}</span>
                )}
              </p>
            </div>
            {/* Hidden on phones: at 390px it crowded the name and forced the
                handle to wrap. The row already reads as linked, and the footer
                states "Account linked successfully". */}
            <Chip tone="pending" dot className="hidden shrink-0 sm:inline-flex">
              Connected
            </Chip>
          </div>

          {tiktokProfile?.bioDescription ? (
            <>
              <div className="border-t border-line" />
              <div className="px-4 py-4">
                <p className="text-xs text-quiet">Bio</p>
                <p className="mt-1 text-sm leading-relaxed text-primary">
                  {tiktokProfile.bioDescription}
                </p>
              </div>
            </>
          ) : null}

          {hasCounts ? (
            <>
              <div className="border-t border-line" />
              <dl
                className="grid grid-cols-3 gap-4 px-4 py-4"
                data-testid="tiktok-success-stats"
              >
                <Stat label="Followers" value={formatCompactCount(followerCount)} />
                <Stat label="Likes" value={formatCompactCount(likesCount)} />
                <Stat label="Videos" value={formatCompactCount(videoCount)} />
              </dl>
            </>
          ) : null}
        </div>

        {/* Footer: the quiet confirmation on the left, the only action on the
            right, so Done never competes with a second pill. `ml-auto` keeps
            Done on the right edge after the row wraps at 320px. On phones the
            line is dropped: the title and the card already say the account is
            linked, and it left Done alone in a cramped row. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="hidden items-center gap-2 text-xs text-quiet sm:flex">
            <Check
              size={14}
              className="shrink-0 text-accent"
              aria-hidden
            />
            Account linked successfully
          </p>
          <Button
            type="button"
            onClick={close}
            className="ml-auto"
            data-testid="tiktok-success-done"
          >
            Done
            <ArrowRight size={16} aria-hidden />
          </Button>
        </div>
      </Modal>
    );
  }

  const canContinue = !viewingAs && !submitting && !bindStart.isPending;

  // A failed or cancelled round trip is recoverable: say what happened, keep
  // the handle on screen, and let the user clear the note without resubmitting.
  const errorCopy = error ? tiktokErrorCopy(error) : null;

  return (
    <Modal
      onClose={close}
      onCloseStart={() => { cancelledRef.current = true; }}
      title="Connect TikTok"
      description={
        hasConnection
          ? "Reconnect your TikTok account to resume syncing videos."
          : "Link your organization's TikTok account to BUZZ."
      }
    >
      {viewingAs ? (
        <ErrorBanner>
          Exit View as to connect TikTok for this organization.
        </ErrorBanner>
      ) : null}

      {error && errorCopy ? (
        <div data-testid="tiktok-connect-error">
          <Notice
            tone="danger"
            title={errorCopy.title}
            icon={<CircleX size={18} aria-hidden />}
            onDismiss={() => setError(null)}
            dismissLabel="Dismiss connection error"
          >
            {errorCopy.body}
          </Notice>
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
        {!hasConnection ? (
          <TextField
            id="tiktok-connect-handle"
            label="TikTok handle"
            prefix="@"
            placeholder="yourorg"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            data-testid="tiktok-connect-handle"
            hint="Your handle will remain on your profile if you disconnect later."
            autoComplete="off"
          />
        ) : null}

        <Notice icon={<Info size={16} aria-hidden />}>
          You&apos;ll be redirected to TikTok to authorize access, then returned
          to BUZZ.
        </Notice>

        <ModalActions
          onCancel={close}
          cancelTestId="tiktok-connect-cancel"
          stackOnMobile
        >
          <Button
            type="submit"
            disabled={!canContinue}
            loading={bindStart.isPending}
            loadingLabel="Opening TikTok…"
            data-testid="tiktok-connect-continue"
          >
            Continue to TikTok
            <ExternalLink size={16} aria-hidden />
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
