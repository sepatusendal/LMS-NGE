"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/shared/data-table";
import { buildDayLabelShort } from "@/features/classes/schema";
import { useTemporarySchedules } from "@/features/temporary-schedules/use-temporary-schedules";
import { createTemporaryScheduleColumns } from "@/features/temporary-schedules/columns";
import { TemporaryScheduleDialog } from "@/features/temporary-schedules/temporary-schedule-dialog";
import type { TemporaryScheduleBatch } from "@/features/temporary-schedules/schema";

export default function TemporarySchedulesPage() {
  const t = useTranslations("admin.temporarySchedules");
  const tDay = useTranslations("jadwal.day");
  const { data: batches, isLoading, isError } = useTemporarySchedules();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<TemporaryScheduleBatch | null>(null);
  // Bumped on every opening so the form starts over from that batch.
  const [dialogSession, setDialogSession] = useState(0);

  const openEditor = useCallback((batch: TemporaryScheduleBatch | null) => {
    setEditingBatch(batch);
    setDialogSession((n) => n + 1);
    setDialogOpen(true);
  }, []);

  const dayLabel = useMemo(() => buildDayLabelShort(tDay), [tDay]);
  const columns = useMemo(
    () => createTemporaryScheduleColumns(t, dayLabel, openEditor),
    [t, dayLabel, openEditor],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="text-muted-foreground text-sm">{t("subtitle")}</p>
        </div>
        <Button onClick={() => openEditor(null)}>
          <Plus />
          {t("addTitle")}
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={batches ?? []}
        isLoading={isLoading}
        isError={isError}
        searchPlaceholder={t("searchPlaceholder")}
      />

      <TemporaryScheduleDialog
        key={dialogSession}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editingBatch={editingBatch}
      />
    </div>
  );
}
