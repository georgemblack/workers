import { Badge, Button, Input, Text } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { MarketSummary } from "../../../src/shared/api";
import { api, keys } from "../api";
import { PriceChart } from "../components/PriceChart";
import { Card, ConfirmDialog, Loading, PageHeader, Stat, toasts } from "../components/shared";
import { day, decimal, percent, price as formatPrice, weekdayWhen } from "../format";

export function MarketControls() {
  const { data, error } = useQuery({ queryKey: keys.market, queryFn: api.market });
  return (
    <>
      <PageHeader title="Market controls" back={{ to: "/more", label: "More" }} />
      {data ? (
        <>
          <Card title="Now">
            <div className="grid grid-cols-2 gap-4">
              <Stat label="Share price" value={formatPrice(data.price)} />
              <Stat label="Hidden trend" value={formatPrice(data.trend)} />
            </div>
            <Text variant="secondary" size="sm">
              Next move around {weekdayWhen(data.next_tick_at)}. The market moves every 2 hours.
            </Text>
            <PriceChart />
          </Card>
          {/* Keyed on the saved values, so the form resets after saving. */}
          <SettingsCard key={JSON.stringify(data.settings)} market={data} />
          <SetPriceCard market={data} />
          <EventsCard market={data} />
        </>
      ) : (
        <Loading error={error} />
      )}
    </>
  );
}

function SettingsCard({ market }: { market: MarketSummary }) {
  const [rate, setRate] = useState(String(market.settings.monthly_rate));
  const [events, setEvents] = useState(String(market.settings.events_per_month));
  const [depth, setDepth] = useState(String(market.settings.event_depth));
  const [chop, setChop] = useState(String(market.settings.choppiness));
  const [busy, setBusy] = useState(false);

  async function save() {
    const settings = {
      monthly_rate: decimal(rate),
      events_per_month: decimal(events),
      event_depth: decimal(depth),
      choppiness: decimal(chop),
    };
    if (Object.values(settings).some((v) => v === null)) {
      toasts.add({ title: "Fill in every setting with a number", variant: "error" });
      return;
    }
    setBusy(true);
    try {
      await api.updateMarket({
        monthly_rate: settings.monthly_rate ?? 0,
        events_per_month: settings.events_per_month ?? 0,
        event_depth: settings.event_depth ?? 0,
        choppiness: settings.choppiness ?? 0,
      });
      toasts.add({ title: "Market settings saved", variant: "success" });
    } catch (error) {
      toasts.add({ title: "Couldn't save", description: String(error), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Behavior">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Input
          label="Monthly return (%)"
          description="Where the hidden trend line heads. Applies from now on."
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
        />
        <Input
          label="Downturns per month"
          description="On average. They start on their own, at random. 0 turns them off."
          inputMode="decimal"
          value={events}
          onChange={(e) => setEvents(e.target.value)}
        />
        <Input
          label="Typical downturn depth (%)"
          description="How far below the trend a downturn usually bottoms out. Each one varies."
          inputMode="decimal"
          value={depth}
          onChange={(e) => setDepth(e.target.value)}
        />
        <Input
          label="Choppiness (0–10)"
          description="How much the price wanders and jitters. 0 is a smooth line."
          inputMode="decimal"
          value={chop}
          onChange={(e) => setChop(e.target.value)}
        />
        <Button type="submit" variant="primary" loading={busy}>
          Save
        </Button>
      </form>
    </Card>
  );
}

function SetPriceCard({ market }: { market: MarketSummary }) {
  const [value, setValue] = useState("");
  const [confirming, setConfirming] = useState(false);
  const next = decimal(value);

  return (
    <Card title="Set the price">
      <Text variant="secondary" size="sm">
        The market carries on from the new price: the hidden trend restarts there, and any downturn
        in progress ends.
      </Text>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (next === null || next <= 0) {
            toasts.add({ title: "Enter a price above zero", variant: "error" });
            return;
          }
          setConfirming(true);
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            className="w-full"
            label="New price"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={formatPrice(market.price)}
          />
        </div>
        <Button type="submit">Set</Button>
      </form>
      <ConfirmDialog
        open={confirming}
        title="Set the share price?"
        description={`From ${formatPrice(market.price)} to ${formatPrice(next ?? 0)}. Everyone's investments change value right away.`}
        confirmLabel="Set price"
        onConfirm={async () => {
          await api.setPrice(next ?? 0);
          setValue("");
          toasts.add({ title: "Price set", variant: "success" });
        }}
        onClose={() => setConfirming(false)}
      />
    </Card>
  );
}

function EventsCard({ market }: { market: MarketSummary }) {
  return (
    <Card title="Downturns">
      {market.recent_events.length === 0 ? (
        <Text variant="secondary">None yet. They start on their own.</Text>
      ) : (
        <ul className="grid divide-y divide-kumo-hairline">
          {market.recent_events.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2">
              <span className="grid">
                <span>
                  {day(e.started_at)} – {day(e.ended_at ?? e.ends_at)}
                  {e.active && (
                    <Badge variant="warning" className="ml-2">
                      Now
                    </Badge>
                  )}
                  {e.ended_at !== null && (
                    <Badge variant="neutral" className="ml-2">
                      Cut short
                    </Badge>
                  )}
                </span>
                {e.active && (
                  <span className="text-xs text-kumo-subtle">
                    Currently {percent(e.current_dip, 0)} below trend
                  </span>
                )}
              </span>
              <span className="tabular text-sm">−{percent(e.depth, 0)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
