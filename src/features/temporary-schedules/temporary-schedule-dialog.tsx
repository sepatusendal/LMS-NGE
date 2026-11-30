"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useClasses } from "@/features/classes/use-classes";
import { buildDayLabel, buildDayOptions } from "@/features/classes/schema";
import { useTeachers } from "@/features/teachers/use-teachers";
import { cn } from "@/lib/utils";
import { ClassPicker } from "./class-picker";
import { classCardId, ClassScheduleCard, type ConflictAction } from "./class-schedule-card";
import {
  addClasses,
  addExtraDay,
  applyWeeklyTimes,
  clearCustomTimes,
  moveClassToo,
  removeClasses,
  removeExtraDay,
  resetSessionTime,
  setSessionIncluded,
  setSessionTime,
  setSubstitute,
} from "./draft";
import {
  checkDateRange,
  evaluateSchedule,
  groupConflicts,
  MAX_RANGE_DAYS,
  meetsWeeklyOn,
  usualTeacherId,
  type ConflictGroup,
  type Evaluation,
  type PlanningClass,
  type PlanningOverride,
} from "./planning";
import {
  ALL_DAYS_OF_WEEK,
  emptyTemporaryScheduleInput,
  type TemporaryScheduleBatch,
  type TemporaryScheduleInput,
} from "./schema";
import {
  useCreateTemporarySchedule,
  useTemporaryRows,
  useUpdateTemporarySchedule,
  useWeeklySchedule,
} from "./use-temporary-schedules";

const NO_OVERRIDES: PlanningOverride[] = [];

function scrollToClass(classId: string) {
  // After React has rendered a card that may only just have been added.
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      document.getElementById(classCardId(classId))?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
    ),
  );
}

/** Whether picking this teacher as substitute would change anything: not when
 * they already teach the class on every one of its weekly days. */
function canSubstitute(cls: PlanningClass, overrides: PlanningOverride[], teacherId: string): boolean {
  const weeklyDays = ALL_DAYS_OF_WEEK.filter((d) => meetsWeeklyOn(cls, overrides, d));
  if (weeklyDays.length === 0) return cls.teacherId !== teacherId;
  return weeklyDays.some((d) => usualTeacherId(cls, overrides, d) !== teacherId);
}

/** Mount with a new `key` for every opening: the form takes its starting values
 * from `editingBatch` once. */
export function TemporaryScheduleDialog({
  open,
  onOpenChange,
  editingBatch,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set, the dialog edits this batch in place instead of creating a new one. */
  editingBatch?: TemporaryScheduleBatch | null;
}) {
  const t = useTranslations("admin.temporarySchedules");
  const tCommon = useTranslations("common");
  const tDay = useTranslations("jadwal.day");
  const dayOptions = useMemo(() => buildDayOptions(tDay), [tDay]);
  const dayLabel = useMemo(() => buildDayLabel(tDay), [tDay]);

  const [initial] = useState<TemporaryScheduleInput>(() => editingBatch?.input ?? emptyTemporaryScheduleInput());
  const [draft, setDraft] = useState(initial);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const { data: classes } = useClasses(undefined, open);
  const { data: allTeachers } = useTeachers();
  const weeklyQuery = useWeeklySchedule(open);
  const rowsQuery = useTemporaryRows(draft.dateFrom, draft.dateTo, open);
  const createSchedule = useCreateTemporarySchedule();
  const updateSchedule = useUpdateTemporarySchedule();
  const isSaving = createSchedule.isPending || updateSchedule.isPending;

  const weekly = weeklyQuery.data;
  const dateError = checkDateRange(draft.dateFrom, draft.dateTo);
  // Cheap and synchronous, so clashes follow every keystroke.
  const evaluation = useMemo(
    () => (weekly ? evaluateSchedule(draft, weekly, rowsQuery.data ?? [], editingBatch?.batchId) : null),
    [draft, weekly, rowsQuery.data, editingBatch?.batchId],
  );
  const conflicts = useMemo(() => groupConflicts(evaluation?.conflicts ?? []), [evaluation]);

  const loadError = weeklyQuery.isError || rowsQuery.isError;
  const isChecking =
    !weekly || weeklyQuery.isFetching || (!dateError && (!rowsQuery.data || rowsQuery.isFetching));
  const canSave = Boolean(evaluation?.canSave) && !isChecking && !loadError && !isSaving;

  const teacherNameById = useMemo(
    () => new Map((allTeachers ?? []).map((teacher) => [teacher.id, teacher.fullName])),
    [allTeachers],
  );
  const activeTeachers = useMemo(
    () =>
      (allTeachers ?? [])
        .filter((teacher) => teacher.isActive)
        .map((teacher) => ({ id: teacher.id, name: teacher.fullName }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [allTeachers],
  );
  const classById = useMemo(() => new Map((classes ?? []).map((c) => [c.id, c])), [classes]);
  const classNameById = useMemo(
    () => new Map([...(weekly?.classes ?? []), ...(classes ?? [])].map((c) => [c.id, c.name])),
    [weekly, classes],
  );
  // Grouped by usual teacher, so classes that can clash sit next to each other.
  const selectedClasses = draft.classIds
    .map((id) => classById.get(id))
    .filter((c) => c !== undefined)
    .sort((a, b) => a.teacherName.localeCompare(b.teacherName) || a.name.localeCompare(b.name));

  function toggleDay(day: number) {
    setDraft((d) => ({
      ...d,
      daysOfWeek: d.daysOfWeek.includes(day) ? d.daysOfWeek.filter((x) => x !== day) : [...d.daysOfWeek, day],
    }));
  }

  /** The one-click fix for "this teacher still has another class then". */
  function conflictAction(group: ConflictGroup): ConflictAction | null {
    const { conflict } = group;
    if (!weekly || conflict.kind !== "clash" || conflict.other.source !== "weekly") return null;
    if (!draft.daysOfWeek.includes(conflict.dayOfWeek)) return null;
    const otherId = conflict.other.classId;
    const name = classNameById.get(otherId) ?? "-";
    return {
      label: draft.classIds.includes(otherId)
        ? t("conflict.changeDayToo", { class: name })
        : t("conflict.moveToo", { class: name }),
      run: () => {
        setDraft((d) => moveClassToo(d, weekly, otherId, conflict.dayOfWeek));
        scrollToClass(otherId);
      },
    };
  }

  function requestClose() {
    if (isSaving) return;
    if (JSON.stringify(draft) !== JSON.stringify(initial)) {
      setConfirmDiscard(true);
      return;
    }
    onOpenChange(false);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    // `mutate`, not `mutateAsync`: a refused save is reported by the hook and
    // must leave the form open instead of surfacing as an unhandled rejection.
    const options = { onSuccess: () => onOpenChange(false) };
    if (editingBatch) updateSchedule.mutate({ batchId: editingBatch.batchId, input: draft }, options);
    else createSchedule.mutate(draft, options);
  }

  // Offered only once there is a shared time to go back to; otherwise it would
  // just blank every line.
  const canResetToSharedTime =
    Object.keys(draft.customTimes).length > 0 &&
    Boolean(draft.defaultTime.startTime && draft.defaultTime.endTime);

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b p-4 pr-12">
          <DialogTitle>{editingBatch ? t("editTitle") : t("addTitle")}</DialogTitle>
          <DialogDescription>{t("editorDescription")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
            <section className="space-y-3">
              <h3 className="font-medium">{t("stepPeriod")}</h3>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1.4fr]">
                <div className="space-y-1.5">
                  <Label htmlFor="dateFrom">{t("dateFrom")}</Label>
                  <Input
                    id="dateFrom"
                    type="date"
                    value={draft.dateFrom}
                    onChange={(e) => {
                      const dateFrom = e.target.value;
                      setDraft((d) => ({ ...d, dateFrom }));
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dateTo">{t("dateTo")}</Label>
                  <Input
                    id="dateTo"
                    type="date"
                    min={draft.dateFrom || undefined}
                    aria-invalid={dateError === "endBeforeStart" || dateError === "rangeTooLong"}
                    value={draft.dateTo}
                    onChange={(e) => {
                      const dateTo = e.target.value;
                      setDraft((d) => ({ ...d, dateTo }));
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="label">{t("labelOptional")}</Label>
                  <Input
                    id="label"
                    placeholder={t("labelPlaceholder")}
                    value={draft.label}
                    onChange={(e) => {
                      const label = e.target.value;
                      setDraft((d) => ({ ...d, label }));
                    }}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>{t("daysOfWeek")}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {dayOptions.map((day) => {
                    const isOn = draft.daysOfWeek.includes(Number(day.value));
                    return (
                      <Button
                        key={day.value}
                        type="button"
                        size="sm"
                        variant={isOn ? "default" : "outline"}
                        aria-pressed={isOn}
                        onClick={() => toggleDay(Number(day.value))}
                      >
                        {day.label}
                      </Button>
                    );
                  })}
                </div>
                <p className="text-muted-foreground text-xs">{t("daysOfWeekHint")}</p>
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="font-medium">{t("stepClasses", { count: draft.classIds.length })}</h3>
              <ClassPicker
                classes={classes ?? []}
                overrides={weekly?.overrides ?? NO_OVERRIDES}
                teachers={activeTeachers}
                selectedIds={draft.classIds}
                onAdd={(ids) => setDraft((d) => addClasses(d, ids))}
                onRemove={(ids) => setDraft((d) => removeClasses(d, ids))}
              />
            </section>

            {draft.classIds.length > 0 && (
              <section className="space-y-3">
                <h3 className="font-medium">{t("stepTimes")}</h3>
                <div className="bg-muted/40 space-y-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="sharedStartTime">{t("sharedStartTime")}</Label>
                      <Input
                        id="sharedStartTime"
                        type="time"
                        className="w-32"
                        value={draft.defaultTime.startTime}
                        onChange={(e) => {
                          const startTime = e.target.value;
                          setDraft((d) => ({ ...d, defaultTime: { ...d.defaultTime, startTime } }));
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sharedEndTime">{t("sharedEndTime")}</Label>
                      <Input
                        id="sharedEndTime"
                        type="time"
                        className="w-32"
                        value={draft.defaultTime.endTime}
                        onChange={(e) => {
                          const endTime = e.target.value;
                          setDraft((d) => ({ ...d, defaultTime: { ...d.defaultTime, endTime } }));
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!evaluation?.sessions.some((s) => s.included && s.weekly)}
                        onClick={() => setDraft((d) => applyWeeklyTimes(d, evaluation?.sessions ?? []))}
                      >
                        {t("useWeeklyTimes")}
                      </Button>
                      {canResetToSharedTime && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(clearCustomTimes)}>
                          {t("resetToSharedTime")}
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-muted-foreground text-xs">{t("sharedTimeHint")}</p>
                </div>

                {evaluation &&
                  weekly &&
                  selectedClasses.map((cls) => {
                    const sessions = evaluation.sessions.filter((s) => s.classId === cls.id);
                    const planningClass = weekly.classes.find((c) => c.id === cls.id);
                    const substituteId = draft.teacherOverrides[cls.id] ?? "";
                    const substituteOptions = activeTeachers.filter(
                      (teacher) =>
                        teacher.id === substituteId ||
                        !planningClass ||
                        canSubstitute(planningClass, weekly.overrides, teacher.id),
                    );
                    // A substitute who has since been deactivated stays selectable here.
                    if (substituteId && !substituteOptions.some((o) => o.id === substituteId)) {
                      substituteOptions.push({ id: substituteId, name: teacherNameById.get(substituteId) ?? "-" });
                    }
                    const makeUpDayOptions = planningClass
                      ? ALL_DAYS_OF_WEEK.filter(
                          (day) =>
                            !meetsWeeklyOn(planningClass, weekly.overrides, day) &&
                            !(draft.extraDays[cls.id] ?? []).includes(day),
                        )
                      : [];
                    return (
                      <ClassScheduleCard
                        key={cls.id}
                        classId={cls.id}
                        className={cls.name}
                        schoolName={cls.schoolName}
                        sessions={sessions}
                        conflicts={conflicts}
                        timeProblems={evaluation.timeProblems}
                        hasPeriod={!dateError}
                        dayLabel={dayLabel}
                        classNameById={classNameById}
                        teacherNameById={teacherNameById}
                        substituteId={substituteId}
                        substituteOptions={substituteOptions}
                        makeUpDayOptions={makeUpDayOptions}
                        conflictAction={conflictAction}
                        onSubstituteChange={(teacherId) => setDraft((d) => setSubstitute(d, cls.id, teacherId))}
                        onTimeChange={(key, time) => setDraft((d) => setSessionTime(d, key, time))}
                        onResetTime={(key) => setDraft((d) => resetSessionTime(d, key))}
                        onIncludedChange={(key, included) => setDraft((d) => setSessionIncluded(d, key, included))}
                        onAddMakeUpDay={(day) => setDraft((d) => addExtraDay(d, cls.id, day))}
                        onRemoveMakeUpDay={(day) => setDraft((d) => removeExtraDay(d, cls.id, day))}
                        onRemove={() => setDraft((d) => removeClasses(d, [cls.id]))}
                      />
                    );
                  })}
              </section>
            )}
          </div>

          <div className="bg-muted/50 flex flex-col gap-3 rounded-b-xl border-t p-4 sm:flex-row sm:items-center">
            <SaveStatus
              evaluation={evaluation}
              selectedCount={draft.classIds.length}
              classNameById={classNameById}
              isChecking={isChecking}
              loadError={loadError}
              onRetry={() => {
                weeklyQuery.refetch();
                if (!dateError) rowsQuery.refetch();
              }}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={requestClose} disabled={isSaving}>
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={!canSave}>
                {isSaving ? tCommon("saving") : tCommon("save")}
              </Button>
            </div>
          </div>
        </form>

        {/* Nested, so Escape and outside clicks reach only this prompt while
            it is open. */}
        <ConfirmDialog
          open={confirmDiscard}
          onOpenChange={setConfirmDiscard}
          title={t("discard.title")}
          description={t("discard.description")}
          confirmLabel={t("discard.confirm")}
          onConfirm={() => {
            setConfirmDiscard(false);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Says in one place why Save is disabled — the offending class may be scrolled
 * out of view, so it is named here and can be jumped to. */
function SaveStatus({
  evaluation,
  selectedCount,
  classNameById,
  isChecking,
  loadError,
  onRetry,
}: {
  evaluation: Evaluation | null;
  selectedCount: number;
  classNameById: Map<string, string>;
  isChecking: boolean;
  loadError: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("admin.temporarySchedules");

  function line(
    tone: "muted" | "error" | "warning" | "success",
    message: React.ReactNode,
    classIds: string[] = [],
  ) {
    const Icon = { muted: Info, error: AlertCircle, warning: AlertTriangle, success: CheckCircle2 }[tone];
    return (
      <div
        role="status"
        className={cn(
          "flex min-w-0 flex-1 items-start gap-2 text-sm",
          tone === "muted" && "text-muted-foreground",
          tone === "error" && "text-destructive",
          tone === "warning" && "text-amber-600 dark:text-amber-500",
          tone === "success" && "text-emerald-600 dark:text-emerald-500",
        )}
      >
        {isChecking && tone === "muted" ? (
          <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />
        ) : (
          <Icon className="mt-0.5 size-4 shrink-0" />
        )}
        <div className="min-w-0 space-y-1">
          <p>{message}</p>
          {classIds.length > 0 && (
            <div className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">
              {classIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="cursor-pointer rounded border border-current px-1.5 py-0.5 text-xs hover:underline"
                  onClick={() => scrollToClass(id)}
                >
                  {classNameById.get(id) ?? "-"}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (loadError) {
    return line(
      "error",
      <>
        {t("status.loadError")}{" "}
        <button type="button" className="cursor-pointer underline" onClick={onRetry}>
          {t("status.retry")}
        </button>
      </>,
    );
  }
  if (selectedCount === 0) return line("muted", t("status.pickClass"));
  if (evaluation?.dateError === "missingDates") return line("muted", t("status.missingDates"));
  if (evaluation?.dateError === "endBeforeStart") return line("error", t("status.endBeforeStart"));
  if (evaluation?.dateError === "rangeTooLong") {
    return line("error", t("status.rangeTooLong", { days: MAX_RANGE_DAYS }));
  }
  if (!evaluation || isChecking) return line("muted", t("status.checking"));

  const classIdsOf = (keys: Iterable<string>) => [...new Set([...keys].map((key) => key.split(":")[0]))];
  const invalidKeys = [...evaluation.timeProblems].filter(([, p]) => p === "endNotAfterStart").map(([k]) => k);
  const missingCount = evaluation.timeProblems.size - invalidKeys.length;

  if (evaluation.conflicts.length > 0) {
    const ids = classIdsOf(evaluation.conflicts.map((c) => c.key));
    return line("error", t("status.conflicts", { count: ids.length }), ids);
  }
  if (invalidKeys.length > 0) {
    return line("error", t("status.invalidTimes", { count: invalidKeys.length }), classIdsOf(invalidKeys));
  }
  if (missingCount > 0) {
    return line(
      "muted",
      t("status.missingTimes", { count: missingCount }),
      classIdsOf(evaluation.timeProblems.keys()),
    );
  }
  if (evaluation.rows.length === 0) return line("warning", t("status.nothingToSave"));

  const savedClassCount = selectedCount - evaluation.classIdsWithoutMeetings.length;
  const ready = t("status.ready", { meetings: evaluation.rows.length, classes: savedClassCount });
  return evaluation.classIdsWithoutMeetings.length > 0
    ? line(
        "warning",
        `${ready} ${t("status.skipped", { count: evaluation.classIdsWithoutMeetings.length })}`,
        evaluation.classIdsWithoutMeetings,
      )
    : line("success", ready);
}
