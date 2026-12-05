/**
 * `/org/profile` — view/edit org profile after onboarding (buzz-ops product/PRODUCT.md §3.1).
 *
 * Distinct from `/onboarding/profile`, which creates the org row. Instagram
 * handle is login identity (request-change modal, not PATCH). .edu rotates via
 * pending-swap APIs (not PATCH). Follower count is Graph-owned (read-only).
 * Other fields PATCH via `/api/orgs/me`.
 */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { userFacingApiError } from "../../api/userFacingError";
import {
  Button,
  ErrorBanner,
  Select,
  SuccessBanner,
  TextField,
} from "../../components/forms/controls";
import PageShell from "../../components/site/PageShell";
import { Card, CardHeader } from "../../components/ui/Card";
import { Loader } from "../../components/ui/EmptyState";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatePanel } from "../../components/ui/StatePanel";
import { fieldClass, fieldLabelClass } from "../../theme/controls";
import { cn } from "../../theme/cn";
import { useOrgProfile, useUpdateOrgProfile, type OrgProfileUpdate } from "../../api/hooks/useOrgHooks";
import { useFeatureFlag } from "../../api/hooks/useFeatureFlags";
import EduEmailRotatePanel from "../../components/org/EduEmailRotatePanel";
import IgChangeRequestPanel from "../../components/org/IgChangeRequestPanel";
import IgPreviousAccountBanner from "../../components/org/IgPreviousAccountBanner";
import OrgShippingAddressPanel from "../../components/org/OrgShippingAddressPanel";
import {
  EMPTY_SHIPPING,
  shippingToApi,
  type ShippingAddressValue,
} from "../../components/org/ShippingAddressFields";
import { ORG_CATEGORY_OPTIONS, type OrgCategory } from "../../types/orgCategory";
import {
  isFieldError,
  parseMemberCount,
  requireNonBlank,
  unwrapParsed,
} from "../../utils/formValidation";
import OrgTikTokConnectionSection from "../../components/org/OrgTikTokConnectionSection";
import TikTokConnectModal, {
  tiktokStageFromStatus,
  type TikTokModalStage,
} from "../../components/org/TikTokConnectModal";
import { isTikTokLinkedStatus } from "../../types/orgTikTok";

export default function OrgPortalProfilePage() {
  const { data, isLoading, error: loadError } = useOrgProfile();
  // Server is the authority: the card renders what /api/config reports, so a
  // half-finished deploy cannot show TikTok while the API refuses it.
  const { enabled: tiktokEnabled } = useFeatureFlag("tiktok_identity");
  const handleOnlyProfile = useRef<typeof data>();
  const update = useUpdateOrgProfile((profile, payload) => {
    if (Object.keys(payload).length === 1 && "tiktokHandle" in payload) {
      handleOnlyProfile.current = profile;
    }
  });
  const queryClient = useQueryClient();
  const hasExistingAddress = Boolean(
    data?.shippingLine1 || data?.deliveryAddress?.trim(),
  );

  const [orgName, setOrgName] = useState("");
  const [university, setUniversity] = useState("");
  const [tiktokHandle, setTiktokHandle] = useState("");
  const [memberCount, setMemberCount] = useState("");
  const [category, setCategory] = useState<OrgCategory | "">("");
  const [contactName, setContactName] = useState("");
  const [shipping, setShipping] = useState<ShippingAddressValue>(EMPTY_SHIPPING);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  // TikTok connect lives in a modal. It reopens after the OAuth redirect when
  // the callback sends us back with a result, so the user sees the outcome
  // where they started rather than a separate screen.
  const [tiktokModal, setTiktokModal] = useState<TikTokModalStage | null>(null);
  // The modal clears the marker itself; the page only reads it.
  const [searchParams] = useSearchParams();
  const tiktokError = searchParams.get("tiktokError");

  useEffect(() => {
    if (!data || data === handleOnlyProfile.current) return;
    setOrgName(data.orgName);
    setUniversity(data.university);
    if (!isTikTokLinkedStatus(data.tiktokConnectionStatus)) {
      setTiktokHandle(data.tiktokHandle ?? "");
    }
    setMemberCount(data.memberCount != null ? String(data.memberCount) : "");
    setCategory((data.category as OrgCategory | null) ?? "");
    setContactName(data.contactName ?? "");
    setShipping({
      line1: data.shippingLine1 ?? "",
      line2: data.shippingLine2 ?? "",
      city: data.shippingCity ?? "",
      state: data.shippingState ?? "",
      postalCode: data.shippingPostalCode ?? "",
      placeId: "",
    });
  }, [data]);

  useEffect(() => {
    if (!data || tiktokModal !== null) return;
    // With the flag off the feature does not exist, so a stale ?tiktok=…

    // URL must not open a modal that could only fail.
    if (!tiktokEnabled) return;
    // Resume the connect modal after the OAuth redirect: a success marker shows
    // the result card, an error marker shows the failure inside the same modal.
    const stage = tiktokStageFromStatus(searchParams.get("tiktok"), Boolean(tiktokError));
    if (stage) setTiktokModal(stage);
  }, [data, searchParams, tiktokError, tiktokModal, tiktokEnabled]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setError(null);
    setFieldErrors({});
    setSaved(false);

    if (!category) {
      setError("Select an organization type.");
      return;
    }
    const next: Record<string, string> = {};
    const name = requireNonBlank(orgName);
    if (isFieldError(name)) next.orgName = name.error;
    const uni = requireNonBlank(university);
    if (isFieldError(uni)) next.university = uni.error;
    const members = parseMemberCount(memberCount);
    if (isFieldError(members)) next.memberCount = members.error;
    const contact = requireNonBlank(contactName);
    if (isFieldError(contact)) next.contactName = contact.error;
    const ship = shippingToApi(shipping);
    const shippingMissing =
      !ship.shippingLine1 ||
      !ship.shippingCity ||
      !ship.shippingState ||
      !ship.shippingPostalCode;
    if (!hasExistingAddress && shippingMissing) {
      next.shipping = "Enter a US mailing address (street, city, state, and ZIP).";
    }
    if (Object.keys(next).length > 0) {
      setFieldErrors(next);
      return;
    }

    const parsedName = unwrapParsed(name);
    const parsedUni = unwrapParsed(uni);
    const parsedMembers = unwrapParsed(members);
    const parsedContact = unwrapParsed(contact);

    const payload: OrgProfileUpdate = {};
    if (parsedName !== data.orgName) payload.orgName = parsedName;
    if (parsedUni !== data.university) payload.university = parsedUni;

    if (!isTikTokLinkedStatus(data.tiktokConnectionStatus)) {
      const nextTiktok = tiktokHandle.trim() || null;
      if (nextTiktok !== (data.tiktokHandle ?? null)) {
        payload.tiktokHandle = nextTiktok;
      }
    }

    if (parsedMembers !== (data.memberCount ?? null)) {
      payload.memberCount = parsedMembers;
    }

    if (category !== (data.category ?? null)) {
      payload.category = category;
    }

    if (parsedContact !== (data.contactName ?? null)) {
      payload.contactName = parsedContact;
    }
    if (!hasExistingAddress) {
      payload.shippingLine1 = ship.shippingLine1;
      payload.shippingLine2 = ship.shippingLine2 ?? null;
      payload.shippingCity = ship.shippingCity;
      payload.shippingState = ship.shippingState;
      payload.shippingPostalCode = ship.shippingPostalCode;
      if (ship.shippingPlaceId) {
        payload.shippingPlaceId = ship.shippingPlaceId;
      }
    }

    if (Object.keys(payload).length === 0) {
      setSaved(true);
      return;
    }

    try {
      await update.mutateAsync(payload);
      setSaved(true);
    } catch (err) {
      const mapped = userFacingApiError(
        err,
        "Could not save your profile. Please try again.",
      );
      setFieldErrors(mapped.fields);
      setError(mapped.banner);
    }
  };

  const header = (
    <PageHeader
      className="mb-10"
      kicker="Organization Portal"
      title="Profile"
      description="Keep your club details and shipping address up to date for brands."
    />
  );

  if (isLoading) {
    return (
      <PageShell width="wide">
        {header}
        <Loader label="Loading profile…" className="py-16" />
      </PageShell>
    );
  }

  if (loadError || !data) {
    return (
      <PageShell width="wide">
        {header}
        <StatePanel tone="danger">
          Couldn’t load your profile. Please try again.
        </StatePanel>
      </PageShell>
    );
  }

  const saveManualTiktokHandle = async (nextHandle: string | null) => {
    if (!data) return;
    setTiktokHandle(nextHandle ?? "");
    if (!isTikTokLinkedStatus(data.tiktokConnectionStatus)) {
      if (nextHandle !== (data.tiktokHandle ?? null)) {
        await update.mutateAsync({ tiktokHandle: nextHandle });
      }
    }
  };

  const igHandle = data.instagramHandle
    ? `@${data.instagramHandle.replace(/^@/, "")}`
    : "—";
  const followersDisplay = data.followerCount != null ? String(data.followerCount) : "—";

  return (
    <PageShell width="wide">
      {header}

      <div className="flex flex-col gap-6">
        {/*
          `items-start` + a shared min-height on each card: the row keeps one
          stable height across TikTok states, but a card that grows for its own
          reason (email verification form, manual handle edit) no longer drags
          the other two taller with it.
        */}
        <div className="grid items-start gap-6 md:grid-cols-2 lg:grid-cols-3">
          <div className="md:col-span-2 lg:col-span-1">
            <EduEmailRotatePanel
              liveEmail={data.eduEmail}
              pendingEmail={data.pendingEduEmail}
              onChanged={() => queryClient.invalidateQueries({ queryKey: ["org-profile"] })}
            />
          </div>
          <div className="min-w-0">
            <IgChangeRequestPanel
              currentHandle={igHandle.replace(/^@/, "")}
              connectEmail={data.eduEmail}
            />
          </div>
          <div className="min-w-0">
            <OrgTikTokConnectionSection
              status={data.tiktokConnectionStatus}
              effectiveHandle={data.tiktokHandle}
              onConnect={() => setTiktokModal("handle")}
              onSaveManualHandle={saveManualTiktokHandle}
              featureEnabled={tiktokEnabled}
            />
          </div>
        </div>
        <IgPreviousAccountBanner />

        <form
          id="org-profile-form"
          onSubmit={(e) => void onSubmit(e)}
          className="flex flex-col gap-6"
        >
          {error ? <ErrorBanner>{error}</ErrorBanner> : null}

          <Card kind="panel" pad="card">
            <CardHeader className="mb-5" title="Details" />
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                id="org-profile-org-name"
                label="Organization name"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Your Organization"
                required
                error={fieldErrors.orgName}
              />

              <TextField
                id="org-profile-university"
                label="University"
                value={university}
                onChange={(e) => setUniversity(e.target.value)}
                placeholder="Your University"
                required
                error={fieldErrors.university}
              />

              <div>
                <p className={fieldLabelClass}>
                  Instagram followers{" "}
                  <span className="font-normal text-quiet">(from Instagram)</span>
                </p>
                <p className={cn(fieldClass.default, "flex items-center text-primary")}>
                  {followersDisplay}
                </p>
              </div>

              <TextField
                id="org-profile-member-count"
                type="number"
                min="0"
                label="Number of members"
                value={memberCount}
                onChange={(e) => setMemberCount(e.target.value)}
                placeholder="24"
                required
                error={fieldErrors.memberCount}
              />

              <Select
                id="org-profile-category"
                label="Organization type"
                value={category}
                onChange={(e) => setCategory(e.target.value as OrgCategory | "")}
                required
              >
                <option value="">Select a type</option>
                {ORG_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>

              <TextField
                id="org-profile-contact-name"
                label="Contact name"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="First Last"
                required
                error={fieldErrors.contactName}
              />
            </div>
          </Card>

          <OrgShippingAddressPanel
            currentAddress={{
              line1: data.shippingLine1,
              line2: data.shippingLine2,
              city: data.shippingCity,
              state: data.shippingState,
              postalCode: data.shippingPostalCode,
              formatted: data.deliveryAddress,
            }}
            initialAddress={!hasExistingAddress}
            initialValue={shipping}
            onInitialAddressChange={setShipping}
            initialError={fieldErrors.shipping}
          />

          <div className="flex justify-end">
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? "Saving…" : "Save profile"}
            </Button>
          </div>

          {saved && !error && Object.keys(fieldErrors).length === 0 ? (
            <SuccessBanner>Profile saved.</SuccessBanner>
          ) : null}
        </form>
      </div>

      {tiktokModal && tiktokEnabled ? (
        <TikTokConnectModal
          initialStage={tiktokModal}
          hasConnection={isTikTokLinkedStatus(data.tiktokConnectionStatus)}
          tiktokProfile={data.tiktokProfile}
          effectiveHandle={data.tiktokHandle}
          initialDraftHandle={tiktokHandle}
          onSaveDraftHandle={async (value) => {
            await saveManualTiktokHandle(value.trim() || null);
          }}
          initialError={tiktokError}
          onClose={() => setTiktokModal(null)}
        />
      ) : null}
    </PageShell>
  );
}
