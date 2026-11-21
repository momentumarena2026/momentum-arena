/**
 * IST (Asia/Kolkata) timezone helpers — port of web's lib/ist-date.ts.
 *
 * All booking logic must use IST, not the device UTC time, because the venue
 * operates in Indian Standard Time (UTC+5:30). Keeping the function shapes
 * identical to the web means the mobile date-picker renders the same 30-day
 * strip with the same "Today"/weekend/weekday treatment.
 */

const IST_TZ = "Asia/Kolkata";

/** Get the current date string in IST as "YYYY-MM-DD". */
export function getTodayIST(): string {
  // "en-CA" formats dates as YYYY-MM-DD regardless of device locale.
  return new Date().toLocaleDateString("en-CA", { timeZone: IST_TZ });
}

/**
 * The IST calendar day an instant falls on, as "YYYY-MM-DD".
 *
 * Use this instead of `iso.slice(0, 10)` on anything that came from the
 * server. A validity window stored as IST day boundaries puts its START
 * at 18:30 UTC on the PREVIOUS day, so slicing the ISO string reports
 * the wrong date — and because the admin screens feed that string
 * straight back on save, each edit would walk the window a day earlier.
 */
export function istDateKeyOf(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString("en-CA", { timeZone: IST_TZ });
}

/** Get the current hour (0-23) in IST. */
export function getCurrentHourIST(): number {
  return parseInt(
    new Date().toLocaleString("en-US", {
      timeZone: IST_TZ,
      hour: "numeric",
      hour12: false,
    }),
    10
  );
}

/** Minutes since midnight, IST. The hour alone rounds a deadline down. */
export function getCurrentMinutesIST(): number {
  const parts = new Date()
    .toLocaleTimeString("en-GB", { timeZone: IST_TZ, hour: "2-digit", minute: "2-digit", hour12: false })
    .split(":");
  return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
}

/**
 * Generate an array of "YYYY-MM-DD" date strings starting from today in IST.
 * Powers the horizontally-scrollable date picker.
 */
export function getUpcomingDatesIST(count: number): string[] {
  const dates: string[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getTime() + i * 86400000);
    dates.push(d.toLocaleDateString("en-CA", { timeZone: IST_TZ }));
  }
  return dates;
}

/**
 * The last `count` IST days, today first, as "YYYY-MM-DD".
 *
 * Powers the "received on" chips when recording money that arrived
 * before it was entered. There is no web counterpart because the web
 * forms use a native <input type="date">; the app has no date picker
 * without a native module, and a module would wait for a store build —
 * chips ship over the air.
 */
export function getRecentDatesIST(count: number): string[] {
  const dates: string[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getTime() - i * 86400000);
    dates.push(d.toLocaleDateString("en-CA", { timeZone: IST_TZ }));
  }
  return dates;
}

/**
 * Short chip label for one of those days: "Today", "Yesterday", else
 * "16 Nov".
 */
export function shortDayLabelIST(dateStr: string): string {
  const recent = getRecentDatesIST(2);
  if (dateStr === recent[0]) return "Today";
  if (dateStr === recent[1]) return "Yesterday";
  // UTC noon, not local noon: 12:00Z is 17:30 IST on the same day from
  // any device timezone, where local noon on a phone set far enough west
  // lands on the next IST day and labels the chip a day late.
  const d = new Date(dateStr + "T12:00:00Z");
  return `${d.toLocaleDateString("en-US", { timeZone: IST_TZ, day: "numeric" })} ${d.toLocaleDateString("en-US", { timeZone: IST_TZ, month: "short" })}`;
}

/**
 * Format a "YYYY-MM-DD" string into display parts in IST.
 * Mirrors web's formatDateIST exactly.
 */
export function formatDateIST(dateStr: string): {
  dayName: string;
  date: number;
  month: string;
  isWeekend: boolean;
  isToday: boolean;
  value: string;
} {
  // Parse as local noon to avoid timezone-boundary date-shift.
  const d = new Date(dateStr + "T12:00:00");

  const day = d.toLocaleDateString("en-US", {
    timeZone: IST_TZ,
    weekday: "short",
  });
  const dateNum = parseInt(
    d.toLocaleDateString("en-US", { timeZone: IST_TZ, day: "numeric" }),
    10
  );
  const monthStr = d.toLocaleDateString("en-US", {
    timeZone: IST_TZ,
    month: "short",
  });
  const weekday = d.toLocaleDateString("en-US", {
    timeZone: IST_TZ,
    weekday: "long",
  });

  const isWeekend = weekday === "Sunday" || weekday === "Saturday";

  return {
    dayName: day,
    date: dateNum,
    month: monthStr,
    isWeekend,
    isToday: dateStr === getTodayIST(),
    value: dateStr,
  };
}
