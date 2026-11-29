import { StrictMode } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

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

// Every page calls this once to render itself into #root.
export function mount(page: ReactNode) {
  followSystemTheme();
  const root = document.getElementById("root");
  if (!root) {
    throw new Error("The page has no #root element");
  }
  createRoot(root).render(<StrictMode>{page}</StrictMode>);
}
