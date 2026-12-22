export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const month = (d: Date) => MONTHS[d.getUTCMonth()] ?? "";

/** Accepts "YYYY-MM-DD", "YYYY-MM-DD HH:mm" and "YYYY-MM-DDTHH:mm(:ss)". */
export function parseTimestamp(raw: string): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4] ?? 0);
  const mi = Number(m[5] ?? 0);
  const s = Number(m[6] ?? 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(t);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return t;
}

export const hourOf = (t: number) => new Date(t).getUTCHours();
export const isWeekend = (t: number) => {
  const d = new Date(t).getUTCDay();
  return d === 0 || d === 6;
};
export const dayStart = (t: number) => Math.floor(t / DAY) * DAY;
export const weekStart = (t: number) => {
  const d = dayStart(t);
  return d - ((new Date(d).getUTCDay() + 6) % 7) * DAY;
};
export const monthStart = (t: number) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

export function fmtDateTime(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCDate())} ${month(d)} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
export function fmtShort(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCDate())} ${month(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
export function fmtDay(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCDate())} ${month(d)}`;
}
export function fmtMonth(t: number): string {
  const d = new Date(t);
  return `${month(d)} ${d.getUTCFullYear()}`;
}
export function fmtCsv(t: number): string {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
export const fmtHour = (h: number) => `${pad(h)}:00`;

export function fmtNum(n: number, digits = 0): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export const fmtKwh = (n: number, digits = 0) => `${fmtNum(n, digits)} kWh`;
export const fmtPct = (n: number, digits = 1) => `${n > 0 ? "+" : ""}${fmtNum(n, digits)}%`;

export function fmtAgo(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
