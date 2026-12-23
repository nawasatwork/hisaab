/**
 * Expense dates are calendar days ("2026-12-20"), not instants. Parsing one
 * with `new Date("2026-12-20")` would read it as UTC midnight and show the
 * previous day west of Greenwich, so these helpers never go through UTC.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** Today in the viewer's own timezone, as YYYY-MM-DD. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const dayFormat = new Intl.DateTimeFormat("en-PK", { day: "numeric", month: "short" });
const dayYearFormat = new Intl.DateTimeFormat("en-PK", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "20 Dec", or "20 Dec 2025" when it isn't this year. */
export function formatDay(day: string, now = new Date()): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  return (y === now.getFullYear() ? dayFormat : dayYearFormat).format(date);
}
