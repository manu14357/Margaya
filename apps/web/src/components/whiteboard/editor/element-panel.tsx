// These components read the board controller while rendering. It is a
// mutable object whose identity never changes, so compiler memoisation would
// freeze those reads.
"use no memo";

import {
  type AttachmentElement,
  type BoardElement,
  type BookmarkElement,
  FRAME_PRESETS,
  type FrameElement,
  type FramePresetId,
  fileBadge,
  formatFileSize,
  framePresetOf,
  type NoteElement,
  type NoteShadow,
  updateElement,
} from "@margaya/whiteboard";
import { Download, ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { BoardController } from "./controller";
import { cardLink } from "./media";
import { Swatches } from "./properties-panel";
import type { PanelProperty } from "./property-capabilities";

// Properties panel sections for notes (card colour and shadow), frames (size
// presets) and file and link cards. The panel shows each when the selection
// supports its property (see property-capabilities.ts).

/** Note backgrounds: a plain card, then the sticky note colours. */
export const NOTE_COLORS = [
  "#ffffff",
  "#fff3bf",
  "#fed7aa",
  "#fecdd3",
  "#d9f99d",
  "#bae6fd",
  "#ddd6fe",
  "#f3f4f6",
];

const SHADOW_KEYS: Record<NoteShadow, string> = {
  none: "whiteboardEditor:note.shadowNone",
  soft: "whiteboardEditor:note.shadowSoft",
  float: "whiteboardEditor:note.shadowFloat",
  paper: "whiteboardEditor:note.shadowPaper",
};

const PRESET_KEYS: Record<FramePresetId, string> = {
  square: "whiteboardEditor:frame.presetSquare",
  standard: "whiteboardEditor:frame.presetStandard",
  wide: "whiteboardEditor:frame.presetWide",
  a4Portrait: "whiteboardEditor:frame.presetA4Portrait",
  a4Landscape: "whiteboardEditor:frame.presetA4Landscape",
  mobile: "whiteboardEditor:frame.presetMobile",
};

const MIN_FRAME = 40;
const MAX_FRAME = 20_000;

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 font-medium text-[11px] text-muted-foreground">
        {label}
      </legend>
      {children}
    </fieldset>
  );
}

function editable<E extends BoardElement>(elements: readonly E[]): E[] {
  return elements.filter((element) => !element.locked);
}

/** The one value every element shares, or null. */
function shared<T>(values: readonly T[]): T | null {
  const [first, ...rest] = values;
  return first !== undefined && rest.every((value) => value === first)
    ? first
    : null;
}

/** A frame resized to `size` around its centre, as one edit. */
export function resizeFrame(
  frame: FrameElement,
  size: { width: number; height: number },
  userId: string | null,
): FrameElement {
  const width = Math.round(
    Math.min(MAX_FRAME, Math.max(MIN_FRAME, size.width)),
  );
  const height = Math.round(
    Math.min(MAX_FRAME, Math.max(MIN_FRAME, size.height)),
  );
  return updateElement(
    frame,
    {
      width,
      height,
      // The top-left corner stays put, so the title and contents stay put.
    },
    { userId },
  );
}

function FrameSize({ c, frame }: { c: BoardController; frame: FrameElement }) {
  const { t } = useTranslation();
  const id = useId();
  const preset = framePresetOf(frame.width, frame.height);
  const [width, setWidth] = useState(String(Math.round(frame.width)));
  const [height, setHeight] = useState(String(Math.round(frame.height)));
  useEffect(() => {
    setWidth(String(Math.round(frame.width)));
    setHeight(String(Math.round(frame.height)));
  }, [frame.width, frame.height]);

  const apply = (size: { width: number; height: number }) => {
    if (frame.locked || !Number.isFinite(size.width + size.height)) return;
    const next = resizeFrame(frame, size, c.userId);
    if (next.width === frame.width && next.height === frame.height) return;
    c.commit([next]);
  };
  const applyTyped = () =>
    apply({ width: Number(width), height: Number(height) });

  return (
    <Section label={t("whiteboardEditor:frame.size")}>
      <select
        aria-label={t("whiteboardEditor:frame.preset")}
        value={preset}
        disabled={frame.locked}
        onChange={(event) => {
          const choice = FRAME_PRESETS.find(
            (option) => option.id === event.target.value,
          );
          if (choice) apply(choice);
        }}
        className="h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
        data-testid="whiteboard-frame-preset"
      >
        {FRAME_PRESETS.map((option) => (
          <option key={option.id} value={option.id}>
            {t(PRESET_KEYS[option.id])}
          </option>
        ))}
        <option value="custom">
          {t("whiteboardEditor:frame.presetCustom")}
        </option>
      </select>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          applyTyped();
        }}
      >
        <label htmlFor={`${id}-w`} className="sr-only">
          {t("whiteboardEditor:frame.width")}
        </label>
        <Input
          id={`${id}-w`}
          type="number"
          inputMode="numeric"
          min={MIN_FRAME}
          max={MAX_FRAME}
          value={width}
          disabled={frame.locked}
          onChange={(event) => setWidth(event.target.value)}
          onBlur={applyTyped}
          title={t("whiteboardEditor:frame.width")}
          data-testid="whiteboard-frame-width"
        />
        <span aria-hidden="true" className="text-muted-foreground text-xs">
          ×
        </span>
        <label htmlFor={`${id}-h`} className="sr-only">
          {t("whiteboardEditor:frame.height")}
        </label>
        <Input
          id={`${id}-h`}
          type="number"
          inputMode="numeric"
          min={MIN_FRAME}
          max={MAX_FRAME}
          value={height}
          disabled={frame.locked}
          onChange={(event) => setHeight(event.target.value)}
          onBlur={applyTyped}
          title={t("whiteboardEditor:frame.height")}
          data-testid="whiteboard-frame-height"
        />
      </form>
    </Section>
  );
}

function AttachmentSection({
  attachment,
  onDownload,
}: {
  attachment: AttachmentElement;
  onDownload?: (element: AttachmentElement) => void;
}) {
  const { t } = useTranslation();
  const detail = [
    formatFileSize(attachment.size),
    fileBadge(attachment.name, attachment.mimeType),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Section label={t("whiteboardEditor:media.fileSection")}>
      <p className="truncate text-sm" title={attachment.name}>
        {attachment.name}
      </p>
      {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
      {onDownload && (
        <Button
          size="sm"
          variant="outline"
          className="justify-start"
          disabled={!attachment.assetId}
          onClick={() => onDownload(attachment)}
          data-testid="whiteboard-attachment-download"
        >
          <Download aria-hidden="true" />
          {t("whiteboardEditor:media.download")}
        </Button>
      )}
    </Section>
  );
}

function BookmarkSection({
  c,
  bookmark,
  onOpenLink,
}: {
  c: BoardController;
  bookmark: BookmarkElement;
  onOpenLink?: (url: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [url, setUrl] = useState(bookmark.url);
  const [title, setTitle] = useState(bookmark.title);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setUrl(bookmark.url);
    setTitle(bookmark.title);
    setInvalid(false);
  }, [bookmark.url, bookmark.title]);

  const save = () => {
    if (bookmark.locked) return;
    const link = cardLink(url);
    if (!link) {
      setInvalid(true);
      return;
    }
    const nextTitle = title.trim().slice(0, 500);
    if (link === bookmark.url && nextTitle === bookmark.title) return;
    c.patch([bookmark], {
      url: link,
      title: nextTitle,
      // A new address makes the old description wrong.
      ...(link !== bookmark.url ? { description: "" } : {}),
    });
  };

  return (
    <Section label={t("whiteboardEditor:media.linkSection")}>
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label htmlFor={`${id}-url`} className="sr-only">
          {t("whiteboardEditor:media.linkUrl")}
        </label>
        <Input
          id={`${id}-url`}
          value={url}
          maxLength={2048}
          inputMode="url"
          disabled={bookmark.locked}
          aria-invalid={invalid || undefined}
          title={t("whiteboardEditor:media.linkUrl")}
          onChange={(event) => {
            setUrl(event.target.value);
            setInvalid(false);
          }}
          onBlur={save}
          data-testid="whiteboard-bookmark-url"
        />
        {invalid && (
          <p className="text-destructive-foreground text-xs">
            {t("whiteboardEditor:media.invalid")}
          </p>
        )}
        <label htmlFor={`${id}-title`} className="sr-only">
          {t("whiteboardEditor:media.linkTitle")}
        </label>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={500}
          disabled={bookmark.locked}
          placeholder={t("whiteboardEditor:media.linkTitlePlaceholder")}
          title={t("whiteboardEditor:media.linkTitle")}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={save}
          data-testid="whiteboard-bookmark-title"
        />
        {/* Enter in either field saves. */}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
      {onOpenLink && (
        <Button
          size="sm"
          variant="outline"
          className="justify-start"
          onClick={() => onOpenLink(bookmark.url)}
          data-testid="whiteboard-bookmark-open"
        >
          <ExternalLink aria-hidden="true" />
          {t("whiteboardEditor:media.openLink")}
        </Button>
      )}
    </Section>
  );
}

/**
 * The note, frame size, file and link sections for `selected`. `show` says
 * which properties the selection supports.
 */
export function ElementSections({
  c,
  selected,
  show,
  part,
  onDownload,
  onOpenLink,
}: {
  c: BoardController;
  selected: readonly BoardElement[];
  show: (property: PanelProperty) => boolean;
  /** "colour" sits with the colours, "card" with the outline, "item" last. */
  part: "colour" | "card" | "item";
  onDownload?: (element: AttachmentElement) => void;
  onOpenLink?: (url: string) => void;
}) {
  const { t } = useTranslation();
  const notes = selected.filter(
    (element): element is NoteElement => element.type === "note",
  );
  if (part === "colour") {
    if (!show("noteColor") || notes.length === 0) return null;
    return (
      <Section label={t("whiteboardEditor:note.color")}>
        <Swatches
          label={t("whiteboardEditor:note.color")}
          colors={NOTE_COLORS}
          value={shared(notes.map((note) => note.fillColor))}
          onChange={(fillColor) =>
            c.patch(editable(notes), { fillColor, fillStyle: "solid" })
          }
        />
      </Section>
    );
  }
  if (part === "card") {
    if (!show("noteShadow") || notes.length === 0) return null;
    const value = shared(notes.map((note) => note.shadow));
    return (
      <Section label={t("whiteboardEditor:note.shadow")}>
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("whiteboardEditor:note.shadow")}
          value={value === null ? [] : [value]}
          onValueChange={(values) => {
            const next = values[0] as NoteShadow | undefined;
            if (next) c.patch(editable(notes), { shadow: next });
          }}
          className="w-full flex-wrap"
        >
          {(Object.keys(SHADOW_KEYS) as NoteShadow[]).map((shadow) => (
            <Toggle
              key={shadow}
              value={shadow}
              className="flex-auto px-1.5"
              data-testid={`whiteboard-note-shadow-${shadow}`}
            >
              {t(SHADOW_KEYS[shadow])}
            </Toggle>
          ))}
        </ToggleGroup>
      </Section>
    );
  }
  const [only] = selected;
  if (selected.length !== 1 || !only) return null;
  if (only.type === "frame" && show("frameSize"))
    return <FrameSize c={c} frame={only} />;
  if (only.type === "attachment" && show("attachment"))
    return <AttachmentSection attachment={only} onDownload={onDownload} />;
  if (only.type === "bookmark" && show("bookmark"))
    return <BookmarkSection c={c} bookmark={only} onOpenLink={onOpenLink} />;
  return null;
}
