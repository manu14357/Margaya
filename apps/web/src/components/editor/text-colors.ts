import type { TextColor } from "@margaya/editor-schema";
import type { TFunction } from "i18next";

// The page palette's names and sample classes (styled in page-editor.css),
// shared by the slash menu and the colour menu.

/** A text colour sample's class. */
export function textColorClass(color: TextColor): string {
  return `margaya-text-color-${color}`;
}

/** A highlight sample's class. */
export function highlightClass(color: TextColor): string {
  return `margaya-highlight-${color}`;
}

/** A colour's name, e.g. "Red". */
export function colorLabel(t: TFunction, color: TextColor): string {
  switch (color) {
    case "gray":
      return t("pages:editor.colors.gray");
    case "brown":
      return t("pages:editor.colors.brown");
    case "red":
      return t("pages:editor.colors.red");
    case "orange":
      return t("pages:editor.colors.orange");
    case "yellow":
      return t("pages:editor.colors.yellow");
    case "green":
      return t("pages:editor.colors.green");
    case "teal":
      return t("pages:editor.colors.teal");
    case "blue":
      return t("pages:editor.colors.blue");
    case "purple":
      return t("pages:editor.colors.purple");
    case "pink":
      return t("pages:editor.colors.pink");
  }
}
