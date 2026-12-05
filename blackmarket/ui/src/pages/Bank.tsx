import { Button, Input, Tabs, Text } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { LedgerEntry } from "../../../src/shared/api";
import { formatShares } from "../../../src/shared/trade";
import { api, keys } from "../api";
import { Card, ConfirmDialog, KidSelect, Loading, PageHeader, toasts } from "../components/shared";
import { LEDGER_LABELS, signed, tokens, when, wholeNumber } from "../format";

type Kind = "deposit" | "withdrawal" | "adjustment";

const KINDS = [
  { value: "deposit", label: "Deposit" },
  { value: "withdrawal", label: "Withdraw" },
  { value: "adjustment", label: "Adjust" },
];

const HINTS: Record<Kind, string> = {
  deposit: "Physical tokens handed back in, or any other tokens coming in.",
  withdrawal: "Tokens taken out as physical tokens.",
  adjustment: "A correction. Use a negative number to take tokens away. Needs a note.",
};

function isKind(value: string): value is Kind {
  return Object.hasOwn(HINTS, value);
}

export function Bank() {
  const kids = useQuery({ queryKey: keys.kids, queryFn: api.kids });
  const ledger = useQuery({ queryKey: keys.ledger, queryFn: api.ledger });
  const [kidId, setKidId] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>("deposit");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);

  if (!kids.data) {
    return (
      <>
        <PageHeader title="Bank" />
        <Loading error={kids.error} />
      </>
    );
  }
  const kid = kids.data.kids.find((k) => k.id === kidId) ?? null;
  const count = wholeNumber(amount);

  function review() {
    if (!kid) {
      toasts.add({ title: "Choose a kid first", variant: "error" });
      return;
    }
    if (count === null || count === 0 || (kind !== "adjustment" && count < 0)) {
      toasts.add({ title: "Enter a whole number of tokens", variant: "error" });
      return;
    }
    const after = kid.cash + (kind === "withdrawal" ? -count : count);
    if (after < 0) {
      toasts.add({ title: `${kid.name} only has ${tokens(kid.cash)}`, variant: "error" });
      return;
    }
    if (kind === "adjustment" && !note.trim()) {
      toasts.add({ title: "Add a note saying what the adjustment is for", variant: "error" });
      return;
    }
    setConfirming(true);
  }

  const change = kind === "withdrawal" ? -(count ?? 0) : (count ?? 0);

  return (
    <>
      <PageHeader title="Bank" />
      <Card title="Move tokens">
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            review();
          }}
        >
          <KidSelect kids={kids.data.kids} value={kidId} onChange={setKidId} />
          {kid && <Text variant="secondary">Cash: {tokens(kid.cash)}</Text>}
          <Tabs tabs={KINDS} value={kind} onValueChange={(next) => isKind(next) && setKind(next)} />
          <Text variant="secondary" size="sm">
            {HINTS[kind]}
          </Text>
          <Input
            label="Tokens"
            inputMode={kind === "adjustment" ? "text" : "numeric"}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="20"
          />
          <Input
            label={kind === "adjustment" ? "Note" : "Note (optional)"}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={kind === "adjustment" ? "Tuesday's dishes were Sam's" : ""}
          />
          <Button type="submit" variant="primary">
            Review
          </Button>
        </form>
      </Card>
      <Card title="Recent activity">
        {ledger.data ? (
          <LedgerList entries={ledger.data.entries} showKid />
        ) : (
          <Loading error={ledger.error} />
        )}
      </Card>
      {kid && (
        <ConfirmDialog
          open={confirming}
          title={`${KINDS.find((k) => k.value === kind)?.label} for ${kid.name}?`}
          description={
            <>
              {kid.name}&apos;s cash goes from {kid.cash} to {kid.cash + change} tokens (
              {signed(change)}
              ).
              {note.trim() && <> Note: &ldquo;{note.trim()}&rdquo;.</>}
            </>
          }
          confirmLabel="Confirm"
          onConfirm={async () => {
            await api.bank(kid.id, { type: kind, tokens: count ?? 0, note: note.trim() || null });
            toasts.add({
              title: "Done",
              description: `${kid.name}: ${signed(change)} tokens`,
              variant: "success",
            });
            setAmount("");
            setNote("");
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

// A list of ledger entries, newest first.
export function LedgerList({
  entries,
  showKid = false,
}: {
  entries: Array<LedgerEntry>;
  showKid?: boolean;
}) {
  if (entries.length === 0) {
    return <Text variant="secondary">Nothing yet.</Text>;
  }
  return (
    <ul className="grid divide-y divide-kumo-hairline">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-start justify-between gap-3 py-2">
          <span className="grid min-w-0">
            <span className="truncate">
              {showKid && <span className="font-medium">{entry.kid_name} · </span>}
              {LEDGER_LABELS[entry.type]}
            </span>
            <span className="truncate text-xs text-kumo-subtle">
              {when(entry.created_at)}
              {entry.micro_shares !== 0 &&
                entry.price !== null &&
                ` · ${formatShares(Math.abs(entry.micro_shares))} sh at ${entry.price.toFixed(2)}`}
              {entry.note && ` · ${entry.note}`}
            </span>
          </span>
          <span
            className={`tabular shrink-0 ${entry.tokens < 0 ? "text-kumo-danger" : "text-kumo-success"}`}
          >
            {signed(entry.tokens)}
          </span>
        </li>
      ))}
    </ul>
  );
}
