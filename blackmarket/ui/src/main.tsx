import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { onChange } from "./api";
import { Layout } from "./components/Layout";
import { toasts } from "./components/shared";
import { Bank } from "./pages/Bank";
import { Chores } from "./pages/Chores";
import { Home } from "./pages/Home";
import { KidDetail, Kids } from "./pages/Kids";
import { MarketControls } from "./pages/MarketControls";
import { More } from "./pages/More";
import { PaycheckDetail, Paychecks } from "./pages/Paychecks";
import { PayrollSettings } from "./pages/PayrollSettings";
import { Trade } from "./pages/Trade";
import "./styles.css";

// Data stays fresh for a short while, and reloads when you come back to the app.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 } },
});

// After any change (a deposit, a trade, a logged chore), refresh everything on
// screen. Balances show up in several places, so this is simpler than
// tracking exactly what each change touches.
onChange(() => void queryClient.invalidateQueries());

const root = createRootRoute({ component: Layout });
const parent = () => root;

// Pages whose address includes an id pass it to the page as a number.
const kidRoute = createRoute({
  getParentRoute: parent,
  path: "/more/kids/$kidId",
  component: KidPage,
});
function KidPage(): ReactNode {
  return <KidDetail id={idParam(kidRoute.useParams(), "kidId")} />;
}

const paycheckRoute = createRoute({
  getParentRoute: parent,
  path: "/more/paychecks/$paycheckId",
  component: PaycheckPage,
});
function PaycheckPage(): ReactNode {
  return <PaycheckDetail id={idParam(paycheckRoute.useParams(), "paycheckId")} />;
}

// The router's types for path params don't survive the loop between these
// routes and their pages, so read the id defensively.
function idParam(params: unknown, name: string): number {
  const value: unknown =
    typeof params === "object" && params !== null && name in params
      ? Object.entries(params).find(([key]) => key === name)?.[1]
      : null;
  return Number(value);
}

const routeTree = root.addChildren([
  createRoute({ getParentRoute: parent, path: "/", component: Home }),
  createRoute({ getParentRoute: parent, path: "/chores", component: Chores }),
  createRoute({ getParentRoute: parent, path: "/bank", component: Bank }),
  createRoute({ getParentRoute: parent, path: "/trade", component: Trade }),
  createRoute({ getParentRoute: parent, path: "/more", component: More }),
  createRoute({ getParentRoute: parent, path: "/more/kids", component: Kids }),
  kidRoute,
  createRoute({ getParentRoute: parent, path: "/more/paychecks", component: Paychecks }),
  paycheckRoute,
  createRoute({ getParentRoute: parent, path: "/more/market", component: MarketControls }),
  createRoute({ getParentRoute: parent, path: "/more/payroll", component: PayrollSettings }),
]);

const router = createRouter({ routeTree, scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// Kumo switches to dark colors with a `data-mode="dark"` attribute rather
// than following the system setting by itself, so mirror the system setting.
function followSystemTheme() {
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    document.documentElement.dataset.mode = dark.matches ? "dark" : "light";
  };
  apply();
  dark.addEventListener("change", apply);
}

followSystemTheme();
const container = document.getElementById("root");
if (!container) {
  throw new Error("The page has no #root element");
}
createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Toasty toastManager={toasts}>
        <RouterProvider router={router} />
      </Toasty>
    </QueryClientProvider>
  </StrictMode>,
);
