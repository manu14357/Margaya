import type {
  Active,
  Announcements,
  DndContextProps,
  Over,
  UniqueIdentifier,
} from "@dnd-kit/core";
import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

type NameOf = (id: UniqueIdentifier) => string | null | undefined;

type Sortable = { index: number; items: unknown[] };

const sortableOf = (over: Over): Sortable | undefined =>
  over.data.current?.sortable as Sortable | undefined;

/**
 * What a drag context says to a screen reader, in the person's language. The
 * library's own words are English and read out record ids. `nameOf` names a
 * dragged item or a place; without a name an item is "Item" and a place its
 * position in the list.
 *
 * `keyboard: false` for a context that only a pointer can use: it must not
 * tell people to press Space.
 */
export function useDndAccessibility({
  nameOf,
  keyboard = true,
}: {
  nameOf?: NameOf;
  keyboard?: boolean;
} = {}): NonNullable<DndContextProps["accessibility"]> {
  const { t } = useTranslation();
  const latestNameOf = useRef(nameOf);
  latestNameOf.current = nameOf;

  return useMemo(() => {
    if (!keyboard) {
      const silent = () => undefined;
      return {
        announcements: {
          onDragStart: silent,
          onDragOver: silent,
          onDragEnd: silent,
          onDragCancel: silent,
        },
        screenReaderInstructions: { draggable: "" },
      };
    }
    const itemName = (active: Active) =>
      latestNameOf.current?.(active.id) || t("common:dnd.item");
    // An item counts as over itself until it reaches another place.
    const placeName = (active: Active, over: Over | null) => {
      if (!over || over.id === active.id) return null;
      const name = latestNameOf.current?.(over.id);
      if (name) return name;
      const sortable = sortableOf(over);
      return sortable
        ? t("common:dnd.position", {
            position: sortable.index + 1,
            total: sortable.items.length,
          })
        : null;
    };
    const announcements: Announcements = {
      onDragStart: ({ active }) =>
        t("common:dnd.pickedUp", { item: itemName(active) }),
      onDragOver: ({ active, over }) => {
        const place = placeName(active, over);
        return place
          ? t("common:dnd.over", { item: itemName(active), place })
          : undefined;
      },
      onDragEnd: ({ active, over }) => {
        const place = placeName(active, over);
        return place
          ? t("common:dnd.droppedAt", { item: itemName(active), place })
          : t("common:dnd.dropped", { item: itemName(active) });
      },
      onDragCancel: () => t("common:dnd.cancelled"),
    };
    return {
      announcements,
      screenReaderInstructions: { draggable: t("common:dnd.help") },
    };
  }, [t, keyboard]);
}
