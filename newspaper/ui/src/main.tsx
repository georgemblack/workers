import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, toasts } from "./App";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 } },
});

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
        <App />
      </Toasty>
    </QueryClientProvider>
  </StrictMode>,
);
