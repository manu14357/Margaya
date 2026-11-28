import { yDocToJson } from "@margaya/editor-schema";
import type { Editor } from "@tiptap/core";
import { ListTree } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type * as Y from "yjs";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/cn";
import {
  type OutlineHeading,
  outlineFromJson,
} from "@/lib/pages/editor-document";
import { jumpToHeading, usePageHeadings } from "./use-page-headings";

const LEVEL_CLASS: Record<OutlineHeading["level"], string> = {
  1: "ps-1 font-medium text-[13px] text-foreground/80",
  2: "ps-3 text-muted-foreground text-xs",
  3: "ps-6 text-muted-foreground text-xs",
  4: "ps-9 text-muted-foreground text-xs",
  5: "ps-12 text-muted-foreground/90 text-xs",
  6: "ps-15 text-muted-foreground/90 text-xs",
};

type OutlineRowsProps = {
  headings: OutlineHeading[];
  activePos: number | null;
  onJump: (heading: OutlineHeading) => void;
  /** Hidden rows (a closed hover card) stay out of the tab order. */
  tabIndex?: number;
};

/** The heading rows shared by the side pane and the floating outline. */
export function OutlineRows({
  headings,
  activePos,
  onJump,
  tabIndex,
}: OutlineRowsProps) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-px">
      {headings.map((heading) => {
        const active = heading.pos === activePos;
        return (
          <li key={heading.pos}>
            <button
              type="button"
              tabIndex={tabIndex}
              aria-current={active ? "location" : undefined}
              onClick={() => onJump(heading)}
              className={cn(
                "w-full truncate rounded-md py-1 pe-2 text-left outline-none transition-colors duration-150 hover:bg-accent/50 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring",
                LEVEL_CLASS[heading.level],
                active && "font-medium text-foreground",
              )}
            >
              {heading.text}
              {active && (
                <span className="sr-only">
                  {" "}
                  ({t("pages:detail.currentSection")})
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function OutlineEmpty() {
  const { t } = useTranslation();
  return (
    <Empty className="py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ListTree />
        </EmptyMedia>
        <EmptyTitle>{t("pages:outline.empty.title")}</EmptyTitle>
        <EmptyDescription>
          {t("pages:outline.empty.description")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** H1-H6 of the live document; a click jumps to the heading. */
export default function PageOutline({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation();
  const { headings, activePos } = usePageHeadings(editor);

  if (headings.length === 0) return <OutlineEmpty />;

  return (
    <nav aria-label={t("pages:panel.outline")}>
      <OutlineRows
        headings={headings}
        activePos={activePos}
        onJump={(heading) => jumpToHeading(editor, heading)}
      />
    </nav>
  );
}

/** How long typing settles before the canvas outline is rebuilt. */
const CANVAS_OUTLINE_SETTLE_MS = 200;

/**
 * The outline while the page shows its canvas: no editor is mounted, so
 * the headings come from the live document, and a click switches back to
 * the page at that heading's block.
 */
export function CanvasOutline({
  doc,
  onJump,
}: {
  doc: Y.Doc | null;
  onJump: (block: number) => void;
}) {
  const { t } = useTranslation();
  const [headings, setHeadings] = useState<ReturnType<typeof outlineFromJson>>(
    [],
  );
  useEffect(() => {
    if (!doc) {
      setHeadings([]);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const rebuild = () => {
      timer = null;
      try {
        setHeadings(outlineFromJson(yDocToJson(doc)));
      } catch {
        // A document mid-merge can't be read; the next update rebuilds it.
      }
    };
    rebuild();
    const schedule = () => {
      if (timer === null) timer = setTimeout(rebuild, CANVAS_OUTLINE_SETTLE_MS);
    };
    doc.on("update", schedule);
    return () => {
      doc.off("update", schedule);
      if (timer !== null) clearTimeout(timer);
    };
  }, [doc]);

  if (headings.length === 0) return <OutlineEmpty />;

  return (
    <nav aria-label={t("pages:panel.outline")}>
      <OutlineRows
        headings={headings}
        activePos={null}
        onJump={(heading) => {
          const block = headings.find((h) => h.pos === heading.pos)?.block;
          if (block !== undefined) onJump(block);
        }}
      />
    </nav>
  );
}
