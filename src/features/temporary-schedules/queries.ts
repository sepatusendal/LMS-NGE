import { createClient } from "@/lib/supabase/client";
import { fetchAllPages } from "@/lib/supabase/paginate";
import { parseLocalDate } from "@/lib/date";
import {
  checkDateRange,
  evaluateSchedule,
  inputFromRows,
  type PlanningClass,
  type PlanningOverride,
  type PlanningTemporaryRow,
  type SavedRow,
  type WeeklySchedule,
} from "./planning";
import type { TemporaryScheduleBatch, TemporaryScheduleInput } from "./schema";

type TeacherRelation = { users: { fullName: string } | null } | { users: { fullName: string } | null }[] | null;

interface TemporaryScheduleRow extends SavedRow {
  label: string | null;
  createdAt: string;
  teachers: TeacherRelation;
  classes: { name: string } | { name: string }[] | null;
}

function toOne<T>(rel: T | T[] | null | undefined): T | null {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

/** The normal weekly schedule of every class, which temporary schedules are
 * planned and checked against. */
export async function fetchWeeklySchedule(): Promise<WeeklySchedule> {
  const supabase = createClient();
  const [classResult, overrideResult] = await Promise.all([
    supabase
      .from("classes")
      .select("id, name, teacherId, isActive, scheduleDaysOfWeek, class_schedule_slots(dayOfWeek, startTime, endTime)")
      .is("deletedAt", null),
    supabase.from("class_schedule_overrides").select("classId, dayOfWeek, teacherId, startTime, endTime"),
  ]);
  if (classResult.error) throw classResult.error;
  if (overrideResult.error) throw overrideResult.error;

  const classes = (
    classResult.data as unknown as (Omit<PlanningClass, "slots"> & {
      class_schedule_slots: PlanningClass["slots"];
    })[]
  ).map(({ class_schedule_slots, ...cls }) => ({ ...cls, slots: class_schedule_slots }));

  return { classes, overrides: overrideResult.data as unknown as PlanningOverride[] };
}

/** Saved temporary-schedule rows dated within [dateFrom, dateTo]. */
export async function fetchTemporaryRows(dateFrom: string, dateTo: string): Promise<PlanningTemporaryRow[]> {
  const supabase = createClient();
  return fetchAllPages<PlanningTemporaryRow>((from, to) =>
    supabase
      .from("class_temporary_schedules")
      .select("batchId, classId, date, startTime, endTime, teacherId")
      .gte("date", dateFrom)
      .lte("date", dateTo)
      .order("date")
      .order("id")
      .range(from, to),
  );
}

export async function fetchTemporaryScheduleBatches(): Promise<TemporaryScheduleBatch[]> {
  const supabase = createClient();
  // Paged: editing replaces a whole batch from what is listed here, so a
  // truncated list would drop the rows past the cap on the next save.
  const [rows, weekly] = await Promise.all([
    fetchAllPages<TemporaryScheduleRow>((from, to) =>
      supabase
        .from("class_temporary_schedules")
        .select(
          "batchId, classId, date, startTime, endTime, label, createdAt, teacherId, teachers(users(fullName)), classes(name)",
        )
        .order("date")
        .order("id")
        .range(from, to),
    ),
    fetchWeeklySchedule(),
  ]);

  const byBatch = new Map<string, TemporaryScheduleRow[]>();
  rows.forEach((row) => {
    const arr = byBatch.get(row.batchId) ?? [];
    arr.push(row);
    byBatch.set(row.batchId, arr);
  });

  return [...byBatch.entries()]
    .map(([batchId, batchRows]): TemporaryScheduleBatch => {
      const input = inputFromRows(batchRows, batchRows[0].label, weekly);

      const classes = input.classIds
        .map((classId) => {
          const classRows = batchRows.filter((r) => r.classId === classId);
          const substitute = classRows.find((r) => r.teacherId);
          const times = new Map<string, TemporaryScheduleBatch["classes"][number]["times"][number]>();
          classRows.forEach((r) => {
            const dayOfWeek = parseLocalDate(r.date).getDay();
            times.set(`${dayOfWeek}|${r.startTime}|${r.endTime}`, {
              dayOfWeek,
              startTime: r.startTime,
              endTime: r.endTime,
            });
          });
          return {
            classId,
            className: toOne(classRows[0].classes)?.name ?? "-",
            substituteTeacherName: substitute ? (toOne(substitute.teachers)?.users?.fullName ?? "-") : null,
            // Monday first.
            times: [...times.values()].sort((a, b) => ((a.dayOfWeek + 6) % 7) - ((b.dayOfWeek + 6) % 7)),
          };
        })
        .sort((a, b) => a.className.localeCompare(b.className));

      return {
        batchId,
        label: batchRows[0].label,
        createdAt: batchRows[0].createdAt,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        meetingCount: batchRows.length,
        classes,
        input,
      };
    })
    .sort((a, b) => b.dateFrom.localeCompare(a.dateFrom));
}

export type SaveFailureReason = "conflict" | "incomplete" | "nothingToSave" | "duplicate";

/** A save refused for a reason the UI can explain in the admin's language. */
export class TemporaryScheduleSaveError extends Error {
  constructor(public reason: SaveFailureReason) {
    super(reason);
    this.name = "TemporaryScheduleSaveError";
  }
}

/** The rows saving `input` creates under `batchId`. Re-reads the data first, so
 * a change made since the form was opened is still caught. */
async function buildValidatedRows(input: TemporaryScheduleInput, batchId: string, excludeBatchId?: string) {
  if (checkDateRange(input.dateFrom, input.dateTo)) throw new TemporaryScheduleSaveError("incomplete");

  const [weekly, temporaryRows] = await Promise.all([
    fetchWeeklySchedule(),
    fetchTemporaryRows(input.dateFrom, input.dateTo),
  ]);
  const evaluation = evaluateSchedule(input, weekly, temporaryRows, excludeBatchId);
  if (evaluation.conflicts.length > 0) throw new TemporaryScheduleSaveError("conflict");
  if (evaluation.timeProblems.size > 0) throw new TemporaryScheduleSaveError("incomplete");
  if (evaluation.rows.length === 0) throw new TemporaryScheduleSaveError("nothingToSave");

  const label = input.label.trim() || null;
  return evaluation.rows.map((row) => ({ ...row, batchId, label }));
}

export async function createTemporarySchedules(input: TemporaryScheduleInput): Promise<void> {
  const rows = await buildValidatedRows(input, crypto.randomUUID());

  const supabase = createClient();
  const { error } = await supabase.from("class_temporary_schedules").insert(rows);
  if (error) {
    if (error.code === "23505") throw new TemporaryScheduleSaveError("duplicate");
    throw error;
  }
}

/** Replaces every row of an existing batch with a freshly generated set —
 * there's no per-field "update" since the model is one row per (class ×
 * date); editing means regenerating that set under the same `batchId` so the
 * list page keeps showing it as one entry. The delete+insert itself runs inside
 * replace_temporary_schedule_batch() (20260915050000) as one transaction —
 * doing it as two separate client calls meant an insert failure after a
 * successful delete silently wiped the batch instead of leaving it
 * unchanged. */
export async function updateTemporarySchedule(batchId: string, input: TemporaryScheduleInput): Promise<void> {
  const rows = await buildValidatedRows(input, batchId, batchId);

  const supabase = createClient();
  const { error } = await supabase.rpc("replace_temporary_schedule_batch", {
    p_batch_id: batchId,
    p_rows: rows,
  });
  if (error) {
    if (error.code === "23505") throw new TemporaryScheduleSaveError("duplicate");
    throw error;
  }
}

export async function deleteTemporaryScheduleBatch(batchId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("class_temporary_schedules").delete().eq("batchId", batchId);
  if (error) throw error;
}

export interface TemporaryScheduleEntry {
  classId: string;
  date: string;
  startTime: string;
  endTime: string;
  /** Substitute teacher's name, null when the usual teacher keeps the class. */
  teacherName: string | null;
}

/** Every temporary-schedule row whose date falls in [dateFrom, dateTo]
 * (inclusive, "YYYY-MM-DD") — for views like the dashboard's weekly schedule
 * chart that need the real per-date picture across all classes at once,
 * unlike fetchTemporaryScheduleTimesForDate which resolves a single date. */
export async function fetchTemporarySchedulesInRange(
  dateFrom: string,
  dateTo: string,
): Promise<TemporaryScheduleEntry[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("class_temporary_schedules")
    .select("classId, date, startTime, endTime, teachers(users(fullName))")
    .gte("date", dateFrom)
    .lte("date", dateTo);
  if (error) throw error;

  return (
    data as unknown as {
      classId: string;
      date: string;
      startTime: string;
      endTime: string;
      teachers: TeacherRelation;
    }[]
  ).map((row) => ({
    classId: row.classId,
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    teacherName: toOne(row.teachers)?.users?.fullName ?? null,
  }));
}

/** classId -> {startTime, endTime, teacherId} for every class in `classIds`
 * that has a temporary schedule override covering `date` — the
 * meetings/check-in and monitoring time-resolution logic look this up and,
 * when present, prefer its time over the class's normal recurring
 * slot/teacher-override time. `teacherId` is null unless a substitute
 * teacher was assigned for this class on this date; callers that only care
 * about timing can ignore it. */
export async function fetchTemporaryScheduleTimesForDate(
  classIds: string[],
  date: string,
): Promise<Map<string, { startTime: string; endTime: string; teacherId: string | null }>> {
  if (classIds.length === 0) return new Map();
  const supabase = createClient();
  const { data, error } = await supabase
    .from("class_temporary_schedules")
    .select("classId, startTime, endTime, teacherId")
    .in("classId", [...new Set(classIds)])
    .eq("date", date);
  if (error) throw error;

  const map = new Map<string, { startTime: string; endTime: string; teacherId: string | null }>();
  (data as unknown as { classId: string; startTime: string; endTime: string; teacherId: string | null }[]).forEach(
    (row) => map.set(row.classId, { startTime: row.startTime, endTime: row.endTime, teacherId: row.teacherId }),
  );
  return map;
}
