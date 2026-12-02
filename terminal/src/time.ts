// All display values are shown in US Central time regardless of where the
// event's original timezone offset came from.
const CENTRAL_TIME_ZONE = "America/Chicago";

// The calendar day a moment falls on in Central time.
function centralDay(ms: number): Temporal.PlainDate {
  return Temporal.Instant.fromEpochMilliseconds(ms)
    .toZonedDateTimeISO(CENTRAL_TIME_ZONE)
    .toPlainDate();
}

// "Today" when the moment is on the current Central day, otherwise the weekday
// name (e.g. "Monday").
export function centralStartDay(ms: number, now: number = Date.now()): string {
  const day = centralDay(ms);
  if (day.equals(centralDay(now))) {
    return "Today";
  }
  return day.toLocaleString("en-US", { weekday: "long" });
}

// A 12-hour clock time in Central, formatted for display: minutes are dropped
// when the time is on the hour, so noon reads "12 PM" and 3:30am "3:30 AM".
export function centralStartTime(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CENTRAL_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(ms);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = part("hour");
  const minute = part("minute");
  const period = part("dayPeriod");
  return minute === "00" ? `${hour} ${period}` : `${hour}:${minute} ${period}`;
}
