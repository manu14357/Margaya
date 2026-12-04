import type { PaletteGroup } from "./palette-types";

// What the palette offers on a shared device: the places the device can
// open (projects, All tasks, search, task views and tasks), creating a task,
// commands on the open task, the theme and the shortcut list. Everything
// else leads to a page or a route a device session can't use.
const DEVICE_ITEMS: ReadonlySet<string> = new Set([
  "projects",
  "all-tasks",
  "search",
  "create-task",
  "keyboard-shortcuts",
]);
const DEVICE_ITEM_PREFIXES = [
  "theme-",
  "project:",
  "task:",
  "view:",
  "task-command:",
];

export function devicePaletteItem(value: string): boolean {
  return (
    DEVICE_ITEMS.has(value) ||
    DEVICE_ITEM_PREFIXES.some((prefix) => value.startsWith(prefix))
  );
}

/** The groups narrowed to what a shared device can run; empty ones go. */
export function limitPaletteToDevice(groups: PaletteGroup[]): PaletteGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => devicePaletteItem(item.value)),
    }))
    .filter((group) => group.items.length > 0);
}
