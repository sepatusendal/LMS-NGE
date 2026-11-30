"use client";

import { useLocale, useTranslations } from "next-intl";
import { RotateCcw, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatDateList, formatShortDate, formatTimeRange } from "./format";
import type { ConflictGroup, DraftSession, TimeProblem } from "./planning";
import type { SessionTime } from "./schema";

export const classCardId = (classId: string) => `temporary-schedule-class-${classId}`;

export interface ConflictAction {
  label: string;
  run: () => void;
}

/** One selected class in the form: who teaches it for this period, and one line
 * per weekday with its own time and whatever clashes with it. */
export function ClassScheduleCard({
  classId,
  className,
  schoolName,
  sessions,
  conflicts,
  timeProblems,
  hasPeriod,
  dayLabel,
  classNameById,
  teacherNameById,
  substituteId,
  substituteOptions,
  makeUpDayOptions,
  conflictAction,
  onSubstituteChange,
  onTimeChange,
  onResetTime,
  onIncludedChange,
  onAddMakeUpDay,
  onRemoveMakeUpDay,
  onRemove,
}: {
  classId: string;
  className: string;
  schoolName: string;
  sessions: DraftSession[];
  conflicts: Map<string, ConflictGroup[]>;
  timeProblems: Map<string, TimeProblem>;
  /** False until the period is valid, when there are no dates to plan. */
  hasPeriod: boolean;
  dayLabel: Record<string, string>;
  classNameById: Map<string, string>;
  teacherNameById: Map<string, string>;
  substituteId: string;
  substituteOptions: { id: string; name: string }[];
  makeUpDayOptions: number[];
  conflictAction: (group: ConflictGroup) => ConflictAction | null;
  onSubstituteChange: (teacherId: string) => void;
  onTimeChange: (key: string, time: SessionTime) => void;
  onResetTime: (key: string) => void;
  onIncludedChange: (key: string, included: boolean) => void;
  onAddMakeUpDay: (dayOfWeek: number) => void;
  onRemoveMakeUpDay: (dayOfWeek: number) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("admin.temporarySchedules");
  const locale = useLocale();
  const hasConflict = sessions.some((s) => conflicts.has(s.key));

  function describe(group: ConflictGroup): string {
    const { conflict } = group;
    if (conflict.kind === "duplicate") return t("conflict.duplicate");
    return t(`conflict.${conflict.other.source}`, {
      teacher: teacherNameById.get(conflict.teacherId) ?? "-",
      class: classNameById.get(conflict.other.classId) ?? "-",
      time: formatTimeRange(conflict.other.startTime, conflict.other.endTime),
    });
  }

  return (
    <section
      id={classCardId(classId)}
      aria-label={className}
      className={cn("scroll-mt-4 rounded-lg border", hasConflict && "border-destructive/60")}
    >
      <header className="bg-muted/40 flex flex-wrap items-center gap-2 rounded-t-lg border-b px-3 py-2">
        {/* The basis makes the teacher picker wrap before the name is cut off. */}
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate font-medium">{className}</p>
          <p className="text-muted-foreground truncate text-xs">{schoolName}</p>
        </div>
        <select
          className="border-input bg-background h-8 max-w-52 rounded-lg border px-2 text-xs"
          aria-label={t("substituteFor", { class: className })}
          value={substituteId}
          onChange={(e) => onSubstituteChange(e.target.value)}
        >
          <option value="">{t("originalTeacherOption")}</option>
          {substituteOptions.map((teacher) => (
            <option key={teacher.id} value={teacher.id}>
              {t("substituteOption", { name: teacher.name })}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("removeClass", { class: className })}
          title={t("removeClass", { class: className })}
          onClick={onRemove}
        >
          <X />
        </Button>
      </header>

      {sessions.length === 0 && (
        <p className="px-3 py-2 text-xs text-amber-600 dark:text-amber-500">
          {hasPeriod ? t("noMeetings") : t("fillPeriodFirst")}
        </p>
      )}

      <ul className="divide-y">
        {sessions.map((session) => {
          const day = dayLabel[String(session.dayOfWeek)];
          const problem = timeProblems.get(session.key);
          const groups = conflicts.get(session.key) ?? [];
          const teacher = session.weekly ? (teacherNameById.get(session.weekly.teacherId) ?? "-") : null;
          return (
            <li key={session.key} className="space-y-1.5 px-3 py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <label className="flex min-w-0 flex-1 basis-52 items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-primary size-4 shrink-0 disabled:opacity-40"
                    checked={session.included}
                    disabled={session.isExtra}
                    aria-label={t("changeDay", { class: className, day })}
                    onChange={(e) => onIncludedChange(session.key, e.target.checked)}
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{day}</span>
                      {session.isExtra && <Badge variant="outline">{t("makeUpBadge")}</Badge>}
                      <span
                        className="text-muted-foreground text-xs"
                        title={session.dates.map((d) => formatShortDate(d, locale)).join("; ")}
                      >
                        {t("dateCount", { count: session.dates.length })}
                      </span>
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {session.weekly
                        ? t("usually", {
                            time: formatTimeRange(session.weekly.startTime, session.weekly.endTime),
                            teacher: teacher ?? "-",
                          })
                        : t("noRegularTime")}
                    </span>
                  </span>
                </label>

                {session.included ? (
                  <div className="flex items-center gap-1">
                    <Input
                      type="time"
                      className={cn("h-8 w-28", session.isCustomTime && "border-primary/60")}
                      aria-label={t("startTimeFor", { class: className, day })}
                      aria-invalid={problem === "endNotAfterStart" || groups.length > 0}
                      value={session.startTime}
                      onChange={(e) =>
                        onTimeChange(session.key, { startTime: e.target.value, endTime: session.endTime })
                      }
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="time"
                      className={cn("h-8 w-28", session.isCustomTime && "border-primary/60")}
                      aria-label={t("endTimeFor", { class: className, day })}
                      aria-invalid={problem === "endNotAfterStart" || groups.length > 0}
                      value={session.endTime}
                      onChange={(e) =>
                        onTimeChange(session.key, { startTime: session.startTime, endTime: e.target.value })
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className={cn(!session.isCustomTime && "invisible")}
                      aria-label={t("useSharedTime", { class: className, day })}
                      title={t("useSharedTime", { class: className, day })}
                      onClick={() => onResetTime(session.key)}
                    >
                      <RotateCcw />
                    </Button>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">{t("keepsNormalSchedule")}</p>
                )}

                {session.isExtra && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("removeMakeUpDay", { class: className, day })}
                    title={t("removeMakeUpDay", { class: className, day })}
                    onClick={() => onRemoveMakeUpDay(session.dayOfWeek)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>

              {session.included && hasPeriod && session.dates.length === 0 && (
                <p className="pl-6 text-xs text-amber-600 dark:text-amber-500">{t("makeUpNoDate")}</p>
              )}
              {problem === "endNotAfterStart" && (
                <p className="text-destructive pl-6 text-xs">{t("endNotAfterStart")}</p>
              )}
              {groups.map((group) => {
                const action = conflictAction(group);
                const dates = formatDateList(group.dates, locale);
                return (
                  <div
                    key={group.id}
                    role="alert"
                    className="bg-destructive/10 text-destructive ml-6 flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 text-xs"
                  >
                    <p className="min-w-0 flex-1 basis-56">
                      {describe(group)}
                      <span className="block opacity-80">
                        {dates.shown}
                        {dates.more > 0 && ` ${t("conflict.moreDates", { count: dates.more })}`}
                      </span>
                    </p>
                    {action && (
                      <Button type="button" size="sm" variant="outline" onClick={action.run}>
                        {action.label}
                      </Button>
                    )}
                  </div>
                );
              })}
            </li>
          );
        })}
      </ul>

      {hasPeriod && makeUpDayOptions.length > 0 && (
        <div className="border-t px-3 py-1.5">
          <select
            className="text-muted-foreground hover:text-foreground cursor-pointer bg-transparent text-xs"
            aria-label={t("addMakeUpDayFor", { class: className })}
            value=""
            onChange={(e) => e.target.value !== "" && onAddMakeUpDay(Number(e.target.value))}
          >
            <option value="">{t("addMakeUpDay")}</option>
            {makeUpDayOptions.map((d) => (
              <option key={d} value={d}>
                {dayLabel[String(d)]}
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}
