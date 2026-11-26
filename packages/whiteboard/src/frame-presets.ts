// Ready-made frame sizes, in board units (one unit is one CSS pixel at 100%
// zoom): common slide and screen proportions, an A4 sheet at 96 dpi and a
// phone screen. A frame keeps only its width and height, so a preset is
// recognised again from its size.

export const FRAME_PRESETS = [
  { id: "square", width: 800, height: 800 },
  { id: "standard", width: 1024, height: 768 },
  { id: "wide", width: 1280, height: 720 },
  { id: "a4Portrait", width: 794, height: 1123 },
  { id: "a4Landscape", width: 1123, height: 794 },
  { id: "mobile", width: 390, height: 844 },
] as const;

export type FramePresetId = (typeof FRAME_PRESETS)[number]["id"];

export function framePreset(id: FramePresetId) {
  return FRAME_PRESETS.find((preset) => preset.id === id) ?? FRAME_PRESETS[2];
}

/** The preset a frame of this size matches (to the nearest unit), or "custom". */
export function framePresetOf(
  width: number,
  height: number,
): FramePresetId | "custom" {
  const match = FRAME_PRESETS.find(
    (preset) =>
      Math.abs(preset.width - width) < 1 &&
      Math.abs(preset.height - height) < 1,
  );
  return match ? match.id : "custom";
}
