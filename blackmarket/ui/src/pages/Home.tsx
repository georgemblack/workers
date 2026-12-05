import { Badge, Button, Empty, Text } from "@cloudflare/kumo";
import { TrendDownIcon, UsersIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link as RouterLink } from "@tanstack/react-router";
import { useState } from "react";
import type { Dashboard, MarketEventSummary } from "../../../src/shared/api";
import { formatShares } from "../../../src/shared/trade";
import { api, keys } from "../api";
import { PriceChart } from "../components/PriceChart";
import { Card, ConfirmDialog, Loading, PageHeader, Stat, toasts } from "../components/shared";
import { change, day, percent, price, tokens, weekdayWhen } from "../format";

export function Home() {
  const { data, error } = useQuery({ queryKey: keys.dashboard, queryFn: api.dashboard });
  return (
    <>
      <PageHeader title="Black Market" />
      {data ? (
        <>
          <MarketCard market={data.market} />
          <KidsCard data={data} />
          <PayrollCard data={data} />
        </>
      ) : (
        <Loading error={error} />
      )}
    </>
  );
}

function MarketCard({ market }: { market: Dashboard["market"] }) {
  const dayChange = change(market.price, market.day_ago);
  const weekChange = change(market.price, market.week_ago);
  return (
    <Card
      title="Market"
      action={
        <RouterLink to="/more/market" className="text-sm text-kumo-link">
          Controls
        </RouterLink>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Share price" value={price(market.price)} />
        <Stat label="Today" value={dayChange ?? "–"} />
        <Stat label="This week" value={weekChange ?? "–"} />
      </div>
      {market.active_event && (
        <EventBanner
          event={market.active_event}
          trend={market.trend}
          price={market.price}
          now={market.priced_at}
        />
      )}
      <PriceChart />
    </Card>
  );
}

// A length of time in whole days, at least 1.
function days(ms: number): number {
  return Math.max(1, Math.round(ms / (24 * 60 * 60 * 1000)));
}

// Shown while a downturn is running. Only you see this; the kids just see the price.
function EventBanner({
  event,
  trend,
  price: current,
  now,
}: {
  event: MarketEventSummary;
  trend: number;
  price: number;
  // When the latest price was set; close enough to "now" for counting days.
  now: number;
}) {
  const elapsed = days(now - event.started_at);
  const total = days(event.ends_at - event.started_at);
  return (
    <div className="flex items-start gap-3 rounded-lg bg-kumo-recessed p-3 text-sm">
      <TrendDownIcon size={20} className="mt-0.5 shrink-0 text-kumo-warning" />
      <div className="grid gap-0.5">
        <span className="font-medium">
          Downturn, day {elapsed} of about {total}
        </span>
        <span className="text-kumo-subtle">
          Bottoming out around {percent(event.depth, 0)} below trend; now{" "}
          {percent(1 - current / trend, 0)} below. Recovers by {day(event.ends_at)}.
        </span>
      </div>
    </div>
  );
}

function KidsCard({ data }: { data: Dashboard }) {
  if (data.kids.length === 0) {
    return (
      <Card title="Kids">
        <Empty
          icon={<UsersIcon size={32} />}
          title="Add your kids"
          description="Each kid gets an account with tokens and shares."
          contents={
            <RouterLink to="/more/kids" className="text-kumo-link">
              Add a kid
            </RouterLink>
          }
        />
      </Card>
    );
  }
  return (
    <Card title="Kids">
      <ul className="grid gap-3">
        {data.kids.map((kid) => (
          <li key={kid.id}>
            <RouterLink
              to="/more/kids/$kidId"
              params={{ kidId: String(kid.id) }}
              className="grid gap-2 rounded-lg p-1 hover:bg-kumo-tint"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{kid.name}</span>
                <span className="tabular font-semibold">{tokens(kid.net_worth)}</span>
              </div>
              <div className="tabular grid grid-cols-2 gap-3 text-sm text-kumo-subtle">
                <span>Cash: {kid.cash.toLocaleString()}</span>
                <span>
                  Invested: {kid.invested.toLocaleString()}
                  {kid.micro_shares > 0 && ` (${formatShares(kid.micro_shares)} sh)`}
                </span>
              </div>
            </RouterLink>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function PayrollCard({ data }: { data: Dashboard }) {
  const [confirming, setConfirming] = useState(false);
  const pending = data.payroll.pending;
  const byKid = new Map(pending.map((p) => [p.kid_id, p]));
  const allowances = data.kids.reduce((sum, kid) => sum + kid.allowance, 0);

  return (
    <Card
      title="Payroll"
      action={
        <Button size="sm" onClick={() => setConfirming(true)} disabled={data.kids.length === 0}>
          Pay now
        </Button>
      }
    >
      <Stat label="Next payday" value={weekdayWhen(data.payroll.next_payday)} />
      {data.kids.length > 0 && (
        <div className="grid gap-1 text-sm">
          <Text variant="secondary" size="sm">
            Queued for this paycheck (before tax)
          </Text>
          {data.kids.map((kid) => {
            const chores = byKid.get(kid.id);
            return (
              <div key={kid.id} className="tabular flex justify-between gap-3">
                <span>{kid.name}</span>
                <span>
                  {kid.allowance} allowance
                  {chores && (
                    <>
                      {" + "}
                      {chores.tokens} from {chores.count} {chores.count === 1 ? "chore" : "chores"}
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title="Pay everyone now?"
        description={
          <>
            This pays the paychecks due {weekdayWhen(data.payroll.next_payday)} early:{" "}
            {tokens(allowances)} in allowance plus any logged chores, minus tax. Nobody is paid
            again that day.
          </>
        }
        confirmLabel="Pay now"
        onConfirm={async () => {
          const result = await api.payNow();
          toasts.add({
            title: "Paid",
            description:
              result.paychecks.map((p) => `${p.name}: ${p.net}`).join(", ") ||
              "Nobody had anything to be paid.",
            variant: "success",
          });
        }}
        onClose={() => setConfirming(false)}
      />
      {pending.length === 0 && allowances === 0 && (
        <Badge variant="neutral">No allowances set yet</Badge>
      )}
    </Card>
  );
}
