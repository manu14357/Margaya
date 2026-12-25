import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Form, FormField } from "@/components/ui/form";
import { useUpdateTaskTitle } from "@/hooks/mutations/task/use-update-task-title";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  discardTaskEdit,
  saveTaskEdit,
  taskEditKey,
  unsavedTaskEdit,
} from "./task-edit-saves";

const TITLE_SAVE_DEBOUNCE_MS = 800;
/** The API's MAX_TASK_TITLE. */
const MAX_TITLE_LENGTH = 500;

type TaskTitleProps = {
  taskId: string;
};

export default function TaskTitle({ taskId }: TaskTitleProps) {
  const { t } = useTranslation();
  const { data: task } = useGetTask(taskId);
  const { mutateAsync: updateTaskTitle } = useUpdateTaskTitle();
  const { canUpdateTasks } = useWorkspacePermission();
  const canEdit = canUpdateTasks();
  const isInitializedRef = useRef(false);
  const taskRef = useRef(task);
  const updateTaskRef = useRef(updateTaskTitle);

  useEffect(() => {
    taskRef.current = task;
    updateTaskRef.current = updateTaskTitle;
  }, [task, updateTaskTitle]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: taskId is not needed here
  useEffect(() => {
    isInitializedRef.current = false;
  }, [taskId]);

  const form = useForm<{
    title: string;
  }>({
    values: {
      title: task?.title || "",
    },
  });

  useEffect(() => {
    if (task?.title !== undefined) isInitializedRef.current = true;
  }, [task?.title]);

  // A title that failed to save, or is still waiting to, stays in the field
  // when a refetch or a return to this task brings the stored one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refill whenever the stored title arrives
  useEffect(() => {
    const unsaved = unsavedTaskEdit(taskEditKey("title", taskId));
    if (unsaved !== undefined) form.setValue("title", unsaved);
  }, [form, taskId, task?.title]);

  const saveTitle = useCallback(
    (title: string, delayMs?: number) => {
      if (!isInitializedRef.current) return;

      const editedTask = taskRef.current;
      if (!editedTask) return;

      // A task keeps its title until there is another one: an emptied field
      // saves nothing, and leaving it brings the title back.
      if (!title.trim()) {
        discardTaskEdit(taskEditKey("title", editedTask.id));
        return;
      }

      saveTaskEdit(
        taskEditKey("title", editedTask.id),
        title,
        {
          send: (value) => {
            // The field may show another task by the time this runs.
            const latest = taskRef.current;
            const base = latest?.id === editedTask.id ? latest : editedTask;
            return updateTaskRef.current({ ...base, title: value });
          },
          notifyFailed: (retry) =>
            toast.error(t("tasks:detail.saveError.title"), {
              persistent: true,
              action: {
                label: t("tasks:detail.saveError.retry"),
                onClick: retry,
              },
            }),
          dismissFailed: toast.dismiss,
        },
        delayMs,
      );
    },
    [t],
  );

  const handleTitleChange = useCallback(
    (value: string) => saveTitle(value, TITLE_SAVE_DEBOUNCE_MS),
    [saveTitle],
  );

  // The title wraps instead of scrolling sideways: the textarea grows to fit
  // its text, on every change and whenever its width changes.
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const title = form.watch("title");
  const fitHeight = useCallback(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refit when the text changes
  useLayoutEffect(() => fitHeight(), [fitHeight, title]);
  useEffect(() => {
    const element = textareaRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fitHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitHeight]);

  // The title as it was when editing began, for Escape.
  const titleAtFocusRef = useRef("");

  const restoreTitle = () => {
    discardTaskEdit(taskEditKey("title", taskId));
    const original = titleAtFocusRef.current;
    form.setValue("title", original);
    // Undo a save the debounce already sent.
    if (original !== taskRef.current?.title) saveTitle(original);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      // A title is one line: Enter saves now instead of adding a newline.
      event.preventDefault();
      discardTaskEdit(taskEditKey("title", taskId));
      const value = form.getValues("title");
      if (value !== taskRef.current?.title) saveTitle(value);
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      // Escape leaves the field first, so it doesn't also close the panel.
      event.preventDefault();
      event.stopPropagation();
      restoreTitle();
      event.currentTarget.blur();
    }
  };

  return (
    <Form {...form}>
      <FormField
        control={form.control}
        name="title"
        render={({ field }) => (
          <textarea
            {...field}
            ref={(element) => {
              field.ref(element);
              textareaRef.current = element;
            }}
            rows={1}
            maxLength={MAX_TITLE_LENGTH}
            aria-multiline={false}
            placeholder={t("tasks:detail.titlePlaceholder")}
            readOnly={!canEdit}
            data-tip="task.title"
            className="block h-auto w-full resize-none appearance-none overflow-hidden break-words border-0 bg-transparent p-0 font-heading text-[2rem] leading-[1.15] font-semibold tracking-[-0.02em] text-foreground outline-none placeholder:text-foreground/45"
            onFocus={() => {
              titleAtFocusRef.current = form.getValues("title");
            }}
            onBlur={() => {
              field.onBlur();
              if (!form.getValues("title").trim()) restoreTitle();
            }}
            onKeyDown={handleKeyDown}
            onChange={(e) => {
              // Pasted line breaks become spaces: a title is one line.
              const value = e.target.value.replace(/[\r\n]+/g, " ");
              field.onChange(value);
              handleTitleChange(value);
            }}
          />
        )}
      />
    </Form>
  );
}
