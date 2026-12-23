import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import TaskPickerDialog, {
  type PickerGroup,
  type PickerTask,
} from "@/components/task/task-picker-dialog";
import type { RecordRef } from "@/fetchers/app-record/app-record";
import { useLinkRecordTask } from "@/hooks/mutations/app-record/use-app-record-mutations";
import useGlobalSearch from "@/hooks/queries/search/use-global-search";
import { formatTaskKey } from "@/lib/task-key";
import { toast } from "@/lib/toast";

const SEARCH_DEBOUNCE_MS = 250;

type SearchHit = {
  id: string;
  type: string;
  title: string;
  projectId?: string;
  projectName?: string;
  projectSlug?: string;
  taskNumber?: number;
  status?: string;
};

type RecordTaskLinkPickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recordRef: RecordRef;
  linkedTaskIds: readonly string[];
};

/** Finds a task by key or title, across the projects the caller can see. */
export default function RecordTaskLinkPicker({
  open,
  onOpenChange,
  recordRef,
  linkedTaskIds,
}: RecordTaskLinkPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const link = useLinkRecordTask(recordRef);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setDebounced("");
    }
  }, [open]);

  useEffect(() => {
    const handle = setTimeout(
      () => setDebounced(query.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(handle);
  }, [query]);

  const search = useGlobalSearch({
    q: open ? debounced : "",
    type: "tasks",
    workspaceId: recordRef.workspaceId,
    limit: 20,
  });

  const groups = useMemo<PickerGroup[]>(() => {
    const linked = new Set(linkedTaskIds);
    const hits = (search.data?.results ?? []) as SearchHit[];
    const items = hits
      .filter((hit) => hit.type === "task" && !linked.has(hit.id))
      .map((hit): PickerTask => {
        const key = formatTaskKey(hit.projectSlug ?? "", hit.taskNumber);
        return {
          id: hit.id,
          key,
          title: hit.title,
          projectId: hit.projectId ?? "",
          projectName: hit.projectName,
          label: `${key} ${hit.title}`,
          status: hit.status ?? "",
          hint: hit.projectName,
        };
      });
    return [{ value: "tasks", label: t("records:tasks.results"), items }];
  }, [linkedTaskIds, search.data, t]);

  const searching = debounced !== query.trim() || search.isFetching;
  const status = !query.trim()
    ? t("records:tasks.typeToSearch")
    : search.isError && !searching
      ? t("records:tasks.searchError")
      : searching
        ? t("records:tasks.searching")
        : null;

  return (
    <TaskPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      query={query}
      onQueryChange={setQuery}
      placeholder={t("records:tasks.pickerPlaceholder")}
      groups={groups}
      status={status}
      onPick={(task) =>
        link.mutate(task.id, {
          onSuccess: () => {
            toast.success(t("records:tasks.linked"));
            onOpenChange(false);
          },
          onError: () => toast.error(t("records:tasks.linkError")),
        })
      }
    />
  );
}
