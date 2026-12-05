import { Badge, Text } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { api, keys } from "../api";
import { Card, Loading, PageHeader } from "../components/shared";
import { when } from "../format";
import { PaycheckList } from "./Kids";

export function Paychecks() {
  const { data, error } = useQuery({ queryKey: keys.paychecks, queryFn: api.paychecks });
  return (
    <>
      <PageHeader title="Paychecks" back={{ to: "/more", label: "More" }} />
      {data ? (
        data.paychecks.length === 0 ? (
          <Text variant="secondary">No paychecks yet. They show up here after each payday.</Text>
        ) : (
          <Card title="All paychecks">
            <PaycheckList paychecks={data.paychecks} showKid />
          </Card>
        )
      ) : (
        <Loading error={error} />
      )}
    </>
  );
}

// One paystub: what was earned, how the tax was worked out, and what was paid.
// `id` comes from the page address; see main.tsx.
export function PaycheckDetail({ id }: { id: number }) {
  const { data, error } = useQuery({
    queryKey: keys.paycheck(id),
    queryFn: () => api.paycheck(id),
  });
  const back = { to: "/more/paychecks", label: "Paychecks" };

  if (!data) {
    return (
      <>
        <PageHeader title="Paycheck" back={back} />
        <Loading error={error} />
      </>
    );
  }
  const { paycheck: p, taxes, chores } = data;

  return (
    <>
      <PageHeader title={`${p.kid_name}'s paycheck`} back={back} />
      <Text variant="secondary">
        {when(p.period_start)} to {when(p.period_end)}
        {p.kind === "manual" && (
          <Badge variant="neutral" className="ml-2">
            Paid early
          </Badge>
        )}
      </Text>
      <Card title="Earnings">
        <Row label="Allowance" value={p.allowance} />
        {chores.map((c) => (
          <Row key={c.id} label={c.description} value={c.tokens} muted />
        ))}
        <Row label="Gross pay" value={p.gross} strong />
      </Card>
      <Card title="Tax">
        {taxes.map((t) => (
          <Row
            key={t.position}
            label={`${t.rate}% on ${t.ceiling === null ? `over ${t.floor}` : `${t.floor}–${t.ceiling}`} (${t.taxed} taxed)`}
            value={0 - t.tax}
            muted
          />
        ))}
        <Row label="Total tax" value={0 - p.tax} strong />
      </Card>
      <Card title="Net pay">
        <Row label="Deposited to cash" value={p.net} strong />
      </Card>
    </>
  );
}

function Row({
  label,
  value,
  muted = false,
  strong = false,
}: {
  label: string;
  value: number;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={`tabular flex justify-between gap-3 ${muted ? "text-sm text-kumo-subtle" : ""} ${strong ? "font-semibold" : ""}`}
    >
      <span className="min-w-0 truncate">{label}</span>
      <span>{value.toLocaleString()}</span>
    </div>
  );
}
