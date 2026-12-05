import { Button, Input, Select, Text } from "@cloudflare/kumo";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { SettingsResponse } from "../../../src/shared/api";
import { bracketError, computeTax } from "../../../src/shared/tax";
import type { TaxBracket } from "../../../src/shared/tax";
import { api, keys } from "../api";
import { Card, Loading, PageHeader, errorMessage, toasts } from "../components/shared";
import { WEEKDAYS, decimal, minuteToTime, timeToMinute, weekdayWhen, wholeNumber } from "../format";

export function PayrollSettings() {
  const { data, error } = useQuery({ queryKey: keys.settings, queryFn: api.settings });
  return (
    <>
      <PageHeader title="Payroll settings" back={{ to: "/more", label: "More" }} />
      {data ? (
        <SettingsForm key={JSON.stringify(data)} settings={data} />
      ) : (
        <Loading error={error} />
      )}
    </>
  );
}

interface BracketRow {
  floor: string;
  rate: string;
}

function SettingsForm({ settings }: { settings: SettingsResponse }) {
  const [frequency, setFrequency] = useState(settings.pay_frequency);
  const [weekday, setWeekday] = useState(settings.pay_weekday);
  const [time, setTime] = useState(minuteToTime(settings.pay_minute));
  const [rows, setRows] = useState<Array<BracketRow>>(
    settings.tax_brackets.map((b) => ({ floor: String(b.floor), rate: String(b.rate) })),
  );
  const [example, setExample] = useState("60");
  const [busy, setBusy] = useState(false);

  const brackets: Array<TaxBracket> | null = rows.every(
    (r) => wholeNumber(r.floor) !== null && decimal(r.rate) !== null,
  )
    ? rows.map((r) => ({ floor: wholeNumber(r.floor) ?? 0, rate: decimal(r.rate) ?? 0 }))
    : null;
  const problem = brackets ? bracketError(brackets) : "Fill in every bracket with numbers.";
  const examplePay = wholeNumber(example);
  const exampleTax =
    brackets && !problem && examplePay !== null && examplePay >= 0
      ? computeTax(examplePay, brackets)
      : null;

  function updateRow(i: number, change: Partial<BracketRow>) {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  }

  async function save() {
    const minute = timeToMinute(time);
    if (minute === null) {
      toasts.add({ title: "Enter a pay time like 17:00", variant: "error" });
      return;
    }
    if (!brackets || problem) {
      toasts.add({ title: problem ?? "Check the tax brackets", variant: "error" });
      return;
    }
    setBusy(true);
    try {
      await api.updateSettings({
        pay_frequency: frequency,
        pay_weekday: weekday,
        pay_minute: minute,
        tax_brackets: brackets,
      });
      toasts.add({ title: "Payroll settings saved", variant: "success" });
    } catch (error) {
      toasts.add({ title: "Couldn't save", description: errorMessage(error), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Card title="Schedule">
        <Text variant="secondary" size="sm">
          Next payday: {weekdayWhen(settings.next_payday)} (Central time).
        </Text>
        <Select
          label="How often"
          hideLabel={false}
          className="w-full"
          value={frequency}
          onValueChange={(next) => setFrequency(next === "biweekly" ? "biweekly" : "weekly")}
          items={{ weekly: "Every week", biweekly: "Every two weeks" }}
        />
        <Select
          label="Day"
          hideLabel={false}
          className="w-full"
          value={String(weekday)}
          onValueChange={(next) => next && setWeekday(Number(next))}
          items={Object.fromEntries(WEEKDAYS.map((name, i) => [String(i + 1), name]))}
        />
        <Input
          label="Time (Central)"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
        />
      </Card>

      <Card
        title="Tax brackets"
        action={
          <Button
            size="sm"
            variant="ghost"
            icon={PlusIcon}
            onClick={() => {
              const last = rows.at(-1);
              const floor = (wholeNumber(last?.floor ?? "0") ?? 0) + 50;
              setRows([...rows, { floor: String(floor), rate: last?.rate ?? "0" }]);
            }}
          >
            Add
          </Button>
        }
      >
        <Text variant="secondary" size="sm">
          Each bracket taxes only the part of a paycheck above where it starts. Tax is rounded down.
        </Text>
        {rows.map((row, i) => (
          <div key={i} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input
                className="w-full"
                label={i === 0 ? "From (tokens)" : "Over (tokens)"}
                inputMode="numeric"
                value={row.floor}
                disabled={i === 0}
                onChange={(e) => updateRow(i, { floor: e.target.value })}
              />
            </div>
            <div className="min-w-0 flex-1">
              <Input
                className="w-full"
                label="Rate (%)"
                inputMode="decimal"
                value={row.rate}
                onChange={(e) => updateRow(i, { rate: e.target.value })}
              />
            </div>
            <Button
              variant="ghost"
              shape="square"
              aria-label="Remove bracket"
              disabled={i === 0}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              <TrashIcon size={16} />
            </Button>
          </div>
        ))}
        {problem && <Text variant="error">{problem}</Text>}
        <div className="grid gap-2 rounded-lg bg-kumo-recessed p-3">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input
                className="w-full"
                label="Try a paycheck of"
                inputMode="numeric"
                value={example}
                onChange={(e) => setExample(e.target.value)}
              />
            </div>
          </div>
          {exampleTax && (
            <div className="tabular grid gap-0.5 text-sm">
              {exampleTax.lines.map((l) => (
                <div key={l.position} className="flex justify-between text-kumo-subtle">
                  <span>
                    {l.rate}% on {l.taxed}
                  </span>
                  <span>{l.tax}</span>
                </div>
              ))}
              <div className="flex justify-between font-semibold">
                <span>Tax {exampleTax.tax}, take home</span>
                <span>{(examplePay ?? 0) - exampleTax.tax}</span>
              </div>
            </div>
          )}
        </div>
      </Card>

      <Button type="submit" variant="primary" loading={busy}>
        Save payroll settings
      </Button>
    </form>
  );
}
