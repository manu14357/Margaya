import { TEXT_COLORS, type TextColor, textColor } from "@margaya/editor-schema";
import type { Editor } from "@tiptap/core";
import { Baseline, Check, ChevronDown } from "lucide-react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import { colorLabel, highlightClass, textColorClass } from "./text-colors";

/** The selection's text colour and highlight (null: none). */
export function currentColors(editor: Editor): {
  text: TextColor | null;
  highlight: TextColor | null;
} {
  return {
    text: textColor(editor.getAttributes("textColor").color),
    highlight: textColor(editor.getAttributes("highlight").color),
  };
}

const SWATCH =
  "relative size-7 justify-center rounded-md border border-border/80 p-0 font-semibold text-xs pointer-coarse:size-11";

type TextColorMenuProps = {
  editor: Editor;
  /** The trigger element, e.g. a toolbar button; a plain button otherwise. */
  trigger?: ReactElement;
  className?: string;
};

/**
 * "A ▾": the text colour and background highlight palette for the
 * selection. Colours are names; the theme decides the exact shade, so they
 * read in light and dark. Each swatch is labelled, never colour alone.
 */
export default function TextColorMenu({
  editor,
  trigger,
  className,
}: TextColorMenuProps) {
  const { t } = useTranslation();
  if (!editor.schema.marks.textColor || !editor.schema.marks.highlight) {
    return null;
  }
  const current = currentColors(editor);
  const chain = () => editor.chain().focus();

  const swatch = (
    key: string,
    label: string,
    className: string,
    selected: boolean,
    run: () => void,
  ) => (
    <DropdownMenuItem
      key={key}
      aria-label={label}
      title={label}
      className={cn(SWATCH, className)}
      onClick={run}
    >
      <span aria-hidden="true">A</span>
      {selected && (
        <Check
          aria-hidden="true"
          className="absolute -top-1 -right-1 size-3 rounded-full bg-popover text-foreground"
        />
      )}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={trigger ?? <button type="button" />}
        aria-label={t("pages:editor.colors.menu")}
        title={t("pages:editor.colors.menu")}
        className={cn(
          "group/text-color inline-flex h-7 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-foreground outline-none transition-colors duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent",
          className,
        )}
      >
        <Baseline
          aria-hidden="true"
          className={cn(
            "size-4",
            current.text && textColorClass(current.text),
            current.highlight && highlightClass(current.highlight),
          )}
        />
        <ChevronDown
          aria-hidden="true"
          className="size-3 text-muted-foreground transition-transform duration-150 group-data-popup-open/text-color:rotate-180 motion-reduce:transition-none"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {t("pages:editor.slash.commands.text-color")}
          </DropdownMenuLabel>
          <div className="grid grid-cols-6 gap-1 px-2 pb-2">
            {swatch(
              "text-default",
              t("pages:editor.slash.commands.text-color-default"),
              "margaya-text-color-default",
              current.text === null,
              () => chain().unsetTextColor().run(),
            )}
            {TEXT_COLORS.map((color) =>
              swatch(
                `text-${color}`,
                t("pages:editor.slash.commands.text-color-item", {
                  color: colorLabel(t, color),
                }),
                textColorClass(color),
                current.text === color,
                () => chain().setTextColor(color).run(),
              ),
            )}
          </div>
        </DropdownMenuGroup>
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {t("pages:editor.slash.commands.highlight")}
          </DropdownMenuLabel>
          <div className="grid grid-cols-6 gap-1 px-2 pb-2">
            {swatch(
              "highlight-none",
              t("pages:editor.slash.commands.highlight-none"),
              "margaya-highlight-none",
              current.highlight === null,
              () => chain().unsetHighlight().run(),
            )}
            {TEXT_COLORS.map((color) =>
              swatch(
                `highlight-${color}`,
                t("pages:editor.slash.commands.highlight-item", {
                  color: colorLabel(t, color),
                }),
                highlightClass(color),
                current.highlight === color,
                () => chain().setHighlight(color).run(),
              ),
            )}
          </div>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
