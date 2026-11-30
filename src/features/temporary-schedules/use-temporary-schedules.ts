import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  createTemporarySchedules,
  deleteTemporaryScheduleBatch,
  fetchTemporaryRows,
  fetchTemporaryScheduleBatches,
  fetchTemporarySchedulesInRange,
  fetchWeeklySchedule,
  TemporaryScheduleSaveError,
  updateTemporarySchedule,
} from "./queries";
import { checkDateRange } from "./planning";
import type { TemporaryScheduleInput } from "./schema";

const TEMPORARY_SCHEDULES_KEY = ["temporary-schedules"];

export function useTemporarySchedules() {
  return useQuery({ queryKey: TEMPORARY_SCHEDULES_KEY, queryFn: fetchTemporaryScheduleBatches });
}

/** Prefixed with TEMPORARY_SCHEDULES_KEY so every mutation's
 * invalidateQueries(TEMPORARY_SCHEDULES_KEY) below refreshes this too. */
export function useTemporarySchedulesInRange(dateFrom: string | null, dateTo: string | null) {
  return useQuery({
    queryKey: [...TEMPORARY_SCHEDULES_KEY, "range", dateFrom, dateTo],
    queryFn: () => fetchTemporarySchedulesInRange(dateFrom as string, dateTo as string),
    enabled: dateFrom !== null && dateTo !== null,
  });
}

// The form checks clashes in the browser from these two reads, so they must be
// fresh each time it opens: class schedules are edited on other pages, whose
// mutations don't invalidate them.
export function useWeeklySchedule(enabled: boolean) {
  return useQuery({
    queryKey: [...TEMPORARY_SCHEDULES_KEY, "weekly"],
    queryFn: fetchWeeklySchedule,
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useTemporaryRows(dateFrom: string, dateTo: string, enabled: boolean) {
  return useQuery({
    queryKey: [...TEMPORARY_SCHEDULES_KEY, "rows", dateFrom, dateTo],
    queryFn: () => fetchTemporaryRows(dateFrom, dateTo),
    enabled: enabled && checkDateRange(dateFrom, dateTo) === null,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** A temp-schedule write changes who teaches a class and/or when — that
 * affects the admin/coordinator Status Board and the teacher-facing "today"
 * and "my classes" views too, not just this feature's own batch list. Every
 * mutation below must invalidate all four so those surfaces don't keep
 * showing pre-edit data until their own unrelated cache naturally expires. */
function invalidateScheduleDependents(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: TEMPORARY_SCHEDULES_KEY });
  queryClient.invalidateQueries({ queryKey: ["monitoring-status-board"] });
  queryClient.invalidateQueries({ queryKey: ["today-classes"] });
  queryClient.invalidateQueries({ queryKey: ["my-classes"] });
}

function useSaveFailureHandler() {
  const t = useTranslations("admin.temporarySchedules");
  const queryClient = useQueryClient();
  return (title: string, error: Error) => {
    toast.error(title, {
      description: error instanceof TemporaryScheduleSaveError ? t(`saveError.${error.reason}`) : error.message,
    });
    // The save re-read the data, so refresh the form to show what it saw.
    queryClient.invalidateQueries({ queryKey: TEMPORARY_SCHEDULES_KEY });
  };
}

export function useCreateTemporarySchedule() {
  const t = useTranslations("admin.temporarySchedules");
  const queryClient = useQueryClient();
  const onSaveFailure = useSaveFailureHandler();
  return useMutation({
    mutationFn: (input: TemporaryScheduleInput) => createTemporarySchedules(input),
    onSuccess: () => {
      invalidateScheduleDependents(queryClient);
      toast.success(t("toast.created"));
    },
    onError: (error) => onSaveFailure(t("toast.createFailed"), error),
  });
}

export function useUpdateTemporarySchedule() {
  const t = useTranslations("admin.temporarySchedules");
  const queryClient = useQueryClient();
  const onSaveFailure = useSaveFailureHandler();
  return useMutation({
    mutationFn: ({ batchId, input }: { batchId: string; input: TemporaryScheduleInput }) =>
      updateTemporarySchedule(batchId, input),
    onSuccess: () => {
      invalidateScheduleDependents(queryClient);
      toast.success(t("toast.updated"));
    },
    onError: (error) => onSaveFailure(t("toast.updateFailed"), error),
  });
}

export function useDeleteTemporaryScheduleBatch() {
  const t = useTranslations("admin.temporarySchedules");
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (batchId: string) => deleteTemporaryScheduleBatch(batchId),
    onSuccess: () => {
      invalidateScheduleDependents(queryClient);
      toast.success(t("toast.deleted"));
    },
    onError: (error) => toast.error(t("toast.deleteFailed"), { description: error.message }),
  });
}
