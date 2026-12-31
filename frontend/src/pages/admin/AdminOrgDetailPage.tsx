/**
 * /admin/orgs/:userId — one student-org account.
 *
 * Beyond the profile fields, this surfaces the two things that explain a stuck
 * org: the email-verification token state, and the Instagram token expiry. An
 * expired Instagram token is worth calling out loudly because it rejects every
 * authenticated request, including the one that would let the user resend their
 * own verification email.
 *
 * Erase (PRODUCT §3.1.2) is confirm-by-IG-handle; confirmation email is
 * best-effort after wipe.
 *
 * Instagram-first applications activate on approval. Legacy unbound
 * applications still require tester confirmation and Connect.
 */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Mail, Trash2 } from "lucide-react";
import {
  useAdminOrg,
  useAckIgBindMismatch,
  useApproveOrg,
  useClearOrgInstagramToken,
  useDenyOrg,
  useEraseOrg,
  useResendOrgConnect,
  useSendOrgConnectLink,
  useSendOrgEmail,
  useUndenyOrg,
  useViewAs,
} from "../../api/hooks/useAdminHooks";
import { ApiError } from "../../api/client";
import { instagramProfileUrl } from "../../utils/instagramProfileUrl";
import {
  ActionButton,
  AdminBackLink,
  entityLinkClass,
  ErrorNote,
  Field,
  FieldGrid,
  HeadingIconButton,
  PageHeading,
  Panel,
  Pill,
  QueryState,
  StatusPill,
  UnconfirmedIgChip,
  IgBindMismatchChip,
} from "../../components/admin/AdminPrimitives";
import {
  formatDate,
  formatDateTime,
  formatElapsed,
} from "../../components/admin/labels";
import { Checkbox } from "../../components/forms/Checkbox";
import { SuccessBanner } from "../../components/forms/controls";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { cn } from "../../theme/cn";
import ComposeEmailModal from "../../components/admin/ComposeEmailModal";

function confirmHandleMatches(typed: string, stored: string): boolean {
  const normalize = (value: string) =>
    value.trim().replace(/^@+/, "").toLowerCase();
  const expected = normalize(stored);
  return expected !== "" && normalize(typed) === expected;
}

export default function AdminOrgDetailPage() {
  const { userId } = useParams<{ userId: string }>();
  const org = useAdminOrg(userId);
  const approve = useApproveOrg();
  const deny = useDenyOrg();
  const undeny = useUndenyOrg();
  const resendConnect = useResendOrgConnect();
  const sendConnectLink = useSendOrgConnectLink();
  const ackMismatch = useAckIgBindMismatch();
  const clearIg = useClearOrgInstagramToken();
  const erase = useEraseOrg();
  const sendEmail = useSendOrgEmail();
  const { viewAs, error: viewAsError, isPending: viewAsPending } = useViewAs();
  const [eraseNotice, setEraseNotice] = useState<string | null>(null);
  const [eraseConfirmOpen, setEraseConfirmOpen] = useState(false);
  const [testerInviteConfirmed, setTesterInviteConfirmed] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);

  const data = org.data;
  const erased = data?.status === "erased";
  const busy =
    approve.isPending ||
    deny.isPending ||
    undeny.isPending ||
    clearIg.isPending ||
    erase.isPending ||
    resendConnect.isPending ||
    sendConnectLink.isPending ||
    ackMismatch.isPending;
  const canWriteEmail = Boolean(data?.eduEmail) && !erased;
  const tokenExpired =
    data?.instagramTokenExpiresAt !== null &&
    data?.instagramTokenExpiresAt !== undefined &&
    data.instagramTokenExpiresAt <= Date.now();
  const hasIgToken =
    data?.instagramTokenExpiresAt !== null &&
    data?.instagramTokenExpiresAt !== undefined;
  const alreadyConnected = Boolean(data?.instagramHandleConfirmed && hasIgToken);
  const canErase = Boolean(data?.instagramHandle) && !erased;
  const liveHandle =
    data?.instagramUsername?.replace(/^@/, "") ||
    data?.instagramHandle?.replace(/^@/, "") ||
    null;
  const claimedBare = data?.claimedInstagramUsername?.replace(/^@/, "") || null;
  const graphAtMismatch = data?.igBindGraphUsername?.replace(/^@/, "") || null;
  const claimedHandle = claimedBare
    ? `@${claimedBare}`
    : liveHandle
      ? `@${liveHandle}`
      : null;
  const connectedHandle = liveHandle ? `@${liveHandle}` : null;
  const mismatchConnected = graphAtMismatch
    ? `@${graphAtMismatch}`
    : connectedHandle;
  const igProfileUrl = instagramProfileUrl(liveHandle);
  const tiktokLinkedHandle = data?.tiktokProfile?.handle
    ? `@${data.tiktokProfile.handle.replace(/^@/, "")}`
    : null;
  const claimedProfileUrl = instagramProfileUrl(claimedBare);
  const mismatchOpen = Boolean(
    data?.igBindMismatchedAt && !data.igBindMismatchAckedAt,
  );
  const reconnectMismatch = Boolean(mismatchOpen && data?.instagramReconnectRequired);
  const liveRenamedSinceMismatch = Boolean(
    mismatchOpen &&
      graphAtMismatch &&
      liveHandle &&
      graphAtMismatch.toLowerCase() !== liveHandle.toLowerCase(),
  );

  async function onApprove() {
    if (!data?.orgId) return;
    setActionError(null);
    setActionNotice(null);
    try {
      await approve.mutateAsync({
        orgId: data.orgId,
        testerInviteConfirmed,
      });
      setTesterInviteConfirmed(false);
      setActionNotice(
        alreadyConnected
          ? "Approved — organization is active."
          : "Approved — organization moved to awaiting Instagram connect.",
      );
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Approve failed. Please try again.",
      );
    }
  }

  async function onResendConnect() {
    if (!data?.orgId) return;
    setActionError(null);
    setActionNotice(null);
    try {
      await resendConnect.mutateAsync(data.orgId);
      setActionNotice("Connect Instagram email queued.");
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not resend the connect email.",
      );
    }
  }

  async function onSendConnectLink() {
    if (!data?.orgId) return;
    setActionError(null);
    setActionNotice(null);
    try {
      await sendConnectLink.mutateAsync(data.orgId);
      setActionNotice(
        "Connect Instagram email queued. They stay awaiting approval until they connect and you approve.",
      );
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not send the Connect Instagram email.",
      );
    }
  }

  async function onAckMismatch() {
    if (!data?.orgId) return;
    setActionError(null);
    setActionNotice(null);
    try {
      await ackMismatch.mutateAsync(data.orgId);
      setActionNotice("Instagram bind mismatch acknowledged.");
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Could not acknowledge the Instagram bind mismatch.",
      );
    }
  }

  function openEraseConfirm() {
    setEraseNotice(null);
    setEraseConfirmOpen(true);
  }

  async function onErase(typed: string) {
    if (!data?.instagramHandle) return;
    setEraseNotice(null);
    const result = await erase.mutateAsync({
      userId: data.userId,
      confirm: typed,
    });
    if (result.emailQueued) {
      setEraseNotice(
        result.emailToDomain
          ? `Account erased. Confirmation email queued (…@${result.emailToDomain}).`
          : "Account erased. Confirmation email queued.",
      );
    } else {
      setEraseNotice(
        "Account erased. No confirmation email was queued — notify the requester manually if needed.",
      );
    }
  }

  return (
    <div>
      <AdminBackLink to="/admin/orgs">All organizations</AdminBackLink>

      <QueryState
        isPending={org.isPending}
        isError={org.isError}
        label="this organization"
      />
      {viewAsError && <ErrorNote>{viewAsError}</ErrorNote>}
      {(undeny.isError || clearIg.isError) && (
        <ErrorNote>
          That recovery action did not go through. Reload and try again.
        </ErrorNote>
      )}
      {eraseNotice && (
        <div className="mb-4">
          <SuccessBanner>{eraseNotice}</SuccessBanner>
        </div>
      )}
      {actionError && <ErrorNote>{actionError}</ErrorNote>}
      {actionNotice && (
        <div className="mb-4">
          <SuccessBanner>{actionNotice}</SuccessBanner>
        </div>
      )}

      {data && (
        <>
          <PageHeading
            title={data.orgName ?? "Profile not submitted"}
            subtitle={data.university ?? undefined}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill
                  status={data.instagramReconnectRequired ? "awaiting_connect" : data.status}
                />
                {!erased && data.status === "pending_approval" && data.orgId && (
                  <>
                    <ActionButton
                      variant="primary"
                      testId="approve-org"
                      disabled={busy || (!alreadyConnected && !testerInviteConfirmed)}
                      onClick={() => void onApprove()}
                    >
                      Approve
                    </ActionButton>
                    <ActionButton
                      variant="danger"
                      testId="deny-org"
                      disabled={busy}
                      onClick={() => deny.mutate(data.orgId as string)}
                    >
                      Deny
                    </ActionButton>
                  </>
                )}
                {!erased && data.instagramReconnectRequired && data.orgId && (
                  <ActionButton
                    testId="resend-connect"
                    disabled={busy}
                    onClick={() => void onResendConnect()}
                  >
                    Resend connect email
                  </ActionButton>
                )}
                {!erased && data.instagramConnectRequired && data.orgId && (
                  <ActionButton
                    testId="send-connect-link"
                    disabled={busy}
                    onClick={() => void onSendConnectLink()}
                  >
                    Send Connect link
                  </ActionButton>
                )}
                {!erased && data.status === "denied" && data.orgId && (
                  <ActionButton
                    variant="primary"
                    testId="undeny-org"
                    disabled={busy}
                    onClick={() => undeny.mutate(data.orgId as string)}
                  >
                    Un-deny
                  </ActionButton>
                )}
                {!erased && (tokenExpired || hasIgToken) && (
                  <ActionButton
                    testId="clear-ig-token"
                    disabled={busy}
                    onClick={() => clearIg.mutate(data.userId)}
                  >
                    Clear IG token
                  </ActionButton>
                )}
                {!erased && (
                  <ActionButton
                    testId="view-as"
                    disabled={!data.impersonatable || viewAsPending}
                    onClick={() => void viewAs(data.userId)}
                  >
                    View as
                  </ActionButton>
                )}
                {canWriteEmail && (
                  <ActionButton
                    testId="write-email"
                    disabled={busy || sendEmail.isPending}
                    onClick={() => setComposeOpen(true)}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Mail size={14} aria-hidden />
                      Write email
                    </span>
                  </ActionButton>
                )}
                {canErase && (
                  <HeadingIconButton
                    testId="erase-org"
                    aria-label="Erase organization"
                    disabled={busy}
                    onClick={openEraseConfirm}
                  >
                    <Trash2 size={16} aria-hidden />
                  </HeadingIconButton>
                )}
              </div>
            }
          />

          {eraseConfirmOpen && canErase && connectedHandle && (
            <ConfirmDialog
              title="Erase this organization"
              description="Removes login, contact details, and Instagram post content. Campaign metrics stay frozen for the brand. Type the Instagram handle to confirm."
              expected={connectedHandle}
              inputLabel={`Type ${connectedHandle} exactly`}
              matches={(typed) =>
                confirmHandleMatches(typed, data.instagramHandle ?? "")
              }
              fallbackError="Erase failed. Reload and try again."
              destructive
              confirmLabel="Erase account"
              pendingLabel="Erasing…"
              pending={erase.isPending}
              inputTestId="erase-org-confirm"
              cancelTestId="erase-org-cancel"
              submitTestId="erase-org-submit"
              onConfirm={onErase}
              onClose={() => setEraseConfirmOpen(false)}
            />
          )}

          {composeOpen && canWriteEmail && data.eduEmail && (
            <ComposeEmailModal
              toEmail={data.eduEmail}
              recipientName={data.orgName ?? "there"}
              sending={sendEmail.isPending}
              onClose={() => setComposeOpen(false)}
              onSend={async ({ subject, body }) => {
                await sendEmail.mutateAsync({
                  userId: data.userId,
                  subject,
                  body,
                });
                setActionNotice("Email queued.");
              }}
            />
          )}

          {data.pendingIgChangeRequestId && !erased && (
            <ErrorNote>
              Pending Instagram identity request.{" "}
              <Link
                to={`/admin/changes/ig/${data.pendingIgChangeRequestId}`}
                className="text-accent hover:underline"
              >
                Review
              </Link>
            </ErrorNote>
          )}

          {erased && (
            <ErrorNote>
              This account has been erased. Identity and Instagram post content
              were removed. Accepted campaign metrics stay frozen in brand and
              admin totals.
            </ErrorNote>
          )}

          {tokenExpired && !erased && (
            <ErrorNote>
              This organization&apos;s Instagram token expired{" "}
              {formatElapsed(data.instagramTokenExpiresAt)} ago. Portal API
              requests return <code>INSTAGRAM_TOKEN_EXPIRED</code>; nightly
              refresh will not retry an already-expired token. The organization
              reconnects via Instagram OAuth (
              <code>/reconnect-instagram</code>). Clear IG token is optional ops
              assist (null ciphertext + revoke sessions).
            </ErrorNote>
          )}

          {!erased &&
            data.status === "pending_approval" &&
            !alreadyConnected &&
            (data.instagramConnectRequired || claimedHandle) && (
              <Panel title="Before you approve">
                <div className="space-y-3 px-4 py-4">
                  {data.instagramConnectRequired ? (
                    <>
                      <p className="text-sm font-medium text-muted">
                        This organization has never connected Instagram, so
                        approval is blocked — it has to connect first. Send it a
                        Connect link; once it connects it stays awaiting approval
                        until you approve it here.
                      </p>
                      <ActionButton
                        testId="send-connect-link-panel"
                        disabled={busy}
                        onClick={() => void onSendConnectLink()}
                      >
                        Send Connect link
                      </ActionButton>
                    </>
                  ) : (
                    <Checkbox
                      checked={testerInviteConfirmed}
                      onChange={(e) => setTesterInviteConfirmed(e.target.checked)}
                      data-testid="tester-invite-confirmed"
                      label={
                        <>
                          I added {claimedHandle} as an Instagram Tester in Meta
                          App roles.
                        </>
                      }
                    />
                  )}
                </div>
              </Panel>
            )}

          {!erased && mismatchOpen && (
            <Panel title="Instagram bind mismatch">
              <div className="space-y-3 px-4 py-4">
                <p className="text-sm font-medium text-muted">
                  {reconnectMismatch ? (
                    <>
                      While finishing an approved account switch, this
                      organization tried to connect{" "}
                      {mismatchConnected ?? "a different @"} instead of{" "}
                      {claimedHandle ?? "the approved handle"}
                      {liveRenamedSinceMismatch
                        ? `. Live handle is now ${connectedHandle}.`
                        : "."}{" "}
                      The bind was refused — no credentials were saved and
                      portal access stays closed until they connect the approved
                      handle. Resend the connect email if they need another
                      link. Ack once you have looked.
                    </>
                  ) : (
                    <>
                      This organization connected{" "}
                      {mismatchConnected ?? "a different @"} after applying as{" "}
                      {claimedHandle ?? "another handle"}
                      {liveRenamedSinceMismatch
                        ? `. Live handle is now ${connectedHandle}.`
                        : "."}{" "}
                      Portal access is already open. Ack once you have looked.
                    </>
                  )}
                </p>
                <ActionButton
                  testId="ack-ig-bind-mismatch"
                  disabled={busy}
                  onClick={() => void onAckMismatch()}
                >
                  Ack mismatch
                </ActionButton>
              </div>
            </Panel>
          )}

          <Panel title="Profile">
            <FieldGrid>
              <Field label="Claimed handle">
                {claimedBare && claimedProfileUrl ? (
                  <span className="inline-flex flex-wrap items-center gap-2 font-semibold text-primary">
                    <a
                      href={claimedProfileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn("hover:underline", entityLinkClass)}
                    >
                      @{claimedBare}
                    </a>
                    {mismatchOpen && <IgBindMismatchChip />}
                    {!data.instagramHandleConfirmed &&
                      data.status !== "active" && <UnconfirmedIgChip />}
                  </span>
                ) : (
                  "—"
                )}
              </Field>
              <Field label="Connected Instagram">
                {connectedHandle && igProfileUrl ? (
                  <a
                    href={igProfileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={entityLinkClass}
                  >
                    {connectedHandle}
                  </a>
                ) : (
                  "—"
                )}
              </Field>
              <Field label="TikTok (linked account)">
                {tiktokLinkedHandle ? (
                  <span>
                    {tiktokLinkedHandle}
                    {data.tiktokProfile?.displayName
                      ? ` · ${data.tiktokProfile.displayName}`
                      : ""}
                  </span>
                ) : (
                  "—"
                )}
              </Field>
              <Field label="TikTok (typed handle)">{data.tiktokHandle ?? "—"}</Field>
              {data.tiktokProfile ? (
                <>
                  <Field label="TikTok followers">
                    {data.tiktokProfile.followerCount?.toLocaleString() ?? "—"}
                  </Field>
                  <Field label="TikTok likes">
                    {data.tiktokProfile.likesCount?.toLocaleString() ?? "—"}
                  </Field>
                  <Field label="TikTok videos">
                    {data.tiktokProfile.videoCount?.toLocaleString() ?? "—"}
                  </Field>
                </>
              ) : null}
              <Field label="Category">{data.category ?? "—"}</Field>
              <Field label="Followers">
                {data.followerCount?.toLocaleString() ?? "—"}
              </Field>
              <Field label="Members">
                {data.memberCount?.toLocaleString() ?? "—"}
              </Field>
              <Field label="Location">
                {[data.city, data.state].filter(Boolean).join(", ") || "—"}
              </Field>
              <Field label="Contact">{data.contactName ?? "—"}</Field>
              <Field label="Delivery address">
                {erased ? (
                  <span className="text-muted">
                    Shipping details removed
                  </span>
                ) : (
                  data.deliveryAddress ?? (
                    <span className="text-buzz-warn">
                      Address pending
                    </span>
                  )
                )}
              </Field>
            </FieldGrid>
          </Panel>

          <Panel
            title="Account"
            description="Login identity (.edu email and Instagram) lives on the user row."
          >
            <FieldGrid>
              <Field label="Email">{data.eduEmail ?? "—"}</Field>
              <Field label="Email verified">
                {data.emailVerifiedAt ? (
                  formatDate(data.emailVerifiedAt)
                ) : (
                  <Pill tone="warn">Not verified</Pill>
                )}
              </Field>
              <Field label="Approved">{formatDate(data.approvedAt)}</Field>
              <Field label="Signed up">{formatDate(data.createdAt)}</Field>
              <Field label="Last login">
                {formatDateTime(data.lastLoginAt)}
              </Field>
              <Field label="Live verification links">
                {data.verification.liveTokenCount}
                {data.verification.liveTokenCount === 0 &&
                  data.status === "pending_email_verification" && (
                    <span className="ml-2 text-xs font-medium text-buzz-warn">
                      none valid — they must request a new one
                    </span>
                  )}
              </Field>
              <Field label="Instagram token expires">
                {data.instagramTokenExpiresAt ? (
                  <span className={tokenExpired ? "text-buzz-danger" : undefined}>
                    {formatDate(data.instagramTokenExpiresAt)}
                  </span>
                ) : (
                  <Pill tone="warn">No token</Pill>
                )}
              </Field>
              <Field label="Token last refreshed">
                {formatDateTime(data.instagramTokenRefreshedAt)}
              </Field>
            </FieldGrid>
          </Panel>

          <Panel title="Activity">
            <FieldGrid columns={5}>
              <Field label="Applied">{data.applications.applied}</Field>
              <Field label="Accepted">{data.applications.accepted}</Field>
              <Field label="Denied">{data.applications.denied}</Field>
              <Field label="Posts synced">{data.postCount}</Field>
              <Field label="Posts attributed">{data.linkedPostCount}</Field>
            </FieldGrid>
          </Panel>
        </>
      )}
    </div>
  );
}
