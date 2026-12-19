export interface DailyMetricPoint {
  date: string;
  appointments: number;
  revenue: number;
}

export interface DateCountRow {
  _id: string;
  count: number;
}

export interface DateAmountRow {
  _id: string;
  amount: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const getLastNDaysStartUtc = (days: number, now = new Date()): Date => {
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  return new Date(todayUtc.getTime() - (days - 1) * MS_PER_DAY);
};

export const buildLastNDaysSeries = (
  days: number,
  appointmentRows: DateCountRow[],
  revenueRows: DateAmountRow[],
  now = new Date()
): DailyMetricPoint[] => {
  const start = getLastNDaysStartUtc(days, now);
  const appointmentMap = new Map<string, number>();
  const revenueMap = new Map<string, number>();

  for (const row of appointmentRows) {
    if (typeof row._id === "string") {
      appointmentMap.set(row._id, row.count || 0);
    }
  }

  for (const row of revenueRows) {
    if (typeof row._id === "string") {
      revenueMap.set(row._id, row.amount || 0);
    }
  }

  const series: DailyMetricPoint[] = [];
  for (let i = 0; i < days; i += 1) {
    const dayDate = new Date(start.getTime() + i * MS_PER_DAY);
    const key = dayDate.toISOString().slice(0, 10);
    series.push({
      date: key,
      appointments: appointmentMap.get(key) ?? 0,
      revenue: revenueMap.get(key) ?? 0,
    });
  }

  return series;
};
