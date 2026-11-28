// Reads the board controller (scene, write access) while rendering. It is a
// mutable object whose identity never changes, so compiler memoisation
// would freeze those reads.
"use no memo";

import {
  type BoardElement,
  type OutlineItem,
  outlineToMindMapNodes,
} from "@margaya/whiteboard";
import { X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useWhiteboardMindMap } from "@/hooks/mutations/ai/use-whiteboard-ai";
import { toast } from "@/lib/toast";
import { findFreeSpot, occupiedBoxes } from "./board-ai";
import {
  type BodyProps,
  Failure,
  Note,
  reveal,
  viewportCentre,
  Working,
} from "./board-ai-dialog";
import { mindMapFromNodes, pickNode } from "./mindmap";

// "Brainstorm as mind map": the API proposes an outline, shown here as an
// editable tree; accepting places it as one mind map (one undo step).

const BRANCH_COUNTS = [3, 5, 7] as const;

type Topic = OutlineItem & { key: number };

/** Topics without the one at `index` and the topics below it. */
export function withoutBranch<T extends OutlineItem>(
  topics: readonly T[],
  index: number,
): T[] {
  const removed = topics[index];
  if (!removed) return [...topics];
  let end = index + 1;
  while (end < topics.length && (topics[end]?.depth ?? 0) > removed.depth) {
    end++;
  }
  return [...topics.slice(0, index), ...topics.slice(end)];
}

export function MindMapAiBody({
  controller: c,
  whiteboardId,
  onClose,
}: BodyProps) {
  const { t } = useTranslation();
  const promptId = useId();
  const ask = useWhiteboardMindMap();
  const [prompt, setPrompt] = useState("");
  const [branches, setBranches] = useState<number>(5);
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const nextKey = useRef(0);

  const generate = () => {
    const text = prompt.trim();
    if (text.length < 2 || ask.isPending) return;
    ask.mutate(
      { whiteboardId, json: { prompt: text, branches } },
      {
        onSuccess: (result) =>
          setTopics(
            result.topics.map((topic) => ({
              ...topic,
              key: nextKey.current++,
            })),
          ),
      },
    );
  };

  const kept = (topics ?? [])
    .map((topic) => ({ text: topic.text.trim(), depth: topic.depth }))
    .filter((topic) => topic.text.length > 0);

  const accept = () => {
    if (kept.length < 2 || !c.canWrite()) return;
    const draft = mindMapFromNodes(c, outlineToMindMapNodes(kept), {
      x: 0,
      y: 0,
    });
    const at = findFreeSpot(
      occupiedBoxes(c.scene.elements),
      { width: draft.width, height: draft.height },
      viewportCentre(c),
    );
    const map = { ...draft, x: at.x, y: at.y };
    if (!c.insert([map], { select: false })) return;
    pickNode(c, map.id, map.nodes[0]?.id ?? null);
    reveal(c, [map as BoardElement]);
    toast.success(
      t("whiteboardEditor:mindmap.aiAdded", { count: map.nodes.length }),
    );
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("whiteboardEditor:mindmap.aiTitle")}</DialogTitle>
        <DialogDescription>
          {t("whiteboardEditor:mindmap.aiDescription")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="flex flex-col gap-4">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            generate();
          }}
        >
          <Label htmlFor={promptId}>{t("whiteboardEditor:ai.topic")}</Label>
          <Textarea
            id={promptId}
            value={prompt}
            maxLength={500}
            rows={2}
            placeholder={t("whiteboardEditor:ai.topicPlaceholder")}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                generate();
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <fieldset className="flex items-center gap-1">
              <legend className="sr-only">
                {t("whiteboardEditor:mindmap.aiBranches")}
              </legend>
              <span
                aria-hidden="true"
                className="text-muted-foreground text-xs"
              >
                {t("whiteboardEditor:mindmap.aiBranches")}
              </span>
              {BRANCH_COUNTS.map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="xs"
                  variant={branches === value ? "secondary" : "ghost"}
                  aria-pressed={branches === value}
                  onClick={() => setBranches(value)}
                >
                  {value}
                </Button>
              ))}
            </fieldset>
            <Button
              type="submit"
              size="sm"
              className="ms-auto"
              loading={ask.isPending}
              disabled={prompt.trim().length < 2}
              data-testid="whiteboard-ai-generate"
            >
              {topics
                ? t("whiteboardEditor:ai.regenerate")
                : t("whiteboardEditor:ai.generate")}
            </Button>
          </div>
        </form>

        {ask.isPending && <Working />}
        {ask.isError && !ask.isPending && (
          <Failure error={ask.error} onRetry={generate} />
        )}
        {topics && !ask.isPending && (
          <div className="flex flex-col gap-3">
            <ul
              className="flex flex-col gap-1.5"
              aria-label={t("whiteboardEditor:mindmap.aiTopics")}
            >
              {topics.map((topic, index) => (
                <li
                  key={topic.key}
                  className="flex items-center gap-1.5"
                  style={{ paddingInlineStart: `${topic.depth * 1.25}rem` }}
                >
                  <Input
                    aria-label={t("whiteboardEditor:mindmap.aiTopicLabel", {
                      index: index + 1,
                      depth: topic.depth,
                    })}
                    value={topic.text}
                    maxLength={500}
                    className={topic.depth === 0 ? "font-medium" : undefined}
                    onChange={(event) => {
                      const text = event.target.value;
                      setTopics((current) =>
                        (current ?? []).map((entry) =>
                          entry.key === topic.key ? { ...entry, text } : entry,
                        ),
                      );
                    }}
                  />
                  {topic.depth > 0 && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("whiteboardEditor:mindmap.aiRemoveTopic", {
                        index: index + 1,
                      })}
                      onClick={() =>
                        setTopics((current) =>
                          withoutBranch(
                            current ?? [],
                            (current ?? []).findIndex(
                              (entry) => entry.key === topic.key,
                            ),
                          ),
                        )
                      }
                    >
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <Note />
          </div>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {t("whiteboardEditor:ai.discard")}
        </Button>
        <Button
          disabled={!topics || kept.length < 2 || ask.isPending}
          onClick={accept}
          data-testid="whiteboard-ai-accept"
        >
          {t("whiteboardEditor:mindmap.aiAccept")}
        </Button>
      </DialogFooter>
    </>
  );
}
