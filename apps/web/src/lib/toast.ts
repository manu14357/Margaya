import i18n from "i18next";
import { toastManager } from "@/components/ui/toast";
import { plainFieldMessage } from "./field-message";

type ToastVariant = "success" | "error" | "info" | "warning";

type ToastAction = {
  label: string;
  onClick?: () => void;
};

type ToastOptions = {
  description?: string;
  action?: ToastAction;
  cancel?: ToastAction;
  /** Stays until dismissed: for something the user still has to act on. */
  persistent?: boolean;
};

/**
 * Most screens show an error's own message. Some of those are not for people:
 * an empty answer, the JSON of a crash, a proxy's HTML page, or the client's
 * note to developers when the server can't be reached.
 */
export function readableError(title: string): string {
  const text = title?.trim() ?? "";
  if (
    text.startsWith("Failed to connect to API server") ||
    /^(Failed to fetch|Load failed|fetch failed|NetworkError\b)/.test(text)
  ) {
    return i18n.t("common:error.messages.cors");
  }
  if (
    !text ||
    text === "Internal Server Error" ||
    /^<(!doctype|html)/i.test(text)
  ) {
    return i18n.t("common:error.messages.server");
  }
  if (text.startsWith("{")) {
    try {
      const { message } = JSON.parse(text) as { message?: unknown };
      return readableError(typeof message === "string" ? message : "");
    } catch {
      return title;
    }
  }
  return plainFieldMessage(title);
}

function addToast(
  title: string,
  variant?: ToastVariant,
  options?: ToastOptions,
) {
  let id = "";

  const action = options?.action ?? options?.cancel;

  id = toastManager.add({
    title,
    description: options?.description,
    type: variant,
    ...(options?.persistent ? { timeout: 0 } : {}),
    actionProps: action
      ? {
          children: action.label,
          onClick: () => {
            action.onClick?.();
            toastManager.close(id);
          },
        }
      : undefined,
  });

  return id;
}

type ToastFn = (title: string, options?: ToastOptions) => string;
type ToastId = string;

const success: ToastFn = (title, options) =>
  addToast(title, "success", options);
const error: ToastFn = (title, options) =>
  addToast(readableError(title), "error", options);
const info: ToastFn = (title, options) => addToast(title, "info", options);
const warning: ToastFn = (title, options) =>
  addToast(title, "warning", options);
const message: ToastFn = (title, options) =>
  addToast(title, undefined, options);
const loading: ToastFn = (title, options) => {
  let id = "";
  const action = options?.action ?? options?.cancel;
  id = toastManager.add({
    title,
    description: options?.description,
    type: "loading",
    ...(options?.persistent ? { timeout: 0 } : {}),
    actionProps: action
      ? {
          children: action.label,
          onClick: () => {
            action.onClick?.();
            toastManager.close(id);
          },
        }
      : undefined,
  });
  return id;
};
/** Changes a shown toast's text, such as a loading toast's progress. */
const update = (
  id: ToastId,
  changes: { title?: string; description?: string },
) => {
  if (!id) return;
  toastManager.update(id, changes);
};
const dismiss = (id?: ToastId) => {
  if (!id) return;
  toastManager.close(id);
};

const toast = Object.assign(message, {
  success,
  error,
  info,
  warning,
  message,
  loading,
  update,
  dismiss,
});

export type { ToastOptions };
export { toast };
