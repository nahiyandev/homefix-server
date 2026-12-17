const TIME_12H_REGEX = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i;
const TIME_24H_REGEX = /^(\d{1,2}):(\d{2})$/;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export const parseTimeToMinutes = (raw: string): number | null => {
  const trimmed = raw.trim();

  const match12 = TIME_12H_REGEX.exec(trimmed);
  if (match12) {
    const hours = Number.parseInt(match12[1], 10);
    const minutes = Number.parseInt(match12[2], 10);
    const period = match12[3].toUpperCase();

    if (hours < 1 || hours > 12 || minutes < 0 || minutes > 59) {
      return null;
    }

    let h24 = hours % 12;
    if (period === "PM") {
      h24 += 12;
    }

    return h24 * 60 + minutes;
  }

  const match24 = TIME_24H_REGEX.exec(trimmed);
  if (match24) {
    const hours = Number.parseInt(match24[1], 10);
    const minutes = Number.parseInt(match24[2], 10);

    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
      return null;
    }

    return hours * 60 + minutes;
  }

  return null;
};

export const formatMinutesTo12Hour = (totalMinutes: number): string => {
  const h24 = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;

  return `${String(h12).padStart(2, "0")}:${String(minutes).padStart(2, "0")} ${period}`;
};

export const normalizeDateToUtcMidnight = (raw: unknown): Date | null => {
  if (typeof raw !== "string" && !(raw instanceof Date)) {
    return null;
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const match = DATE_ONLY_REGEX.exec(trimmed);
    if (match) {
      const year = Number.parseInt(match[1], 10);
      const month = Number.parseInt(match[2], 10) - 1;
      const day = Number.parseInt(match[3], 10);
      const dt = new Date(Date.UTC(year, month, day, 0, 0, 0, 0));
      if (
        dt.getUTCFullYear() !== year ||
        dt.getUTCMonth() !== month ||
        dt.getUTCDate() !== day
      ) {
        return null;
      }
      return dt;
    }
  }

  const parsed = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return new Date(
    Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
};

export const getTodayUtcMidnight = (): Date => {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
};

export const getUtcDayRange = (dayUtc: Date): { start: Date; end: Date } => {
  const start = new Date(
    Date.UTC(
      dayUtc.getUTCFullYear(),
      dayUtc.getUTCMonth(),
      dayUtc.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
};

export const timesOverlap = (
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean => {
  return startA < endB && startB < endA;
};
