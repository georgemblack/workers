import type { ReactNode } from "react";

// A full-screen page with a very dark gray background and its content
// centered. Used by the sign-in and sign-out pages. The page always uses
// Kumo's dark colors, so text stays readable on the dark background.
export function FlowPage({ children }: { children: ReactNode }) {
  return (
    <main
      data-mode="dark"
      className="relative flex min-h-screen items-center justify-center bg-neutral-900 px-4"
    >
      {children}
    </main>
  );
}
