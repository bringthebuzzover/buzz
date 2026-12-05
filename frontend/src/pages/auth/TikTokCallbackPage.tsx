/**
 * /auth/tiktok/callback — exchanges OAuth `code` + `state` while the org
 * session is already live. Does not mint a BUZZ login; returns to profile.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../contexts/AuthContext";
import { apiFetch, ApiError } from "../../api/client";
import AuthPending from "../../components/auth/AuthPending";
import AuthShell from "../../components/site/AuthShell";
import { LinkButton } from "../../components/forms/controls";
import { TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { userFacingApiError } from "../../api/userFacingError";
import type { components } from "../../api/generated/schema";
import { TIKTOK_CANCELLED } from "../../types/orgTikTok";

type CallbackUi =
  | { kind: "exchanging" }
  | { kind: "error"; title: string; body: string; retryTo?: string };

type CapturedOAuth =
  | { kind: "exchange"; code: string; state: string }
  | { kind: "user_cancel" }
  | { kind: "missing" };

const PROFILE_PATH = "/org/profile";

function oauthUserCancel(params: URLSearchParams): boolean {
  const err = params.get("error");
  if (!err) return false;
  return err === "access_denied" || err === "user_denied";
}

function captureFromSearchParams(params: URLSearchParams): CapturedOAuth | null {
  if (oauthUserCancel(params)) return { kind: "user_cancel" };
  const code = params.get("code");
  const st = params.get("state");
  if (code && st) return { kind: "exchange", code, state: st };
  if (params.has("code") || params.has("state") || params.has("error")) {
    return { kind: "missing" };
  }
  return null;
}

export default function TikTokCallbackPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { status, user } = useAuth();
  const [ui, setUi] = useState<CallbackUi>({ kind: "exchanging" });
  const capturedRef = useRef<CapturedOAuth | null>(null);
  const handledRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (capturedRef.current) return;
    const next = captureFromSearchParams(searchParams);
    if (!next) return;
    capturedRef.current = next;
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (status === "idle" || status === "authenticating") return;
    if (handledRef.current) return;

    const captured = capturedRef.current;

    const finishViewAsBlocked = () => {
      setUi({
        kind: "error",
        title: "TikTok can't connect while viewing as",
        body: "Exit View as to connect or reconnect TikTok for this organization.",
      });
    };

    if (!captured) {
      handledRef.current = true;
      setUi({
        kind: "error",
        title: "Couldn't finish TikTok",
        body: "TikTok didn't return everything we need. Go back to your profile and try again.",
      });
      return;
    }

    if (user?.impersonatedBy) {
      handledRef.current = true;
      finishViewAsBlocked();
      return;
    }

    if (status !== "authenticated") {
      handledRef.current = true;
      setUi({
        kind: "error",
        title: "Sign in to finish TikTok",
        body: "Your BUZZ session expired. Sign in again, then reconnect TikTok from your profile.",
      });
      return;
    }

    if (captured.kind === "user_cancel") {
      handledRef.current = true;
      // Land back on the connect modal with the cancellation shown, rather than
      // on a bare profile page: the user needs to see that nothing was linked
      // and be able to retry from where they left off.
      navigate(
        `${PROFILE_PATH}?tiktokError=${encodeURIComponent(TIKTOK_CANCELLED)}`,
        { replace: true },
      );
      return;
    }

    if (captured.kind === "missing") {
      handledRef.current = true;
      setUi({
        kind: "error",
        title: "Couldn't finish TikTok",
        body: "TikTok didn't return everything we need. Go back to your profile and try again.",
      });
      return;
    }

    handledRef.current = true;
    const { code, state: st } = captured;

    const exchange = async () => {
      const body: components["schemas"]["TiktokCallbackRequest"] = {
        code,
        state: st,
      };
      try {
        await apiFetch<components["schemas"]["OkResponse"]>(
          "/api/auth/tiktok/callback",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        if (!mountedRef.current) return;
        void queryClient.invalidateQueries({ queryKey: ["org-profile"] });
        // Land back with a marker so Org Profile reopens the connect modal on
        // its success card instead of dropping the user on a bare page.
        navigate(`${PROFILE_PATH}?tiktok=connected`, { replace: true });
      } catch (err) {
        if (!mountedRef.current) return;
        const mapped = userFacingApiError(
          err,
          "Could not connect TikTok. Try again from your profile.",
        );
        const bodyText =
          err instanceof ApiError &&
          err.code === "OAUTH_STATE_INVALID" &&
          /oauth state/i.test(err.message)
            ? "This TikTok link expired. Start connect again from your profile — stay in this browser window."
            : (mapped.banner ??
              "Could not connect TikTok. Try again from your profile.");
        setUi({
          kind: "error",
          title: "TikTok didn't connect",
          body: bodyText,
          retryTo: `${PROFILE_PATH}?tiktokError=${encodeURIComponent(bodyText)}`,
        });
      }
    };

    void exchange();
  }, [status, user?.impersonatedBy, navigate, queryClient]);

  if (status === "idle" || status === "authenticating") {
    return <AuthPending label="Checking your session…" />;
  }

  if (ui.kind === "exchanging") {
    return <MotionSafeExchanging />;
  }

  // The failure is reported inside the connect modal on Org Profile, so this
  // screen is a one-frame passthrough: if the redirect has not happened yet,
  // show it as a fallback link rather than a dead end.
  if (ui.retryTo) {
    return (
      <AuthShell align="center" className="max-w-2xl items-center text-center">
        <h1 className={cn(TEXT.h1, "mb-4 text-balance text-buzz-danger")}>
          {ui.title}
        </h1>
        <p className="mb-6 max-w-md text-sm font-medium text-buzz-inkMuted">
          {ui.body}
        </p>
        <LinkButton to={ui.retryTo}>Back to profile</LinkButton>
      </AuthShell>
    );
  }

  return (
    <AuthShell align="center" className="max-w-2xl items-center text-center">
      <h1 className={cn(TEXT.h1, "mb-4 text-balance text-buzz-danger")}>
        {ui.title}
      </h1>
      <p className="mb-6 max-w-md text-sm font-medium text-buzz-inkMuted">
        {ui.body}
      </p>
      <LinkButton to={PROFILE_PATH}>Back to profile</LinkButton>
    </AuthShell>
  );
}

function MotionSafeExchanging() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <p className="text-sm font-medium text-buzz-inkMuted">
        Connecting TikTok…
      </p>
    </div>
  );
}