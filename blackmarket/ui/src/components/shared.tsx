// Small building blocks shared by the admin pages.

import {
  Banner,
  Button,
  Dialog,
  LayerCard,
  Loader,
  Select,
  Text,
  createKumoToastManager,
} from "@cloudflare/kumo";
import { CaretLeftIcon } from "@phosphor-icons/react";
import { Link as RouterLink } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { KidSummary } from "../../../src/shared/api";

// Shows toasts from anywhere, including the query client in main.tsx.
export const toasts = createKumoToastManager();

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The title at the top of a page, with an optional back link and action.
export function PageHeader({
  title,
  back,
  action,
}: {
  title: string;
  back?: { to: string; label: string };
  action?: ReactNode;
}) {
  return (
    <header className="grid gap-1">
      {back && (
        <RouterLink to={back.to} className="flex items-center gap-1 text-sm text-kumo-link">
          <CaretLeftIcon size={14} />
          {back.label}
        </RouterLink>
      )}
      <div className="flex items-center justify-between gap-3">
        <Text variant="heading1" as="h1">
          {title}
        </Text>
        {action}
      </div>
    </header>
  );
}

// A titled card. `action` sits at the right of the title bar.
export function Card({
  title,
  action,
  children,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <LayerCard>
      <LayerCard.Secondary className="flex min-h-10 items-center justify-between gap-3">
        <span className="font-medium">{title}</span>
        {action}
      </LayerCard.Secondary>
      <LayerCard.Primary className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
        {children}
      </LayerCard.Primary>
    </LayerCard>
  );
}

// A small label above a big number.
export function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="grid gap-0.5">
      <Text variant="secondary" size="sm">
        {label}
      </Text>
      <span className="tabular text-xl font-semibold">{value}</span>
      {detail && <span className="tabular text-sm text-kumo-subtle">{detail}</span>}
    </div>
  );
}

// What a page shows while its data loads, or if loading failed.
export function Loading({ error }: { error?: unknown }) {
  if (error) {
    return <Banner variant="error" description={errorMessage(error)} />;
  }
  return (
    <div className="flex justify-center py-16">
      <Loader size={24} />
    </div>
  );
}

// A yes/no dialog shown before anything that moves money or deletes things.
// It stays open, with the button spinning, until `onConfirm` finishes.
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<object | void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      toasts.add({ title: "That didn't work", description: errorMessage(error), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog className="grid gap-4 px-6 py-5">
        <div className="grid gap-1.5">
          <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="text-kumo-subtle">{description}</Dialog.Description>
        </div>
        <div className="flex justify-end gap-2">
          <Dialog.Close render={(props) => <Button {...props}>Cancel</Button>} />
          <Button
            variant={destructive ? "destructive" : "primary"}
            loading={busy}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}

// A dialog with a form in it. The submit button spins until `onSubmit` finishes;
// errors show as a toast and leave the dialog open.
export function FormDialog({
  open,
  title,
  submitLabel,
  onSubmit,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  submitLabel: string;
  onSubmit: () => Promise<object | void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSubmit();
      onClose();
    } catch (error) {
      toasts.add({ title: "That didn't work", description: errorMessage(error), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog className="px-6 py-5">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          {children}
          <div className="flex justify-end gap-2">
            <Dialog.Close render={(props) => <Button {...props}>Cancel</Button>} />
            <Button type="submit" variant="primary" loading={busy}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </Dialog>
    </Dialog.Root>
  );
}

// Picks a kid, listed in the same order as everywhere else (by name).
export function KidSelect({
  kids,
  value,
  onChange,
}: {
  kids: Array<KidSummary>;
  value: number | null;
  onChange: (id: number) => void;
}) {
  const items = kids.map((kid) => ({ value: String(kid.id), label: kid.name }));
  return (
    <Select
      label="Kid"
      hideLabel={false}
      className="w-full"
      placeholder="Choose a kid"
      value={value === null ? null : String(value)}
      onValueChange={(next) => next && onChange(Number(next))}
      items={items}
    />
  );
}

// Whether the page is in dark mode. Kumo's charts need to be told.
export function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.dataset.mode === "dark");
  useEffect(() => {
    const observer = new MutationObserver(() =>
      setDark(document.documentElement.dataset.mode === "dark"),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-mode"],
    });
    return () => observer.disconnect();
  }, []);
  return dark;
}
