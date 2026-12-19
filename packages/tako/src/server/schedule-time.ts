import type { Frequency } from "../shared/rpc-contract.js";

function atTime(base: Date, time: string): Date {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  const date = new Date(base);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

/** `after` より後で、頻度が示す最初の時刻。日と曜日は、tako を動かしている機械の時刻で数える。 */
export function nextRunAfter(frequency: Frequency, after: Date): Date {
  switch (frequency.kind) {
    case "interval":
      return new Date(after.getTime() + frequency.minutes * 60_000);
    case "daily": {
      const today = atTime(after, frequency.time);
      if (today > after) return today;
      today.setDate(today.getDate() + 1);
      return today;
    }
    case "weekly": {
      const candidate = atTime(after, frequency.time);
      const days = (frequency.day - candidate.getDay() + 7) % 7;
      candidate.setDate(candidate.getDate() + days);
      if (candidate <= after) candidate.setDate(candidate.getDate() + 7);
      return candidate;
    }
  }
}
