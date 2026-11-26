import type { AnyExtension } from "@tiptap/core";
import { getSchema } from "@tiptap/core";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import type { Schema } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { BookmarkCard } from "./bookmark.js";
import { Callout } from "./callout.js";
import { PageDatabase } from "./database/node.js";
import { DateChip } from "./date-chip.js";
import { MargayaImage } from "./image.js";
import { MathBlock, MathInline } from "./math.js";
import { CUSTOM_NODES, StandaloneInlineTags } from "./nodes.js";
import { SyncedPage } from "./synced-page.js";
import { MargayaTable } from "./table.js";
import {
  AlignedHeading,
  AlignedParagraph,
  HighlightMark,
  TextAlignment,
  TextColorMark,
} from "./text-style.js";
import { ToggleBlock } from "./toggle.js";
import { WhiteboardEmbed } from "./whiteboard-embed.js";

/**
 * The headless page document schema: a superset of the web page editor's
 * schema. StarterKit's paragraph and heading (H1-H6) are swapped for
 * versions that write their alignment; no trailing node, and editor-only
 * plugins are left out.
 */
export function createPageExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      paragraph: false,
      heading: false,
      trailingNode: false,
      undoRedo: false,
      dropcursor: false,
      gapcursor: false,
      listKeymap: false,
    }),
    AlignedParagraph,
    AlignedHeading,
    TextAlignment,
    TextColorMark,
    HighlightMark,
    ToggleBlock,
    TaskList,
    TaskItem.configure({ nested: true }),
    MargayaImage,
    MargayaTable,
    TableRow,
    TableHeader,
    TableCell,
    Callout,
    ...CUSTOM_NODES,
    StandaloneInlineTags,
    PageDatabase,
    BookmarkCard,
    MathBlock,
    MathInline,
    DateChip,
    WhiteboardEmbed,
    SyncedPage,
  ];
}

let cachedExtensions: AnyExtension[] | null = null;
let cachedSchema: Schema | null = null;

export function pageExtensions(): AnyExtension[] {
  cachedExtensions ??= createPageExtensions();
  return cachedExtensions;
}

/** The ProseMirror schema of a page document (built once). */
export function pageSchema(): Schema {
  cachedSchema ??= getSchema(pageExtensions());
  return cachedSchema;
}
