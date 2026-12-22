import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  Balloon,
  CreateBalloonInput,
  Drawing,
  SheetCallout,
  UpdateBalloonInput,
} from "@/fetchers/quality/drawing";
import {
  useAddBalloon,
  useBalloonActions,
  useUpdateBalloon,
} from "@/hooks/queries/quality/use-drawings";
import { toast } from "@/lib/toast";
import { errorText } from "../quality/quality-states";
import type { SheetPoint } from "./drawing-sheet";

/** How far from a callout a press still means that callout. */
const NEAR = 0.04;
/** Room between a balloon and the text it stands beside. */
const BESIDE = 0.028;

const between = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** The callout a point is on or right beside. */
export function calloutAt(
  callouts: readonly SheetCallout[],
  page: number,
  point: SheetPoint,
): SheetCallout | null {
  let best: SheetCallout | null = null;
  let nearest = NEAR;
  for (const callout of callouts) {
    if (callout.page !== page) continue;
    const { box } = callout;
    const away = Math.hypot(
      point.x - between(point.x, box.x, box.x + box.width),
      point.y - between(point.y, box.y, box.y + box.height),
    );
    if (away < nearest) {
      nearest = away;
      best = callout;
    }
  }
  return best;
}

/** A new balloon at a point, with what the callout there says. */
export function balloonAt(
  callouts: readonly SheetCallout[],
  page: number,
  point: SheetPoint,
): CreateBalloonInput {
  const callout = calloutAt(callouts, page, point);
  if (!callout) return { place: { page, ...point } };
  const { box, dimension } = callout;
  const onText =
    point.x >= box.x &&
    point.x <= box.x + box.width &&
    point.y >= box.y &&
    point.y <= box.y + box.height;
  // On the text itself the balloon would hide what it is about.
  const place = onText
    ? {
        x: between(
          box.x > BESIDE * 1.5 ? box.x - BESIDE : box.x + box.width + BESIDE,
          0,
          1,
        ),
        y: box.y + box.height / 2,
      }
    : point;
  return {
    place: { page, ...place },
    boxes: [{ page, ...box }],
    text: callout.text,
    ...(dimension && {
      text: dimension.text,
      feature: dimension.feature,
      kind: dimension.kind,
      quantity: dimension.quantity,
      nominal: dimension.nominal,
      lowerLimit: dimension.lowerLimit,
      upperLimit: dimension.upperLimit,
      unit: dimension.unit,
    }),
  };
}

/** The decisions that put balloons back as they were before a removal. */
export function backAsBefore(before: readonly Balloon[]) {
  const kept = before.filter((row) => row.state === "kept");
  // What a "no" had settled is settled by "no" again.
  const said = (row: Balloon) =>
    row.change === "removed" || row.previous?.restored === true;
  return {
    reopen: before.map((row) => row.id),
    accept: kept.filter((row) => !said(row)).map((row) => row.id),
    reject: kept.filter(said).map((row) => row.id),
  };
}

/** Choosing and changing the balloons of a drawing, each with its undo. */
export function useBalloonEditor(workspaceId: string, drawing: Drawing) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]);
  /** Just placed without a callout to read: its text is typed first. */
  const [typing, setTyping] = useState<string | null>(null);
  const add = useAddBalloon(workspaceId, drawing.id);
  const update = useUpdateBalloon(workspaceId, drawing.id);
  const actions = useBalloonActions(workspaceId, drawing.id);

  const shown = useMemo(
    () =>
      drawing.balloons
        .filter((balloon) => balloon.state !== "removed")
        .sort((a, b) => a.number - b.number),
    [drawing.balloons],
  );
  // A balloon a colleague took off can't stay chosen.
  const chosen = shown.filter((balloon) => selected.includes(balloon.id));
  const failed = (error: unknown) =>
    toast.error(errorText(error, t("quality:toast.saveError")));
  const undone = (title: string, onClick: () => void) =>
    toast.success(title, {
      action: { label: t("common:actions.undo"), onClick },
    });

  const select = (id: string | null, more: boolean) => {
    setTyping(null);
    setSelected((current) => {
      if (!id) return [];
      if (!more) return [id];
      return current.includes(id)
        ? current.filter((other) => other !== id)
        : [...current, id];
    });
  };

  const save = (id: string, body: UpdateBalloonInput) =>
    update.mutate({ id, body }, { onError: failed });

  const place = (body: CreateBalloonInput) =>
    add.mutate(body, {
      onSuccess: (balloon) => {
        setSelected([balloon.id]);
        setTyping(balloon.text ? null : balloon.id);
      },
      onError: failed,
    });

  const decide = (ids: string[], accept: boolean) =>
    actions.decide.mutate(accept ? { accept: ids } : { reject: ids }, {
      onSuccess: () =>
        undone(
          accept
            ? t("quality:drawings.toast.accepted", { count: ids.length })
            : t("quality:drawings.toast.dismissed", { count: ids.length }),
          () => actions.decide.mutate({ reopen: ids }, { onError: failed }),
        ),
      onError: failed,
    });

  const remove = (rows: Balloon[]) => {
    if (rows.length === 0) return;
    actions.remove.mutate(
      rows.map((row) => row.id),
      {
        onSuccess: () => {
          setSelected([]);
          undone(
            t("quality:drawings.toast.removed", { count: rows.length }),
            () =>
              actions.decide.mutate(backAsBefore(rows), { onError: failed }),
          );
        },
        onError: failed,
      },
    );
  };

  /** Into the lowest number, the one people met first on the sheet. */
  const merge = (rows: Balloon[]) => {
    const [target, ...others] = [...rows].sort((a, b) => a.number - b.number);
    if (!target || others.length === 0) return;
    actions.merge.mutate(
      { targetId: target.id, otherIds: others.map((row) => row.id) },
      {
        onSuccess: () => {
          setSelected([target.id]);
          undone(
            t("quality:drawings.toast.merged", { number: target.number }),
            async () => {
              try {
                await update.mutateAsync({
                  id: target.id,
                  body: {
                    text: target.text,
                    boxes: target.boxes,
                    quantity: target.quantity,
                    nominal: target.nominal,
                    lowerLimit: target.lowerLimit,
                    upperLimit: target.upperLimit,
                    unit: target.unit,
                    note: target.note,
                  },
                });
                await actions.decide.mutateAsync(backAsBefore(others));
              } catch (error) {
                failed(error);
              }
            },
          );
        },
        onError: failed,
      },
    );
  };

  const renumber = () =>
    actions.renumber.mutate(undefined, {
      onSuccess: () => toast.success(t("quality:drawings.toast.renumbered")),
      onError: failed,
    });

  return {
    shown,
    chosen,
    typing,
    select,
    save,
    place,
    decide,
    remove,
    merge,
    renumber,
    busy:
      actions.remove.isPending ||
      actions.merge.isPending ||
      actions.decide.isPending ||
      actions.renumber.isPending,
  };
}
