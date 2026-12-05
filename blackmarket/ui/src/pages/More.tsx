import {
  CaretRightIcon,
  ChartLineIcon,
  GearIcon,
  ReceiptIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { Link as RouterLink } from "@tanstack/react-router";
import { PageHeader } from "../components/shared";

const LINKS: Array<{ to: string; label: string; description: string; icon: Icon }> = [
  {
    to: "/more/kids",
    label: "Kids",
    description: "Add or delete kids, set allowances",
    icon: UsersIcon,
  },
  {
    to: "/more/paychecks",
    label: "Paychecks",
    description: "Every paystub, newest first",
    icon: ReceiptIcon,
  },
  {
    to: "/more/market",
    label: "Market controls",
    description: "Rate of return, downturns, set the price",
    icon: ChartLineIcon,
  },
  {
    to: "/more/payroll",
    label: "Payroll settings",
    description: "Pay schedule and tax brackets",
    icon: GearIcon,
  },
];

export function More() {
  return (
    <>
      <PageHeader title="More" />
      <ul className="grid divide-y divide-kumo-hairline overflow-hidden rounded-lg bg-kumo-base ring ring-kumo-hairline">
        {LINKS.map(({ to, label, description, icon: LinkIcon }) => (
          <li key={to}>
            <RouterLink to={to} className="flex items-center gap-3 px-4 py-3 hover:bg-kumo-tint">
              <LinkIcon size={22} className="shrink-0 text-kumo-subtle" />
              <span className="grid flex-1">
                <span className="font-medium">{label}</span>
                <span className="text-sm text-kumo-subtle">{description}</span>
              </span>
              <CaretRightIcon size={16} className="text-kumo-subtle" />
            </RouterLink>
          </li>
        ))}
      </ul>
    </>
  );
}
