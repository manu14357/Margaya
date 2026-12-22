import { useTranslation } from "react-i18next";
import { limitsText } from "@/components/quality/inspection/inspection-labels";
import type { Balloon, DrawingFeature } from "@/fetchers/quality/drawing";

export const FEATURES = [
  "linear",
  "diameter",
  "radius",
  "angle",
  "chamfer",
  "thread",
  "roughness",
  "geometric",
  "note",
  "other",
] as const satisfies readonly DrawingFeature[];

export const DRAWING_UNITS = ["mm", "in"] as const;
export const TOLERANCE_CLASSES = ["f", "m", "c", "v"] as const;
/** Files a drawing can be made of. */
export const SHEET_FILES =
  ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";
export const MODEL_FILES =
  ".step,.stp,.iges,.igs,.brep,.brp,.glb,.gltf,.stl,.obj,.3mf";

/** Below this a finding asks for a second look. */
export const LOW_CONFIDENCE = 0.7;
export const isUnsure = (balloon: Balloon) =>
  balloon.state === "proposed" &&
  balloon.confidence !== null &&
  balloon.confidence < LOW_CONFIDENCE;

export function useDrawingLabels() {
  const { t } = useTranslation();
  const feature: Record<DrawingFeature, string> = {
    linear: t("quality:drawings.feature.linear"),
    diameter: t("quality:drawings.feature.diameter"),
    radius: t("quality:drawings.feature.radius"),
    angle: t("quality:drawings.feature.angle"),
    chamfer: t("quality:drawings.feature.chamfer"),
    thread: t("quality:drawings.feature.thread"),
    roughness: t("quality:drawings.feature.roughness"),
    geometric: t("quality:drawings.feature.geometric"),
    note: t("quality:drawings.feature.note"),
    other: t("quality:drawings.feature.other"),
  };
  const change: Record<NonNullable<Balloon["change"]>, string> = {
    added: t("quality:drawings.change.added"),
    changed: t("quality:drawings.change.changed"),
    removed: t("quality:drawings.change.removed"),
    check: t("quality:drawings.change.check"),
  };
  const source: Record<Balloon["source"], string> = {
    hand: t("quality:drawings.source.hand"),
    text: t("quality:drawings.source.text"),
    ai: t("quality:drawings.source.ai"),
    model: t("quality:drawings.source.model"),
  };
  const toleranceClass = {
    f: t("quality:drawings.tolerance.f"),
    m: t("quality:drawings.tolerance.m"),
    c: t("quality:drawings.tolerance.c"),
    v: t("quality:drawings.tolerance.v"),
  };
  /** "9.9 – 10.1 mm", or that it is a look or a gauge. */
  const checkText = (
    row: Pick<Balloon, "kind" | "lowerLimit" | "upperLimit" | "unit">,
  ) =>
    row.kind === "pass_fail"
      ? t("quality:plans.kind.pass_fail")
      : limitsText(row.lowerLimit, row.upperLimit, row.unit) ||
        t("quality:plans.noLimits");
  return { feature, change, source, toleranceClass, checkText };
}
