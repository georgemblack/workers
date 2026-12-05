import { Button, Input, Tabs, Text } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatShares, quoteTrade } from "../../../src/shared/trade";
import type { TradeSide } from "../../../src/shared/trade";
import { api, keys } from "../api";
import {
  Card,
  ConfirmDialog,
  KidSelect,
  Loading,
  PageHeader,
  Stat,
  toasts,
} from "../components/shared";
import { decimal, price as formatPrice, tokens } from "../format";

type Unit = "tokens" | "shares";

const SIDES = [
  { value: "buy", label: "Buy" },
  { value: "sell", label: "Sell" },
];
const UNITS = [
  { value: "tokens", label: "Tokens" },
  { value: "shares", label: "Shares" },
];

export function Trade() {
  const kids = useQuery({ queryKey: keys.kids, queryFn: api.kids });
  const [kidId, setKidId] = useState<number | null>(null);
  const [side, setSide] = useState<TradeSide>("buy");
  const [unit, setUnit] = useState<Unit>("tokens");
  const [amount, setAmount] = useState("");
  // Set when "Sell all" is pressed, until the amount is edited again.
  const [sellAll, setSellAll] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (!kids.data) {
    return (
      <>
        <PageHeader title="Trade" />
        <Loading error={kids.error} />
      </>
    );
  }
  const price = kids.data.price;
  const kid = kids.data.kids.find((k) => k.id === kidId) ?? null;
  const value = decimal(amount);
  const order = { side, unit: sellAll ? ("all" as const) : unit, amount: value ?? 0 };

  // The same math the server uses, so the preview matches what happens.
  const quote =
    kid && (value !== null || sellAll)
      ? quoteTrade({ ...order, price, holdingMicro: kid.micro_shares, cash: kid.cash })
      : null;

  return (
    <>
      <PageHeader title="Trade" />
      <Card title="Black Market">
        <Stat label="Share price" value={formatPrice(price)} />
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!quote || "error" in quote) {
              toasts.add({
                title: quote ? quote.error : "Choose a kid and an amount",
                variant: "error",
              });
              return;
            }
            setConfirming(true);
          }}
        >
          <KidSelect kids={kids.data.kids} value={kidId} onChange={setKidId} />
          {kid && (
            <div className="tabular grid grid-cols-2 gap-3 text-sm">
              <span>Cash: {tokens(kid.cash)}</span>
              <span>
                Shares: {formatShares(kid.micro_shares)} (worth {kid.invested})
              </span>
            </div>
          )}
          <Tabs
            tabs={SIDES}
            value={side}
            onValueChange={(next) => {
              setSide(next === "sell" ? "sell" : "buy");
              setSellAll(false);
            }}
          />
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input
                className="w-full"
                label={
                  unit === "tokens"
                    ? side === "buy"
                      ? "Tokens to spend"
                      : "Tokens to receive"
                    : "Shares"
                }
                inputMode="decimal"
                value={sellAll ? "All" : amount}
                onChange={(e) => {
                  setSellAll(false);
                  setAmount(e.target.value);
                }}
                placeholder={unit === "tokens" ? "50" : "2.5"}
              />
            </div>
            <Tabs
              size="sm"
              tabs={UNITS}
              value={unit}
              onValueChange={(next) => setUnit(next === "shares" ? "shares" : "tokens")}
            />
          </div>
          {side === "sell" && kid && kid.micro_shares > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setSellAll(true)}>
              Sell all {formatShares(kid.micro_shares)} shares
            </Button>
          )}
          {quote && (
            <Text variant={"error" in quote ? "error" : "secondary"}>
              {"error" in quote
                ? quote.error
                : side === "buy"
                  ? `${tokens(quote.tokens)} buys ${formatShares(quote.microShares)} shares at ${formatPrice(price)}.`
                  : `${formatShares(quote.microShares)} shares sell for ${tokens(quote.tokens)} at ${formatPrice(price)}.`}
            </Text>
          )}
          <Button type="submit" variant="primary">
            Review
          </Button>
        </form>
      </Card>
      {kid && quote && !("error" in quote) && (
        <ConfirmDialog
          open={confirming}
          title={side === "buy" ? `Buy shares for ${kid.name}?` : `Sell shares for ${kid.name}?`}
          description={
            side === "buy"
              ? `Spend ${tokens(quote.tokens)} on ${formatShares(quote.microShares)} shares at ${formatPrice(price)} each.`
              : `Sell ${formatShares(quote.microShares)} shares at ${formatPrice(price)} each for ${tokens(quote.tokens)}.`
          }
          confirmLabel={side === "buy" ? "Buy" : "Sell"}
          onConfirm={async () => {
            const result = await api.trade(kid.id, { ...order, price });
            toasts.add({
              title: side === "buy" ? "Bought" : "Sold",
              description: `${kid.name}: ${formatShares(result.microShares)} shares for ${tokens(result.tokens)}`,
              variant: "success",
            });
            setAmount("");
            setSellAll(false);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}
