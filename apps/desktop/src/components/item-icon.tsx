// Small line icons for search results, drawn inline so the launcher bundle
// needs no icon library. 16 px, currentColor, decorative (aria-hidden).

const PATHS: Record<string, string> = {
  // A checked box.
  task: "M4 3h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM5.5 8l2 2 3-4",
  // Three board columns.
  project: "M3 3h10v10H3zM6.5 3v10M9.5 3v10",
  // A page with a folded corner.
  page: "M4 2h5l3 3v9H4zM9 2v3h3M6 8h4M6 10.5h4",
  // A circular arrow.
  cycle: "M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5",
  // Stacked boxes.
  module: "M2.5 9h5v4.5h-5zM8.5 9h5v4.5h-5zM5.5 3h5v4.5h-5z",
  // Layers.
  view: "M8 2.5 14 6 8 9.5 2 6zM2 9l6 3.5L14 9",
  // An inbox tray.
  intake: "M2.5 9h3l1 2h3l1-2h3M3.5 3.5h9l1 5.5v4.5h-11V9z",
  // A speech bubble.
  comment: "M3 3.5h10v7H7l-3 2.5v-2.5H3z",
  // A lightning bolt.
  activity: "M9 2 4 9h4l-1 5 5-7H8z",
  // Two people.
  workspace:
    "M6 7.5a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5M10.5 3.2a2.2 2.2 0 0 1 0 4.1M12 9.7c1.2.4 2 1.6 2 3.3",
  // A shape on a board.
  whiteboard: "M2.5 3h11v8h-11zM5 13.5h6M5 8.5 7 6l1.5 1.5L11 5",
  // A gear for the shop floor.
  production:
    "M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M12.2 3.8l-1.4 1.4M5.2 10.8l-1.4 1.4",
  // A box.
  items: "M8 2.2 13.5 5v6L8 13.8 2.5 11V5zM2.5 5 8 7.8 13.5 5M8 7.8v6",
  // A shopping cart.
  purchasing: "M2 3h1.8l1.5 7h6.4l1.3-5H4.3M6 13.2h.01M11 13.2h.01",
  // A price tag.
  sales: "M8.5 2.5h5v5l-6 6-5-5zM11 5h.01",
  // Shelves.
  stock:
    "M2.5 2.5v11M13.5 2.5v11M2.5 7.5h11M2.5 12.5h11M5 4.5h3v3H5zM8.5 10h2.5v2.5H8.5z",
  // A shield with a tick.
  quality: "M8 2 13 4v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4zM5.8 8l1.6 1.6 2.8-3",
  // A wrench.
  maintenance:
    "M10.5 2.5a3.2 3.2 0 0 0-3 4.3L2.5 11.8l1.7 1.7 5-5a3.2 3.2 0 0 0 4.2-3.9l-2 2-1.7-.3-.3-1.7 2-2a3.2 3.2 0 0 0-.9-.1z",
  // A headset.
  service:
    "M3 9.5V8a5 5 0 0 1 10 0v1.5M3 9h2v3.5H3.5L3 12zM13 9h-2v3.5h1.5l.5-.5zM11.5 12.5 9 14",
  // A person.
  people:
    "M8 7.5A2.4 2.4 0 1 0 8 2.7a2.4 2.4 0 0 0 0 4.8zM3.5 13.5c0-2.6 2-4 4.5-4s4.5 1.4 4.5 4",
  // A sheet with lines.
  record: "M3.5 2.5h9v11h-9zM5.5 5.5h5M5.5 8h5M5.5 10.5h3",
  // A dot in a circle, for anything else.
  other: "M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM8 7.25v1.5",
};

export function ItemIcon({ kind }: { kind: string }) {
  const path = PATHS[kind] ?? PATHS.other;
  return (
    <svg
      className="item-icon"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
}
