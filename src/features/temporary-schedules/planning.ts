/** Pure rules for Jadwal Sementara: which meetings a form describes, and which
 * of them would double-book a teacher. No data access here (see queries.ts), so
 * the live preview in the form and the check made while saving are the same
 * code. */
import { dateRange } from "@/features/holidays/schema";
import { parseLocalDate } from "@/lib/date";
import { timeRangesOverlap } from "@/lib/schedule-conflict";
import { ALL_DAYS_OF_WEEK, type SessionTime, type TemporaryScheduleInput } from "./schema";

export interface PlanningClass {
  id: string;
  name: string;
  teacherId: string;
  isActive: boolean;
  scheduleDaysOfWeek: number[];
  slots: { dayOfWeek: number; startTime: string; endTime: string }[];
}

export interface PlanningOverride {
  classId: string;
  dayOfWeek: number;
  teacherId: string;
  startTime: string;
  endTime: string;
}

export interface WeeklySchedule {
  classes: PlanningClass[];
  overrides: PlanningOverride[];
}

export interface PlanningTemporaryRow {
  batchId: string;
  classId: string;
  date: string;
  startTime: string;
  endTime: string;
  teacherId: string | null;
}

/** Longest period one batch may cover. Also guards the date maths while a date
 * is still being typed ("0002-12-07" would otherwise expand to centuries). */
export const MAX_RANGE_DAYS = 366;

export type DateRangeError = "missingDates" | "endBeforeStart" | "rangeTooLong";

export function checkDateRange(dateFrom: string, dateTo: string): DateRangeError | null {
  if (!dateFrom || !dateTo || dateFrom < "2000" || dateTo < "2000") return "missingDates";
  if (dateTo < dateFrom) return "endBeforeStart";
  const days = (parseLocalDate(dateTo).getTime() - parseLocalDate(dateFrom).getTime()) / 86_400_000;
  return days > MAX_RANGE_DAYS ? "rangeTooLong" : null;
}

export function sessionKey(classId: string, dayOfWeek: number): string {
  return `${classId}:${dayOfWeek}`;
}

const dayOfDate = (date: string) => parseLocalDate(date).getDay();
const mondayFirst = (a: number, b: number) => ((a + 6) % 7) - ((b + 6) % 7);

/** Whether the class meets on this weekday in its normal weekly schedule —
 * the same rule the teacher's "today" list and the admin Status Board use. */
export function meetsWeeklyOn(
  cls: { id: string; scheduleDaysOfWeek: number[] },
  overrides: readonly { classId: string; dayOfWeek: number }[],
  dayOfWeek: number,
): boolean {
  return (
    cls.scheduleDaysOfWeek.includes(dayOfWeek) ||
    overrides.some((o) => o.classId === cls.id && o.dayOfWeek === dayOfWeek)
  );
}

export interface WeeklyMeeting extends SessionTime {
  teacherId: string;
}

/** The class's normal meeting on a weekday (a per-day override wins over the
 * class's own slot), or null when it has none. */
export function weeklyMeeting(
  cls: PlanningClass,
  overrides: readonly PlanningOverride[],
  dayOfWeek: number,
): WeeklyMeeting | null {
  if (!meetsWeeklyOn(cls, overrides, dayOfWeek)) return null;
  const override = overrides.find((o) => o.classId === cls.id && o.dayOfWeek === dayOfWeek);
  const time = override ?? cls.slots.find((s) => s.dayOfWeek === dayOfWeek);
  if (!time) return null;
  return { teacherId: override?.teacherId ?? cls.teacherId, startTime: time.startTime, endTime: time.endTime };
}

/** Who teaches the class on a weekday when nothing temporary says otherwise. */
export function usualTeacherId(
  cls: PlanningClass,
  overrides: readonly PlanningOverride[],
  dayOfWeek: number,
): string {
  return overrides.find((o) => o.classId === cls.id && o.dayOfWeek === dayOfWeek)?.teacherId ?? cls.teacherId;
}

/** One line of the form: a selected class on one weekday. */
export interface DraftSession {
  key: string;
  classId: string;
  dayOfWeek: number;
  /** A make-up day outside the weekly schedule. */
  isExtra: boolean;
  weekly: WeeklyMeeting | null;
  /** Dates in the period that fall on this weekday. */
  dates: string[];
  /** False when the admin leaves this day on its normal schedule. */
  included: boolean;
  startTime: string;
  endTime: string;
  isCustomTime: boolean;
}

/** The lines the form shows. A class gets a line for each of its weekly days
 * that is selected and occurs in the period, plus its make-up days. A saved
 * row makes the class meet on that date, which is why no other day is ever
 * added implicitly. */
export function buildDraftSessions(input: TemporaryScheduleInput, weekly: WeeklySchedule): DraftSession[] {
  const dates = checkDateRange(input.dateFrom, input.dateTo) ? [] : dateRange(input.dateFrom, input.dateTo);
  const datesByDay = new Map<number, string[]>();
  dates.forEach((d) => {
    const day = dayOfDate(d);
    datesByDay.set(day, [...(datesByDay.get(day) ?? []), d]);
  });

  const classById = new Map(weekly.classes.map((c) => [c.id, c]));
  const excluded = new Set(input.excludedSessions);

  return input.classIds.flatMap((classId) => {
    const cls = classById.get(classId);
    if (!cls) return [];
    const regular = ALL_DAYS_OF_WEEK.filter(
      (day) =>
        input.daysOfWeek.includes(day) && datesByDay.has(day) && meetsWeeklyOn(cls, weekly.overrides, day),
    );
    const extra = (input.extraDays[classId] ?? []).filter((day) => !meetsWeeklyOn(cls, weekly.overrides, day));

    return [...regular, ...extra].sort(mondayFirst).map((day): DraftSession => {
      const key = sessionKey(classId, day);
      const isExtra = extra.includes(day);
      const custom = input.customTimes[key];
      const time = custom ?? input.defaultTime;
      return {
        key,
        classId,
        dayOfWeek: day,
        isExtra,
        weekly: weeklyMeeting(cls, weekly.overrides, day),
        dates: datesByDay.get(day) ?? [],
        included: isExtra || !excluded.has(key),
        startTime: time.startTime,
        endTime: time.endTime,
        isCustomTime: Boolean(custom),
      };
    });
  });
}

export type TimeProblem = "missing" | "endNotAfterStart";

export function checkTime({ startTime, endTime }: SessionTime): TimeProblem | null {
  if (!startTime || !endTime) return "missing";
  return endTime > startTime ? null : "endNotAfterStart";
}

/** Where the other meeting in a clash comes from: the batch being saved,
 * another temporary schedule, or the normal weekly schedule. */
export type SessionSource = "batch" | "temporary" | "weekly";

interface ConflictBase {
  key: string;
  classId: string;
  dayOfWeek: number;
  date: string;
}

export type PlanConflict =
  /** The class already has another temporary schedule on that date. */
  | (ConflictBase & { kind: "duplicate" })
  | (ConflictBase & {
      kind: "clash";
      teacherId: string;
      other: { classId: string; startTime: string; endTime: string; source: SessionSource };
    });

export interface PlannedRow {
  classId: string;
  date: string;
  startTime: string;
  endTime: string;
  teacherId: string | null;
}

interface Occupancy {
  classId: string;
  teacherId: string;
  startTime: string;
  endTime: string;
  source: SessionSource;
}

/** Every double booking the batch would create. Each date is rebuilt as it
 * would look after saving: a class takes its time and teacher from this batch,
 * else from another temporary schedule, else from the weekly schedule — so a
 * class that is moved or handed to a substitute no longer occupies its usual
 * teacher's usual slot, in whatever order the classes were picked.
 * `replaced` holds "classId:date" for every meeting the batch takes over,
 * including those whose time isn't filled in yet. `temporaryRows` must not
 * contain the rows of a batch that is being replaced. */
function findPlanConflicts(params: {
  rows: PlannedRow[];
  replaced: Set<string>;
  weekly: WeeklySchedule;
  temporaryRows: PlanningTemporaryRow[];
}): PlanConflict[] {
  const { weekly } = params;
  const temporaryByClassDate = new Map(params.temporaryRows.map((r) => [`${r.classId}:${r.date}`, r]));
  const rowsByDate = new Map<string, PlannedRow[]>();
  params.rows.forEach((r) => rowsByDate.set(r.date, [...(rowsByDate.get(r.date) ?? []), r]));

  const classById = new Map(weekly.classes.map((c) => [c.id, c]));
  const conflicts: PlanConflict[] = [];

  for (const date of [...rowsByDate.keys()].sort()) {
    const dayOfWeek = dayOfDate(date);

    const mine: Occupancy[] = rowsByDate.get(date)!.map((r) => ({
      classId: r.classId,
      teacherId: r.teacherId ?? usualTeacherId(classById.get(r.classId)!, weekly.overrides, dayOfWeek),
      startTime: r.startTime,
      endTime: r.endTime,
      source: "batch",
    }));

    const others: Occupancy[] = [];
    for (const cls of weekly.classes) {
      if (!cls.isActive || params.replaced.has(`${cls.id}:${date}`)) continue;
      const temporary = temporaryByClassDate.get(`${cls.id}:${date}`);
      if (temporary) {
        others.push({
          classId: cls.id,
          teacherId: temporary.teacherId ?? usualTeacherId(cls, weekly.overrides, dayOfWeek),
          startTime: temporary.startTime,
          endTime: temporary.endTime,
          source: "temporary",
        });
        continue;
      }
      const meeting = weeklyMeeting(cls, weekly.overrides, dayOfWeek);
      if (meeting) others.push({ classId: cls.id, ...meeting, source: "weekly" });
    }

    for (const session of mine) {
      const base = {
        key: sessionKey(session.classId, dayOfWeek),
        classId: session.classId,
        dayOfWeek,
        date,
      };
      if (temporaryByClassDate.has(`${session.classId}:${date}`)) {
        conflicts.push({ ...base, kind: "duplicate" });
      }
      for (const other of [...mine, ...others]) {
        if (other.classId === session.classId || other.teacherId !== session.teacherId) continue;
        if (!timeRangesOverlap(session.startTime, session.endTime, other.startTime, other.endTime)) continue;
        conflicts.push({
          ...base,
          kind: "clash",
          teacherId: session.teacherId,
          other: {
            classId: other.classId,
            startTime: other.startTime,
            endTime: other.endTime,
            source: other.source,
          },
        });
      }
    }
  }

  return conflicts;
}

export interface Evaluation {
  dateError: DateRangeError | null;
  sessions: DraftSession[];
  /** sessionKey -> why an included session's time can't be saved. */
  timeProblems: Map<string, TimeProblem>;
  conflicts: PlanConflict[];
  /** What saving would create. */
  rows: PlannedRow[];
  /** Selected classes that would get no meeting at all. */
  classIdsWithoutMeetings: string[];
  canSave: boolean;
}

/** Everything the form needs to know about `input`. `temporaryRows` are the
 * saved rows within the period; pass `excludeBatchId` while editing, otherwise
 * the batch "conflicts" with its own rows. */
export function evaluateSchedule(
  input: TemporaryScheduleInput,
  weekly: WeeklySchedule,
  temporaryRows: PlanningTemporaryRow[],
  excludeBatchId?: string,
): Evaluation {
  const dateError = checkDateRange(input.dateFrom, input.dateTo);
  const sessions = buildDraftSessions(input, weekly);
  const timeProblems = new Map<string, TimeProblem>();
  const replaced = new Set<string>();
  const rows: PlannedRow[] = [];
  const withMeetings = new Set<string>();

  for (const session of sessions) {
    if (!session.included || session.dates.length === 0) continue;
    withMeetings.add(session.classId);
    session.dates.forEach((date) => replaced.add(`${session.classId}:${date}`));
    const problem = checkTime(session);
    if (problem) {
      timeProblems.set(session.key, problem);
      continue;
    }
    session.dates.forEach((date) =>
      rows.push({
        classId: session.classId,
        date,
        startTime: session.startTime,
        endTime: session.endTime,
        teacherId: input.teacherOverrides[session.classId] || null,
      }),
    );
  }

  const conflicts = findPlanConflicts({
    rows,
    replaced,
    weekly,
    temporaryRows: temporaryRows.filter((r) => r.batchId !== excludeBatchId),
  });

  return {
    dateError,
    sessions,
    timeProblems,
    conflicts,
    rows,
    classIdsWithoutMeetings: input.classIds.filter((id) => !withMeetings.has(id)),
    canSave: !dateError && rows.length > 0 && timeProblems.size === 0 && conflicts.length === 0,
  };
}

export interface ConflictGroup {
  /** Stable identity, for list keys. */
  id: string;
  conflict: PlanConflict;
  dates: string[];
}

/** Collapses the same clash repeating week after week into one entry per
 * session, listing its dates. */
export function groupConflicts(conflicts: PlanConflict[]): Map<string, ConflictGroup[]> {
  const byId = new Map<string, ConflictGroup>();
  for (const conflict of conflicts) {
    const id =
      conflict.kind === "duplicate"
        ? `${conflict.key}|duplicate`
        : [
            conflict.key,
            conflict.teacherId,
            conflict.other.classId,
            conflict.other.source,
            conflict.other.startTime,
            conflict.other.endTime,
          ].join("|");
    const group = byId.get(id) ?? { id, conflict, dates: [] };
    group.dates.push(conflict.date);
    byId.set(id, group);
  }

  const bySession = new Map<string, ConflictGroup[]>();
  byId.forEach((group) => {
    const key = group.conflict.key;
    bySession.set(key, [...(bySession.get(key) ?? []), group]);
  });
  return bySession;
}

export interface SavedRow extends PlannedRow {
  batchId: string;
}

/** The inverse of evaluateSchedule: the form values that reproduce a saved
 * batch's rows exactly, so editing never adds or drops a meeting by itself.
 * Every weekday stays selected; weekly days the batch has no rows for come out
 * unticked. */
export function inputFromRows(
  rows: SavedRow[],
  label: string | null,
  weekly: WeeklySchedule,
): TemporaryScheduleInput {
  const dates = rows.map((r) => r.date).sort();
  const dateFrom = dates[0];
  const dateTo = dates[dates.length - 1];
  const daysInPeriod = new Set(checkDateRange(dateFrom, dateTo) ? [] : dateRange(dateFrom, dateTo).map(dayOfDate));
  const classById = new Map(weekly.classes.map((c) => [c.id, c]));

  const classIds = [...new Set(rows.map((r) => r.classId))];
  const teacherOverrides: Record<string, string> = {};
  const extraDays: Record<string, number[]> = {};
  const excludedSessions: string[] = [];
  const timeByKey = new Map<string, SessionTime>();

  for (const row of rows) {
    if (row.teacherId) teacherOverrides[row.classId] ??= row.teacherId;
    const key = sessionKey(row.classId, dayOfDate(row.date));
    if (!timeByKey.has(key)) timeByKey.set(key, { startTime: row.startTime, endTime: row.endTime });
  }

  for (const classId of classIds) {
    const cls = classById.get(classId);
    if (!cls) continue;
    for (const day of ALL_DAYS_OF_WEEK) {
      const hasRows = timeByKey.has(sessionKey(classId, day));
      const isWeekly = meetsWeeklyOn(cls, weekly.overrides, day);
      if (hasRows && !isWeekly) extraDays[classId] = [...(extraDays[classId] ?? []), day];
      if (!hasRows && isWeekly && daysInPeriod.has(day)) excludedSessions.push(sessionKey(classId, day));
    }
  }

  // The most common time becomes the shared one; the rest stay per-session.
  const counts = new Map<string, number>();
  timeByKey.forEach((t) => {
    const id = `${t.startTime}|${t.endTime}`;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  const [startTime = "", endTime = ""] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0].split("|") ?? [];
  const customTimes: Record<string, SessionTime> = {};
  timeByKey.forEach((time, key) => {
    if (time.startTime !== startTime || time.endTime !== endTime) customTimes[key] = time;
  });

  return {
    label: label ?? "",
    dateFrom,
    dateTo,
    daysOfWeek: [...ALL_DAYS_OF_WEEK],
    defaultTime: { startTime, endTime },
    classIds,
    teacherOverrides,
    customTimes,
    excludedSessions,
    extraDays,
  };
}
