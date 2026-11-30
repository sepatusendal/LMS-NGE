/** Edits the form makes to a TemporaryScheduleInput. Pure: each returns a new
 * input. */
import { meetsWeeklyOn, sessionKey, weeklyMeeting, type DraftSession, type WeeklySchedule } from "./planning";
import { ALL_DAYS_OF_WEEK, type SessionTime, type TemporaryScheduleInput } from "./schema";

function omitKeys<T>(record: Record<string, T>, drop: (key: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !drop(key)));
}

export function addClasses(input: TemporaryScheduleInput, classIds: string[]): TemporaryScheduleInput {
  return { ...input, classIds: [...new Set([...input.classIds, ...classIds])] };
}

/** Deselecting a class also forgets everything set for it. */
export function removeClasses(input: TemporaryScheduleInput, classIds: string[]): TemporaryScheduleInput {
  const gone = new Set(classIds);
  const isGoneSession = (key: string) => gone.has(key.split(":")[0]);
  return {
    ...input,
    classIds: input.classIds.filter((id) => !gone.has(id)),
    teacherOverrides: omitKeys(input.teacherOverrides, (id) => gone.has(id)),
    extraDays: omitKeys(input.extraDays, (id) => gone.has(id)),
    customTimes: omitKeys(input.customTimes, isGoneSession),
    excludedSessions: input.excludedSessions.filter((key) => !isGoneSession(key)),
  };
}

export function setSessionTime(
  input: TemporaryScheduleInput,
  key: string,
  time: SessionTime,
): TemporaryScheduleInput {
  return { ...input, customTimes: { ...input.customTimes, [key]: time } };
}

/** Back to the shared time. */
export function resetSessionTime(input: TemporaryScheduleInput, key: string): TemporaryScheduleInput {
  return { ...input, customTimes: omitKeys(input.customTimes, (k) => k === key) };
}

export function setSessionIncluded(
  input: TemporaryScheduleInput,
  key: string,
  included: boolean,
): TemporaryScheduleInput {
  const others = input.excludedSessions.filter((k) => k !== key);
  return { ...input, excludedSessions: included ? others : [...others, key] };
}

export function setSubstitute(
  input: TemporaryScheduleInput,
  classId: string,
  teacherId: string,
): TemporaryScheduleInput {
  const others = omitKeys(input.teacherOverrides, (id) => id === classId);
  return { ...input, teacherOverrides: teacherId ? { ...others, [classId]: teacherId } : others };
}

export function addExtraDay(
  input: TemporaryScheduleInput,
  classId: string,
  dayOfWeek: number,
): TemporaryScheduleInput {
  const days = [...new Set([...(input.extraDays[classId] ?? []), dayOfWeek])];
  return { ...input, extraDays: { ...input.extraDays, [classId]: days } };
}

export function removeExtraDay(
  input: TemporaryScheduleInput,
  classId: string,
  dayOfWeek: number,
): TemporaryScheduleInput {
  const days = (input.extraDays[classId] ?? []).filter((d) => d !== dayOfWeek);
  const others = omitKeys(input.extraDays, (id) => id === classId);
  return resetSessionTime(
    { ...input, extraDays: days.length ? { ...others, [classId]: days } : others },
    sessionKey(classId, dayOfWeek),
  );
}

/** Gives every ticked session its normal time, as a starting point for moving
 * only some of them or only swapping teachers. */
export function applyWeeklyTimes(input: TemporaryScheduleInput, sessions: DraftSession[]): TemporaryScheduleInput {
  const customTimes = { ...input.customTimes };
  sessions.forEach((s) => {
    if (s.included && s.weekly) {
      customTimes[s.key] = { startTime: s.weekly.startTime, endTime: s.weekly.endTime };
    }
  });
  return { ...input, customTimes };
}

export function clearCustomTimes(input: TemporaryScheduleInput): TemporaryScheduleInput {
  return { ...input, customTimes: {} };
}

/** Brings a class that is in the way into this batch, so both can be moved in
 * one save. It starts at its current time (for the admin to change), and only
 * the weekday in question is ticked when the class wasn't selected yet. */
export function moveClassToo(
  input: TemporaryScheduleInput,
  weekly: WeeklySchedule,
  classId: string,
  dayOfWeek: number,
): TemporaryScheduleInput {
  const cls = weekly.classes.find((c) => c.id === classId);
  const meeting = cls && weeklyMeeting(cls, weekly.overrides, dayOfWeek);
  if (!cls || !meeting) return input;

  const key = sessionKey(classId, dayOfWeek);
  let next = input;
  if (!input.classIds.includes(classId)) {
    next = addClasses(next, [classId]);
    ALL_DAYS_OF_WEEK.filter((d) => d !== dayOfWeek && meetsWeeklyOn(cls, weekly.overrides, d)).forEach((d) => {
      next = setSessionIncluded(next, sessionKey(classId, d), false);
    });
  }
  next = setSessionIncluded(next, key, true);
  return setSessionTime(next, key, { startTime: meeting.startTime, endTime: meeting.endTime });
}
