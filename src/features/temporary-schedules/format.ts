import { parseLocalDate } from "@/lib/date";

const intlLocale = (locale: string) => (locale === "en" ? "en-US" : "id-ID");

/** "Sen, 7 Des" */
export function formatShortDate(date: string, locale: string): string {
  return parseLocalDate(date).toLocaleDateString(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** "7 Des 2026" */
export function formatLongDate(date: string, locale: string): string {
  return parseLocalDate(date).toLocaleDateString(intlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatPeriod(dateFrom: string, dateTo: string, locale: string): string {
  return dateFrom === dateTo
    ? formatLongDate(dateFrom, locale)
    : `${formatLongDate(dateFrom, locale)} – ${formatLongDate(dateTo, locale)}`;
}

export function formatTimeRange(startTime: string, endTime: string): string {
  return `${startTime}–${endTime}`;
}

/** The first `max` dates, and how many more there are. */
export function formatDateList(dates: string[], locale: string, max = 3): { shown: string; more: number } {
  return {
    shown: dates
      .slice(0, max)
      .map((d) => formatShortDate(d, locale))
      .join("; "),
    more: Math.max(0, dates.length - max),
  };
}
