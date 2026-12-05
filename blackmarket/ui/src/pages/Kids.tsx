import { Badge, Button, Input, Text } from "@cloudflare/kumo";
import { CaretRightIcon, PlusIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link as RouterLink, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { KidSummary } from "../../../src/shared/api";
import { formatShares } from "../../../src/shared/trade";
import { api, keys } from "../api";
import {
  Card,
  ConfirmDialog,
  FormDialog,
  Loading,
  PageHeader,
  Stat,
  toasts,
} from "../components/shared";
import { period, tokens, wholeNumber } from "../format";
import { LedgerList } from "./Bank";
import { LogRow } from "./Chores";

const BACK = { to: "/more", label: "More" };

export function Kids() {
  const { data, error } = useQuery({ queryKey: keys.kids, queryFn: api.kids });
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader
        title="Kids"
        back={BACK}
        action={
          <Button size="sm" icon={PlusIcon} onClick={() => setAdding(true)}>
            Add kid
          </Button>
        }
      />
      {data ? (
        data.kids.length === 0 ? (
          <Text variant="secondary">No kids yet. Add one to get started.</Text>
        ) : (
          <ul className="grid divide-y divide-kumo-hairline overflow-hidden rounded-lg bg-kumo-base ring ring-kumo-hairline">
            {data.kids.map((kid) => (
              <li key={kid.id}>
                <RouterLink
                  to="/more/kids/$kidId"
                  params={{ kidId: String(kid.id) }}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-kumo-tint"
                >
                  <span className="grid flex-1">
                    <span className="font-medium">{kid.name}</span>
                    <span className="text-sm text-kumo-subtle">
                      Allowance: {tokens(kid.allowance)}
                    </span>
                  </span>
                  <span className="tabular">{kid.net_worth.toLocaleString()}</span>
                  <CaretRightIcon size={16} className="text-kumo-subtle" />
                </RouterLink>
              </li>
            ))}
          </ul>
        )
      ) : (
        <Loading error={error} />
      )}
      <KidDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

// Adds a kid, or edits one's name and allowance.
function KidDialog({
  open,
  kid,
  onClose,
}: {
  open: boolean;
  kid?: KidSummary;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [allowance, setAllowance] = useState("");
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(kid?.name ?? "");
      setAllowance(kid ? String(kid.allowance) : "");
    }
  }
  return (
    <FormDialog
      open={open}
      title={kid ? `Edit ${kid.name}` : "Add a kid"}
      submitLabel={kid ? "Save" : "Add"}
      onClose={onClose}
      onSubmit={async () => {
        const amount = wholeNumber(allowance || "0");
        if (!name.trim() || amount === null || amount < 0) {
          throw new Error("Enter a name and a whole number of tokens.");
        }
        await (kid
          ? api.updateKid(kid.id, { name, allowance: amount })
          : api.addKid({ name, allowance: amount }));
      }}
    >
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <Input
        label="Allowance per paycheck (tokens)"
        description="Paid every payday, before tax."
        inputMode="numeric"
        value={allowance}
        onChange={(e) => setAllowance(e.target.value)}
        placeholder="50"
      />
    </FormDialog>
  );
}

// `id` comes from the page address; see main.tsx.
export function KidDetail({ id }: { id: number }) {
  const navigate = useNavigate();
  const { data, error } = useQuery({ queryKey: keys.kid(id), queryFn: () => api.kid(id) });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (!data) {
    return (
      <>
        <PageHeader title="Kid" back={{ to: "/more/kids", label: "Kids" }} />
        <Loading error={error} />
      </>
    );
  }
  const { kid } = data;

  return (
    <>
      <PageHeader
        title={kid.name}
        back={{ to: "/more/kids", label: "Kids" }}
        action={
          <span className="flex gap-2">
            <Button size="sm" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button size="sm" variant="secondary-destructive" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </span>
        }
      />
      <Card title="Account">
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Net worth" value={tokens(kid.net_worth)} />
          <Stat label="Allowance" value={tokens(kid.allowance)} detail="per paycheck" />
          <Stat label="Cash" value={kid.cash.toLocaleString()} />
          <Stat
            label="Invested"
            value={kid.invested.toLocaleString()}
            detail={`${formatShares(kid.micro_shares)} shares`}
          />
        </div>
      </Card>
      {data.unpaid.length > 0 && (
        <Card title="Chores for the next paycheck">
          <ul className="grid divide-y divide-kumo-hairline">
            {data.unpaid.map((log) => (
              <LogRow key={log.id} log={log} />
            ))}
          </ul>
        </Card>
      )}
      <Card title="Paychecks">
        {data.paychecks.length === 0 ? (
          <Text variant="secondary">No paychecks yet.</Text>
        ) : (
          <PaycheckList paychecks={data.paychecks} />
        )}
      </Card>
      <Card title="History">
        <LedgerList entries={data.ledger} />
      </Card>
      <KidDialog open={editing} kid={kid} onClose={() => setEditing(false)} />
      <ConfirmDialog
        open={deleting}
        title={`Delete ${kid.name}?`}
        description={`This deletes ${kid.name} and all of their history, paychecks and holdings (${tokens(kid.net_worth)}). It can't be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          await api.deleteKid(kid.id);
          toasts.add({ title: `Deleted ${kid.name}` });
          await navigate({ to: "/more/kids" });
        }}
        onClose={() => setDeleting(false)}
      />
    </>
  );
}

export function PaycheckList({
  paychecks,
  showKid = false,
}: {
  paychecks: Array<{
    id: number;
    kid_name: string;
    period_start: number;
    period_end: number;
    gross: number;
    tax: number;
    net: number;
    kind: string;
  }>;
  showKid?: boolean;
}) {
  return (
    <ul className="grid divide-y divide-kumo-hairline">
      {paychecks.map((p) => (
        <li key={p.id}>
          <RouterLink
            to="/more/paychecks/$paycheckId"
            params={{ paycheckId: String(p.id) }}
            className="flex items-center justify-between gap-3 py-2 hover:bg-kumo-tint"
          >
            <span className="grid">
              <span>
                {showKid && <span className="font-medium">{p.kid_name} · </span>}
                {period(p.period_start, p.period_end)}
                {p.kind === "manual" && (
                  <Badge variant="neutral" className="ml-2">
                    Paid early
                  </Badge>
                )}
              </span>
              <span className="tabular text-xs text-kumo-subtle">
                {p.gross} gross − {p.tax} tax
              </span>
            </span>
            <span className="tabular font-medium">{p.net}</span>
          </RouterLink>
        </li>
      ))}
    </ul>
  );
}
