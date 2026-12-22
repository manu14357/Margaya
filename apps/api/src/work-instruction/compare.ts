// What changed between two versions. Steps have new ids in every version, so
// they are matched by title first, then by what is left in the same order.
// Pure.

export type ComparableStep = {
  id: string;
  title: string;
  content: string;
  videoUrl: string | null;
  media: readonly { fileId: string; caption?: string | null }[];
  checkKind: string | null;
  checkLabel: string | null;
  required: boolean;
  min: string | null;
  max: string | null;
  unit: string | null;
  options: readonly string[];
  /** Compared as a whole. */
  model?: unknown;
};

export const STEP_CHANGE_FIELDS = [
  "title",
  "content",
  "media",
  "video",
  "check",
  "required",
  "model",
] as const;
export type StepChangeField = (typeof STEP_CHANGE_FIELDS)[number];

export type StepChange = {
  change: "added" | "removed" | "changed" | "moved" | "same";
  /** 1-based places; null where the step doesn't exist. */
  from: { id: string; place: number } | null;
  to: { id: string; place: number } | null;
  fields: StepChangeField[];
};

const key = (title: string) => title.trim().replace(/\s+/g, " ").toLowerCase();

const mediaOf = (step: ComparableStep) =>
  JSON.stringify(
    step.media.map(({ fileId, caption }) => [fileId, caption || ""]),
  );

const checkOf = (step: ComparableStep) =>
  JSON.stringify([
    step.checkKind,
    step.checkLabel,
    step.min,
    step.max,
    step.unit,
    step.options,
  ]);

function changedFields(a: ComparableStep, b: ComparableStep) {
  const fields: StepChangeField[] = [];
  if (a.title !== b.title) fields.push("title");
  if (a.content !== b.content) fields.push("content");
  if (mediaOf(a) !== mediaOf(b)) fields.push("media");
  if (a.videoUrl !== b.videoUrl) fields.push("video");
  if (checkOf(a) !== checkOf(b)) fields.push("check");
  if (a.required !== b.required) fields.push("required");
  if (JSON.stringify(a.model ?? null) !== JSON.stringify(b.model ?? null)) {
    fields.push("model");
  }
  return fields;
}

/** Positions in the longest run of pairs that kept their order. */
function keptOrder(places: readonly number[]): Set<number> {
  const best: number[] = [];
  const previous: number[] = [];
  for (let i = 0; i < places.length; i += 1) {
    best[i] = 1;
    previous[i] = -1;
    for (let j = 0; j < i; j += 1) {
      if (
        (places[j] as number) < (places[i] as number) &&
        (best[j] as number) + 1 > (best[i] as number)
      ) {
        best[i] = (best[j] as number) + 1;
        previous[i] = j;
      }
    }
  }
  let end = best.indexOf(Math.max(0, ...best));
  const kept = new Set<number>();
  while (end >= 0) {
    kept.add(end);
    end = previous[end] as number;
  }
  return kept;
}

/** The steps of `to` in order, with the removed ones where they were. */
export function compareSteps(
  from: readonly ComparableStep[],
  to: readonly ComparableStep[],
): StepChange[] {
  const match = new Map<number, number>();
  const taken = new Set<number>();
  const pair = (test: (a: ComparableStep, b: ComparableStep) => boolean) => {
    to.forEach((step, place) => {
      if (match.has(place)) return;
      const found = from.findIndex(
        (old, index) => !taken.has(index) && test(old, step),
      );
      if (found < 0) return;
      match.set(place, found);
      taken.add(found);
    });
  };
  pair((a, b) => key(a.title) === key(b.title) && a.content === b.content);
  pair((a, b) => key(a.title) === key(b.title));
  // A new title on the same step: its text or pictures stayed.
  pair(
    (a, b) =>
      (a.content !== "" && a.content === b.content) ||
      (a.media.length > 0 && mediaOf(a) === mediaOf(b)),
  );

  const paired = [...match.entries()].sort(([a], [b]) => a - b);
  const kept = keptOrder(paired.map(([, old]) => old));
  const moved = new Set(
    paired.flatMap(([place], index) => (kept.has(index) ? [] : [place])),
  );

  const changes: StepChange[] = to.map((step, place) => {
    const old = match.get(place);
    const before = old === undefined ? undefined : from[old];
    if (old === undefined || !before) {
      return {
        change: "added",
        from: null,
        to: { id: step.id, place: place + 1 },
        fields: [],
      };
    }
    const fields = changedFields(before, step);
    return {
      change:
        fields.length > 0 ? "changed" : moved.has(place) ? "moved" : "same",
      from: { id: before.id, place: old + 1 },
      to: { id: step.id, place: place + 1 },
      fields,
    };
  });
  from.forEach((step, index) => {
    if (taken.has(index)) return;
    const removed: StepChange = {
      change: "removed",
      from: { id: step.id, place: index + 1 },
      to: null,
      fields: [],
    };
    const before = changes.findIndex(
      (change) => change.from !== null && change.from.place > index + 1,
    );
    if (before < 0) changes.push(removed);
    else changes.splice(before, 0, removed);
  });
  return changes;
}
