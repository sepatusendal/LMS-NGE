"use client";

import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { todayLocalDateStr } from "@/lib/date";
import { formatPeriod, formatTimeRange } from "./format";
import type { TemporaryScheduleBatch } from "./schema";
import { useDeleteTemporaryScheduleBatch } from "./use-temporary-schedules";

const VISIBLE_CLASSES = 3;

function PeriodCell({ batch }: { batch: TemporaryScheduleBatch }) {
  const t = useTranslations("admin.temporarySchedules");
  const locale = useLocale();
  const today = todayLocalDateStr();
  const status = today < batch.dateFrom ? "statusUpcoming" : today > batch.dateTo ? "statusFinished" : "statusOngoing";
  return (
    <div className="space-y-1">
      <p>{formatPeriod(batch.dateFrom, batch.dateTo, locale)}</p>
      <div className="flex items-center gap-1.5">
        <Badge variant={status === "statusOngoing" ? "default" : status === "statusUpcoming" ? "secondary" : "outline"}>
          {t(status)}
        </Badge>
        <span className="text-muted-foreground text-xs">{t("meetingCount", { count: batch.meetingCount })}</span>
      </div>
    </div>
  );
}

/** "Sen, Kam 13:00–14:00 · Sab 09:00–10:00" */
function summarizeTimes(
  times: TemporaryScheduleBatch["classes"][number]["times"],
  dayLabel: Record<string, string>,
): string {
  const daysByTime = new Map<string, number[]>();
  times.forEach((time) => {
    const range = formatTimeRange(time.startTime, time.endTime);
    daysByTime.set(range, [...(daysByTime.get(range) ?? []), time.dayOfWeek]);
  });
  return [...daysByTime]
    .map(([range, days]) => `${[...new Set(days)].map((d) => dayLabel[String(d)]).join(", ")} ${range}`)
    .join(" · ");
}

function ClassTimesCell({
  batch,
  dayLabel,
}: {
  batch: TemporaryScheduleBatch;
  dayLabel: Record<string, string>;
}) {
  const t = useTranslations("admin.temporarySchedules");
  const [expanded, setExpanded] = useState(false);
  const hidden = batch.classes.length - VISIBLE_CLASSES;
  return (
    <div className="min-w-56 space-y-1 whitespace-normal">
      {(expanded ? batch.classes : batch.classes.slice(0, VISIBLE_CLASSES)).map((c) => (
        <p key={c.classId} className="text-sm">
          <span className="font-medium">{c.className}</span>{" "}
          <span className="text-muted-foreground">{summarizeTimes(c.times, dayLabel)}</span>
        </p>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className="text-primary cursor-pointer text-xs hover:underline"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? t("showLess") : t("moreClasses", { count: hidden })}
        </button>
      )}
    </div>
  );
}

function ActionsCell({
  batch,
  onEdit,
}: {
  batch: TemporaryScheduleBatch;
  onEdit: (batch: TemporaryScheduleBatch) => void;
}) {
  const t = useTranslations("admin.temporarySchedules");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const del = useDeleteTemporaryScheduleBatch();
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="flex justify-end gap-1">
      <Button variant="ghost" size="sm" onClick={() => onEdit(batch)}>
        {t("edit")}
      </Button>
      <Button variant="ghost" size="sm" disabled={del.isPending} onClick={() => setConfirming(true)}>
        {tCommon("delete")}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("deleteTitle")}
        description={t("deleteConfirm", {
          period: formatPeriod(batch.dateFrom, batch.dateTo, locale),
          count: batch.classes.length,
        })}
        isConfirming={del.isPending}
        onConfirm={() => del.mutate(batch.batchId, { onSettled: () => setConfirming(false) })}
      />
    </div>
  );
}

const substituteNames = (batch: TemporaryScheduleBatch) => [
  ...new Set(batch.classes.flatMap((c) => c.substituteTeacherName ?? [])),
];

export function createTemporaryScheduleColumns(
  t: (key: string) => string,
  dayLabel: Record<string, string>,
  onEdit: (batch: TemporaryScheduleBatch) => void,
): ColumnDef<TemporaryScheduleBatch>[] {
  // The table's search only looks at columns whose accessor returns text.
  return [
    {
      id: "period",
      header: t("period"),
      accessorFn: (batch) => `${batch.dateFrom} ${batch.dateTo}`,
      cell: ({ row }) => <PeriodCell batch={row.original} />,
    },
    {
      id: "classes",
      header: t("classesAndTimes"),
      accessorFn: (batch) => batch.classes.map((c) => c.className).join(", "),
      cell: ({ row }) => <ClassTimesCell batch={row.original} dayLabel={dayLabel} />,
    },
    {
      id: "substituteTeachers",
      header: t("substituteTeacherHeader"),
      accessorFn: (batch) => substituteNames(batch).join(", "),
      cell: ({ row }) => {
        const names = substituteNames(row.original);
        if (names.length === 0) return "-";
        return (
          <div className="flex flex-wrap gap-1">
            {names.map((name) => (
              <Badge key={name} variant="secondary">
                {name}
              </Badge>
            ))}
          </div>
        );
      },
    },
    {
      id: "label",
      header: t("label"),
      accessorFn: (batch) => batch.label ?? "",
      cell: ({ row }) => row.original.label || "-",
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => <ActionsCell batch={row.original} onEdit={onEdit} />,
    },
  ];
}
