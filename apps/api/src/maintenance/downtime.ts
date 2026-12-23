// Pure downtime maths. A work center is down from the moment an order with
// impact "down" is raised (or from its actual start when that was corrected
// to an earlier time) until the order is completed. Orders that overlap on
// one work center count once; a cancelled order was a false alarm and counts
// nothing. Machine stops recorded by production arrive with that app.

export type DownWindow = { workCenterId: string; start: Date; end: Date };

/** The window an order holds its work centers down; null when there is none. */
export function downWindowOf(
  order: {
    createdAt: Date;
    actualStart: Date | null;
    actualEnd: Date | null;
    open: boolean;
  },
  now: Date,
): { start: Date; end: Date } | null {
  const start =
    order.actualStart && order.actualStart < order.createdAt
      ? order.actualStart
      : order.createdAt;
  const end = order.open ? now : order.actualEnd;
  return end && end > start ? { start, end } : null;
}

/** Minutes down per work center inside [from, to): overlaps count once. */
export function downtimeMinutes(
  windows: readonly DownWindow[],
  range: { from: Date; to: Date },
): Map<string, number> {
  const byCenter = new Map<string, { start: number; end: number }[]>();
  for (const window of windows) {
    const start = Math.max(window.start.getTime(), range.from.getTime());
    const end = Math.min(window.end.getTime(), range.to.getTime());
    if (end <= start) continue;
    const list = byCenter.get(window.workCenterId) ?? [];
    list.push({ start, end });
    byCenter.set(window.workCenterId, list);
  }
  const out = new Map<string, number>();
  for (const [id, list] of byCenter) {
    list.sort((a, b) => a.start - b.start);
    let total = 0;
    let until = Number.NEGATIVE_INFINITY;
    for (const { start, end } of list) {
      if (end <= until) continue;
      total += end - Math.max(start, until);
      until = end;
    }
    out.set(id, Math.round(total / 60_000));
  }
  return out;
}
