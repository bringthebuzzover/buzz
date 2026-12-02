/** User-facing Instagram OAuth callback failures. Branch on `code` only. */

export type InstagramCallbackCopy = {
  title: string;
  body: string;
  applyRequired?: boolean;
};

export const INSTAGRAM_CALLBACK_MISSING_PARAMS =
  "Couldn't finish Instagram login. Go back and try again.";

export const INSTAGRAM_CALLBACK_NETWORK =
  "Could not reach the server. Please try again.";

export const INSTAGRAM_CALLBACK_APPLY_FIRST =
  "Start your organization application by connecting its Instagram Business or Creator account.";

export const INSTAGRAM_CALLBACK_LOGIN_EXPIRED =
  "This login expired. Go back and try Instagram again — stay in this window.";

export const INSTAGRAM_CALLBACK_META =
  "We couldn't complete Instagram sign-in. Try again. If it still fails, make sure you're connecting the organization's Business or Creator account.";

export const INSTAGRAM_CALLBACK_UNKNOWN =
  "Instagram login didn't complete. Try again.";

export const INSTAGRAM_CALLBACK_MISSING: InstagramCallbackCopy = {
  title: "Couldn't finish sign-in",
  body: INSTAGRAM_CALLBACK_MISSING_PARAMS,
};

export const INSTAGRAM_CALLBACK_OFFLINE: InstagramCallbackCopy = {
  title: "Couldn't finish sign-in",
  body: INSTAGRAM_CALLBACK_NETWORK,
};

export function instagramCallbackFailureCopy(
  code: string | undefined,
  message: string | undefined,
): InstagramCallbackCopy {
  if (code === "ORG_APPLY_REQUIRED") {
    return {
      title: "Apply first",
      body: INSTAGRAM_CALLBACK_APPLY_FIRST,
      applyRequired: true,
    };
  }
  if (code === "OAUTH_STATE_INVALID") {
    return {
      title: "Couldn't finish sign-in",
      body: INSTAGRAM_CALLBACK_LOGIN_EXPIRED,
    };
  }
  // Non-tester Graph 100 on the long-lived exchange surfaces as UNAUTHORIZED.
  // Living gap: deploy.meta-app-review.
  if (code === "UNAUTHORIZED") {
    return {
      title: "Instagram didn't connect",
      body: INSTAGRAM_CALLBACK_META,
    };
  }
  if (code === "RATE_LIMITED") {
    return {
      title: "Too many attempts",
      body: "Wait a minute and try again.",
    };
  }
  if (code === "NOT_FOUND") {
    return {
      title: "This Instagram connection link has expired",
      body: "Ask BUZZ to resend the connection email.",
    };
  }
  if (code === "INTERNAL_ERROR") {
    return {
      title: "Something went wrong on our side",
      body: "Try again. If it persists, contact BUZZ.",
    };
  }
  if (code === "INSTAGRAM_PERSONAL_ACCOUNT" && message) {
    return { title: "Can't use this Instagram", body: message };
  }
  if (code === "INSTAGRAM_HANDLE_TAKEN" && message) {
    return { title: "Instagram already connected", body: message };
  }
  if (code === "INVALID_ONBOARDING_STATE" && message) {
    return { title: "Not ready to connect Instagram", body: message };
  }
  return {
    title: "Couldn't finish sign-in",
    body: INSTAGRAM_CALLBACK_UNKNOWN,
  };
}
