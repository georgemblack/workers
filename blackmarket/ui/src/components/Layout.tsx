import { Link as RouterLink, Outlet, useRouterState } from "@tanstack/react-router";
import {
  BankIcon,
  BroomIcon,
  ChartLineUpIcon,
  DotsThreeOutlineIcon,
  HouseIcon,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { cn } from "@cloudflare/kumo";

const TABS: Array<{ to: string; label: string; icon: Icon }> = [
  { to: "/", label: "Home", icon: HouseIcon },
  { to: "/chores", label: "Chores", icon: BroomIcon },
  { to: "/bank", label: "Bank", icon: BankIcon },
  { to: "/trade", label: "Trade", icon: ChartLineUpIcon },
  // Kids, paychecks, market controls and payroll settings live under More.
  { to: "/more", label: "More", icon: DotsThreeOutlineIcon },
];

function activeTab(path: string): string {
  const tab = TABS.find((t) => t.to !== "/" && t.to !== "/more" && path.startsWith(t.to));
  return tab?.to ?? (path === "/" ? "/" : "/more");
}

// The page frame: content in the middle, and a tab bar along the bottom that
// stays within thumb reach on a phone.
export function Layout() {
  const current = activeTab(useRouterState({ select: (s) => s.location.pathname }));
  return (
    <div className="min-h-dvh pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
      <main className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-6">
        <Outlet />
      </main>
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-10 border-t border-kumo-line bg-kumo-base pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto grid max-w-2xl grid-cols-5">
          {TABS.map(({ to, label, icon: TabIcon }) => {
            const active = to === current;
            return (
              <li key={to}>
                <RouterLink
                  to={to}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-16 flex-col items-center justify-center gap-1 text-xs",
                    active ? "font-semibold text-kumo-default" : "text-kumo-subtle",
                  )}
                >
                  <TabIcon size={24} weight={active ? "fill" : "regular"} />
                  {label}
                </RouterLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
