/** Types for Jadwal Sementara (temporary schedules). One saved batch is a set
 * of rows — at most one per (class × date), each with its own time — sharing a
 * `batchId`. */

export interface SessionTime {
  startTime: string; // "HH:mm", "" while not filled in
  endTime: string;
}

/** What the admin fills in. A "session" is one class on one weekday; see
 * sessionKey in planning.ts. */
export interface TemporaryScheduleInput {
  label: string;
  dateFrom: string;
  dateTo: string;
  /** Weekdays (0 = Sunday) whose regular meetings are changed. */
  daysOfWeek: number[];
  /** Time of every session that has no time of its own. */
  defaultTime: SessionTime;
  classIds: string[];
  /** classId -> substitute teacherId; absent = the usual teacher. */
  teacherOverrides: Record<string, string>;
  /** sessionKey -> that session's own time. */
  customTimes: Record<string, SessionTime>;
  /** sessionKeys left on their normal schedule. */
  excludedSessions: string[];
  /** classId -> weekdays added outside its weekly schedule (make-up classes). */
  extraDays: Record<string, number[]>;
}

/** Monday first. Every weekday is selected by default, so anyone who doesn't
 * touch the day picker changes all of each class's meetings in the range. */
export const ALL_DAYS_OF_WEEK: number[] = [1, 2, 3, 4, 5, 6, 0];

export function emptyTemporaryScheduleInput(): TemporaryScheduleInput {
  return {
    label: "",
    dateFrom: "",
    dateTo: "",
    daysOfWeek: [...ALL_DAYS_OF_WEEK],
    defaultTime: { startTime: "", endTime: "" },
    classIds: [],
    teacherOverrides: {},
    customTimes: {},
    excludedSessions: [],
    extraDays: {},
  };
}

/** A saved batch collapsed into one entry of the list page. */
export interface TemporaryScheduleBatch {
  batchId: string;
  label: string | null;
  createdAt: string;
  dateFrom: string;
  dateTo: string;
  meetingCount: number;
  classes: {
    classId: string;
    className: string;
    substituteTeacherName: string | null;
    /** Distinct weekday/time pairs among this class's rows. */
    times: { dayOfWeek: number; startTime: string; endTime: string }[];
  }[];
  /** The form values that reproduce exactly these rows, used for editing. */
  input: TemporaryScheduleInput;
}
