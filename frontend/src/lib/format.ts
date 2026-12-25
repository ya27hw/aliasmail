import type { ClockStyle, DateStyle } from "../api/types";

export type DateOptions = { dateStyle: DateStyle; clock: ClockStyle };

const DEFAULT_OPTIONS: DateOptions = { dateStyle: "relative", clock: "system" };

// The clock setting as the browser's formatter takes it. System leaves the choice to the operating system.
function hour12(clock: ClockStyle): boolean | undefined {
  if (clock === "system") return undefined;
  return clock === "12";
}

// The full date and time, as the reader shows a message.
export function formatTime(iso: string, clock: ClockStyle = "system"): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", hour12: hour12(clock) });
}

// Short form for the message list. Relative: the time for today, the weekday for this week, the date for older mail.
// Full: the date and the time, every time.
export function formatListTime(iso: string, options: DateOptions = DEFAULT_OPTIONS): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const clock = hour12(options.clock);
  if (options.dateStyle === "full") {
    return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", hour12: clock });
  }
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: clock });
  }
  const days = (now.getTime() - date.getTime()) / 86_400_000;
  if (days >= 0 && days < 6) return date.toLocaleDateString(undefined, { weekday: "short" });
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

// A size in bytes, as a person reads it: bytes, then KB, MB, GB and TB, with one decimal below ten.
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
