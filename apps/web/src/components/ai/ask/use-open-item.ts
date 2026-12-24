import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { cycleQueryKeys } from "@/hooks/queries/cycle/cycle-query-keys";
import { moduleQueryKeys } from "@/hooks/queries/module/module-query-keys";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import type { AskContextItem } from "./use-ask-session";

// What the person has open goes along with a question, as if picked with
// "@": the API checks it the same way. It shows as a chip and stays off once
// removed, until something else is opened.

export type OpenItemKind = "task" | "page" | "cycle" | "module" | "project";

export type OpenItemRef = { kind: OpenItemKind; id: string; projectId: string };

const SEGMENTS: Record<string, OpenItemKind> = {
  task: "task",
  pages: "page",
  cycles: "cycle",
  modules: "module",
};

/** The task, page, cycle or module a path shows, else its project. */
export function openItemOf(path: string): OpenItemRef | null {
  const match =
    /\/workspace\/[^/?#]+\/project\/([^/?#]+)(?:\/([^/?#]+)(?:\/([^/?#]+))?)?/.exec(
      path,
    );
  const projectId = match?.[1];
  if (!projectId) return null;
  const kind = SEGMENTS[match[2] ?? ""];
  return kind && match[3]
    ? { kind, id: match[3], projectId }
    : { kind: "project", id: projectId, projectId };
}

type Named = { title?: string | null; name?: string | null; number?: number };

/**
 * The name the open screen already loaded. Never fetches: the screen's own
 * query fills the cache, and until then the chip says "this task".
 */
function useLoadedName(ref: OpenItemRef | null): Named | undefined {
  const keys: Record<OpenItemKind, (item: OpenItemRef) => readonly string[]> = {
    task: (item) => ["task", item.id],
    page: (item) => pageQueryKeys.detail(item.id),
    cycle: (item) => cycleQueryKeys.detail(item.projectId, item.id),
    module: (item) => moduleQueryKeys.detail(item.projectId, item.id),
    project: (item) => ["ask-open-project", item.id],
  };
  return useQuery<Named>({
    queryKey: ref ? keys[ref.kind](ref) : ["ask-open-none"],
    enabled: false,
  }).data;
}

export function useOpenItem(input: {
  /** The path on screen, or the one a full-page chat was opened from. */
  path: string;
  /** The project AI may read here; null where it may not. */
  readableProjectId: string | null;
  /** The project the chat is limited to, if any. */
  scopeProjectId: string | null;
  projects: readonly { id: string; name: string; slug?: string | null }[];
}): { item: AskContextItem | null; dismiss: () => void; reset: () => void } {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const found = openItemOf(input.path);
  const ref =
    found &&
    found.projectId === input.readableProjectId &&
    // A chat about another project is not narrowed to this one as well.
    (found.kind !== "project" ||
      !input.scopeProjectId ||
      input.scopeProjectId === found.id)
      ? found
      : null;
  const key = found ? `${found.kind}:${found.id}` : null;
  const named = useLoadedName(ref);

  useEffect(() => {
    setDismissed((current) => (current === key ? current : null));
  }, [key]);

  const dismiss = useCallback(() => setDismissed(key), [key]);
  const reset = useCallback(() => setDismissed(null), []);

  if (!ref || dismissed === key) return { item: null, dismiss, reset };
  const project = input.projects.find((item) => item.id === ref.projectId);
  const name =
    ref.kind === "project" ? project?.name : named?.title || named?.name;
  const taskKey =
    ref.kind === "task" && project?.slug && named?.number
      ? `${project.slug.toUpperCase()}-${named.number} `
      : "";
  return {
    item: {
      kind: ref.kind,
      id: ref.id,
      projectId: ref.projectId,
      label: name ? `${taskKey}${name}` : t(`ai:ask.commands.this.${ref.kind}`),
    },
    dismiss,
    reset,
  };
}

/** The picked items plus what is open, each once, as many as the API takes. */
export function withOpenItem(
  picked: readonly AskContextItem[],
  open: AskContextItem | null,
  max: number,
): AskContextItem[] {
  // A picked project narrows the search to it; the open one must not widen
  // that again.
  const covered =
    !open ||
    picked.some(
      (item) =>
        item.kind === open.kind &&
        (item.id === open.id || open.kind === "project"),
    );
  return (covered ? [...picked] : [...picked, open]).slice(0, max);
}
