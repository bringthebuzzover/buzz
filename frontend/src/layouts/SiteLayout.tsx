/**
 * Default marketing shell: `SiteChromeProvider`, `SiteHeader`, animated `<Outlet />`, `SiteFooter`.
 *
 * Marketing routes keep the overlay header and the mobile join dock.
 * Bare auth routes draw their own frame: admin auth gets `AuthAdminHeader`,
 * the rest show no header or footer. Signed-in orgs and brands off the
 * marketing pages get their portal top bar, and so does `/onboarding/denied`.
 */
import { Outlet, useLocation } from "react-router-dom";
import { SiteChromeProvider, useSiteChrome } from "../contexts/SiteChromeContext";
import SiteHeader from "../components/site/SiteHeader";
import SiteFooter from "../components/site/SiteFooter";
import ImpersonationBanner from "../components/site/ImpersonationBanner";
import AuthAdminHeader from "../components/auth/AuthAdminHeader";
import PortalHeader, { type Portal } from "../components/site/PortalHeader";
import AtmosphericBackdrop from "../components/marketing/AtmosphericBackdrop";
import { useAuth } from "../contexts/AuthContext";
import { isAdminAuthPath, isBareAuthPath } from "../components/auth/authPaths";
import { LinkButton, Button } from "../components/forms/controls";
import { cn } from "../theme/cn";

function isMarketingPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/for-orgs" || pathname === "/for-brands";
}

export default function SiteLayout() {
  const { pathname } = useLocation();
  const marketing = isMarketingPath(pathname);
  const bare = isBareAuthPath(pathname);
  const { user, status } = useAuth();
  const role = user?.portalRole;
  const portal: Portal | null =
    pathname === "/onboarding/denied"
      ? "org"
      : !marketing && status === "authenticated" && (role === "org" || role === "brand")
        ? role
        : null;

  const layoutClass = marketing
    ? "buzz-marketing-glass relative bg-[#070708]"
    : "buzz-app-atmosphere bg-page";

  return (
    <SiteChromeProvider>
      <div className={cn(layoutClass, "flex min-h-screen flex-col")}>
        {marketing ? <AtmosphericBackdrop /> : null}
        <ImpersonationBanner />
        {bare ? (
          isAdminAuthPath(pathname) ? (
            <AuthAdminHeader />
          ) : null
        ) : portal ? (
          <PortalHeader portal={portal} />
        ) : (
          <SiteHeader />
        )}
        {/* Flex column all the way to the outlet so `AUTH_SHELL.center` can
            claim the space between header and footer with `flex-1` and center
            in it for real, instead of a guessed min-height on the page. */}
        {/* Page roots are given an explicit width because `mx-auto` sets auto
            cross-axis margins, and an auto margin cancels flex stretch — the
            page would otherwise shrink-wrap to its widest content and scroll
            sideways on a phone. `min-w-0` lets it shrink below that content. */}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 flex-1 flex-col [&>*]:w-full [&>*]:min-w-0 animate-fade-in motion-reduce:animate-none motion-reduce:opacity-100">
            <Outlet />
          </div>
        </main>
        {bare ? null : marketing ? <MobileJoinDock /> : <SiteFooter mode={portal ? "signed-in" : "public"} />}
      </div>
    </SiteChromeProvider>
  );
}

/**
 * Pen mobile dock: one yellow pill, fixed, under 768px.
 *
 * The role pages know who they are talking to, so `/for-orgs` and `/for-brands`
 * keep their specific label and go straight to that signup. Every other
 * marketing page is undecided, so it asks: "Join us" opens the brand-or-
 * organization chooser instead of guessing.
 */
function MobileJoinDock() {
  const { pathname } = useLocation();
  const { openAuthModal } = useSiteChrome();
  // The header swaps its Join button for Logout once signed in; the dock must
  // follow or a signed-in visitor gets a fixed "Join us" bar over every page.
  const { status } = useAuth();
  const forBrands = pathname === "/for-brands";
  const forOrgs = pathname === "/for-orgs";
  const dockClass =
    "pointer-events-auto mx-auto flex h-11 max-w-md px-5 shadow-buzz";

  if (status === "authenticated") return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 p-3 md:hidden">
      {forBrands || forOrgs ? (
        <LinkButton
          to={forBrands ? "/brand/apply" : "/org/apply"}
          fullWidth
          className={dockClass}
        >
          {forBrands ? "Apply as a brand" : "Join as a student organization"}
        </LinkButton>
      ) : (
        <Button
          type="button"
          fullWidth
          onClick={() => openAuthModal("signup")}
          className={dockClass}
        >
          Join us
        </Button>
      )}
    </div>
  );
}
