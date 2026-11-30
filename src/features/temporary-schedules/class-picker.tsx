"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GRADE_BAND_OPTIONS, type Class, type GradeBand } from "@/features/classes/schema";
import { useSchools } from "@/features/schools/use-schools";
import type { PlanningOverride } from "./planning";

const SELECT_CLASS = "border-input h-8 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm";

export function ClassPicker({
  classes,
  overrides,
  teachers,
  selectedIds,
  onAdd,
  onRemove,
}: {
  classes: Class[];
  overrides: PlanningOverride[];
  teachers: { id: string; name: string }[];
  selectedIds: string[];
  onAdd: (classIds: string[]) => void;
  onRemove: (classIds: string[]) => void;
}) {
  const t = useTranslations("admin.temporarySchedules");
  const tCommon = useTranslations("common");
  const { data: schools } = useSchools();
  const [schoolFilter, setSchoolFilter] = useState("");
  const [teacherFilter, setTeacherFilter] = useState("");
  const [search, setSearch] = useState("");

  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);

  // A class's *effective* teachers include whoever statically owns it plus
  // anyone covering it on a split day via class_schedule_overrides — e.g. a
  // class named "Belgrade" statically owned by another teacher can still be
  // taught by Edy on specific days, and the teacher filter should find it.
  const teacherIdsByClass = useMemo(() => {
    const map = new Map<string, Set<string>>(classes.map((c) => [c.id, new Set([c.teacherId])]));
    overrides.forEach((o) => map.get(o.classId)?.add(o.teacherId));
    return map;
  }, [classes, overrides]);

  // An inactive class never shows up for its teacher, so it is only listed
  // while a saved schedule still has it selected.
  const selectable = classes.filter((c) => c.isActive || selected.has(c.id));
  const visible = selectable.filter(
    (c) =>
      (!schoolFilter || c.schoolId === schoolFilter) &&
      (!teacherFilter || teacherIdsByClass.get(c.id)?.has(teacherFilter)) &&
      (!search || c.name.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const unselectedVisible = visible.filter((c) => !selected.has(c.id));

  function selectGradeBand(band: GradeBand) {
    const matching = selectable.filter((c) => c.gradeBand === band).map((c) => c.id);
    if (matching.length === 0) {
      toast.error(t("noClassesForBand"));
      return;
    }
    onAdd(matching);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">{t("quickPickByBand")}</span>
        {GRADE_BAND_OPTIONS.map((band) => (
          <Button key={band.value} type="button" size="sm" variant="outline" onClick={() => selectGradeBand(band.value)}>
            {band.label}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={unselectedVisible.length === 0}
          onClick={() => onAdd(unselectedVisible.map((c) => c.id))}
        >
          {t("selectShown", { count: unselectedVisible.length })}
        </Button>
        {selectedIds.length > 0 && (
          <button
            type="button"
            className="text-muted-foreground ml-auto text-xs hover:underline"
            onClick={() => onRemove(selectedIds)}
          >
            {t("clearSelection")}
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          className="sm:flex-1"
          placeholder={t("searchClassPlaceholder")}
          aria-label={t("searchClassPlaceholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          // Enter in the search box must not save the schedule.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
        />
        <div className="flex gap-2 sm:flex-1">
          <select
            className={SELECT_CLASS}
            aria-label={t("allSchools")}
            value={schoolFilter}
            onChange={(e) => setSchoolFilter(e.target.value)}
          >
            <option value="">{t("allSchools")}</option>
            {schools?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            aria-label={t("allTeachers")}
            value={teacherFilter}
            onChange={(e) => setTeacherFilter(e.target.value)}
          >
            <option value="">{t("allTeachers")}</option>
            {teachers.map((teacher) => (
              <option key={teacher.id} value={teacher.id}>
                {teacher.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="max-h-44 overflow-y-auto rounded-lg border p-1">
        {visible.length === 0 && (
          <p className="text-muted-foreground py-3 text-center text-sm">{tCommon("empty")}</p>
        )}
        {visible.map((c) => (
          <label key={c.id} className="hover:bg-muted flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm">
            <input
              type="checkbox"
              className="accent-primary size-4 shrink-0"
              checked={selected.has(c.id)}
              onChange={(e) => (e.target.checked ? onAdd([c.id]) : onRemove([c.id]))}
            />
            <span className="min-w-0 flex-1 truncate">
              {c.name}
              {!c.isActive && <span className="text-muted-foreground"> ({tCommon("inactive")})</span>}
            </span>
            <span className="text-muted-foreground max-w-1/2 truncate text-xs">
              {c.schoolName} · {c.teacherName}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
