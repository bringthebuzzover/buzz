/**
 * Admin panel navigation.
 *
 * Pen `Admin / Sidebar`: 248px rail, wordmark plus a yellow "admin" pill,
 * yellow-wash active item, yellow-wash count badges, and a quiet sign-out.
 * On small screens it collapses into a drawer; the badge total stays on the
 * trigger so "something needs me" survives the collapse.
 */
import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  Building2,
  Component,
  FileCheck2,
  Inbox,
  LayoutDashboard,
  LogOut,
  Package,
  User,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useAdminOverview, useTestOrgLogin } from "../../api/hooks/useAdminHooks";
import { Button, ErrorBanner } from "../forms/controls";
import { cn } from "../../theme/cn";
import { focusRingClass } from "../../theme/controls";
import { Logo } from "../ui/BrandMark";
import { Chip } from "../ui/Chip";
import { adminNavItemClass, quietLinkClass } from "../ui/navItem";

/** Sidebar link only. The /admin/ui-kit route stays registered for every build. */
export function showAdminUiKitNav(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  appEnv: string | undefined = process.env.REACT_APP_ENV,
): boolean {
  return nodeEnv === "development" || appEnv === "staging";
}

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Overview queue keys whose counts roll up into this item's badge. */
  badgeKeys?: readonly string[];
};

const NAV: readonly NavItem[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard },
  {
    to: "/admin/orgs",
    label: "Organizations",
    icon: Users,
    badgeKeys: ["orgs_pending_approval", "orgs_ig_bind_mismatch"],
  },
  {
    to: "/admin/brands",
    label: "Brands",
    icon: Building2,
    badgeKeys: ["brands_pending_review"],
  },
  { to: "/admin/requests", label: "Requests", icon: Inbox },
  {
    to: "/admin/drops",
    label: "Drops",
    icon: Package,
    badgeKeys: ["drops_ready_to_advance"],
  },
  {
    to: "/admin/changes",
    label: "Changes",
    icon: FileCheck2,
    badgeKeys: [
      "orgs_ig_change_pending",
      "brands_ig_change_pending",
      "orgs_shipping_change_pending",
    ],
  },
  { to: "/admin/health", label: "Health", icon: Activity },
];

export function AdminWordmark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Logo className="h-6 w-auto" />
      <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-on-accent">
        admin
      </span>
    </div>
  );
}

function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count === 0) return null;
  return (
    <span
      className={cn(
        "rounded-full bg-accent-wash px-2 py-0.5 text-xs font-medium text-accent",
        className,
      )}
    >
      {count}
    </span>
  );
}

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  const overview = useAdminOverview();
  const counts = new Map(
    (overview.data?.queues ?? []).map((queue) => [queue.key, queue.count]),
  );

  return (
    <nav className="flex flex-col gap-0.5">
      {NAV.map((item) => {
        const badge = (item.badgeKeys ?? []).reduce(
          (total, key) => total + (counts.get(key) ?? 0),
          0,
        );
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/admin"}
            onClick={onNavigate}
            className={({ isActive }) => adminNavItemClass(isActive)}
          >
            {({ isActive }) => (
              <>
                <Icon
                  size={16}
                  aria-hidden
                  className={isActive ? "text-primary" : "text-quiet"}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    isActive && "text-accent",
                  )}
                >
                  {item.label}
                </span>
                <CountBadge count={badge} className="ml-auto" />
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

function SignedInAs() {
  const { logout } = useAuth();
  const overview = useAdminOverview();
  const testLogin = useTestOrgLogin();
  return (
    <div className="flex flex-col gap-3 border-t border-line px-3 pt-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-buzz-paper04 text-muted">
          <User size={14} aria-hidden />
        </span>
        <span className="truncate text-sm text-primary">Signed in as admin</span>
      </div>
      {overview.data?.testOrgLoginEnabled && (
        <div className="flex flex-col gap-2">
          <Chip tone="warn" className="self-start">
            <Zap size={12} aria-hidden className="shrink-0" />
            <span>Staging · 15m org session</span>
          </Chip>
          <Button
            type="button"
            variant="secondary"
            fullWidth
            disabled={testLogin.isPending}
            onClick={() => testLogin.mutate()}
            className="justify-between"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <Building2 size={14} aria-hidden className="shrink-0" />
              <span className="truncate">
                {testLogin.isPending ? "Signing in…" : "Sign in as test org"}
              </span>
            </span>
            <ArrowRight size={14} aria-hidden className="shrink-0" />
          </Button>
          <p className="text-xs text-quiet">Replaces your admin session.</p>
          {testLogin.isError && <ErrorBanner>Could not sign in as test org. Try again.</ErrorBanner>}
        </div>
      )}
      <div className="border-t border-line pt-3">
        <button
          type="button"
          data-testid="admin-sign-out"
          onClick={() => void logout()}
          className={cn(quietLinkClass, "w-full")}
        >
          <LogOut size={15} aria-hidden />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );
}

export default function AdminSidebar() {
  const [open, setOpen] = useState(false);
  const showUiKit = showAdminUiKitNav();
  const location = useLocation();
  const overview = useAdminOverview();
  const total = (overview.data?.queues ?? []).reduce(
    (sum, queue) => sum + queue.count,
    0,
  );

  return (
    <>
      <div className="buzz-glass-nav flex items-center gap-3 border-b border-line px-6 py-3 sm:px-8 lg:hidden">
        <button
          type="button"
          data-testid="admin-nav-toggle"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            "inline-flex items-center rounded-full border border-line px-3 py-1.5 text-xs text-primary",
            focusRingClass,
          )}
        >
          Menu
          <CountBadge count={total} className="ml-2" />
        </button>
        <AdminWordmark />
      </div>

      {open && (
        <div className="buzz-glass-nav border-b border-line px-6 py-4 sm:px-8 lg:hidden">
          <NavItems key={location.pathname} onNavigate={() => setOpen(false)} />
          {showUiKit && (
            <div className="mt-4 border-t border-line pt-4">
              <NavLink
                to="/admin/ui-kit"
                onClick={() => setOpen(false)}
                className={({ isActive }) => adminNavItemClass(isActive)}
              >
                <Component size={16} aria-hidden className="text-quiet" />
                <span className="min-w-0 flex-1 truncate">UI kit</span>
              </NavLink>
            </div>
          )}
          <div className="mt-4">
            <SignedInAs />
          </div>
        </div>
      )}

      <aside className="buzz-glass-nav hidden w-[248px] shrink-0 flex-col gap-8 border-r border-line px-4 py-8 lg:sticky lg:top-0 lg:flex lg:h-screen lg:overflow-y-auto">
        <div className="flex min-h-0 flex-1 flex-col gap-8">
          <AdminWordmark className="px-3" />
          <NavItems />
          {showUiKit && (
            <div className="flex flex-col gap-2 border-t border-line px-3 pt-4">
              <p className="text-xs text-quiet">Development only</p>
              <NavLink
                to="/admin/ui-kit"
                className={({ isActive }) => adminNavItemClass(isActive)}
              >
                {({ isActive }) => (
                  <>
                    <Component
                      size={16}
                      aria-hidden
                      className={isActive ? "text-primary" : "text-quiet"}
                    />
                    <span className={cn("min-w-0 flex-1 truncate", isActive && "text-accent")}>
                      UI kit
                    </span>
                  </>
                )}
              </NavLink>
            </div>
          )}
          <div className="flex-1" />
        </div>
        <SignedInAs />
      </aside>
    </>
  );
}
