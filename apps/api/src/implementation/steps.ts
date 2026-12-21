import type { WorkspaceKind } from "@margaya/apps";

// The implementation hub's core steps, per workspace type. Module steps come
// from each module's own setup checklist (module-help/), so a module's first
// steps are written once. Pure data, for tests.

export const MANUAL_STEP_KEYS = [
  "reviewRoles",
  "trainPeople",
  "goLive",
] as const;
export type ManualStepKey = (typeof MANUAL_STEP_KEYS)[number];

export type CoreSectionKey = "workspace" | "work" | "plant" | "golive";

export type CoreStep = { key: string; manual?: true };

const WORKSPACE_STEPS: CoreStep[] = [
  { key: "invitePeople" },
  { key: "reviewRoles", manual: true },
];
const PLANT_WORKSPACE_STEPS: CoreStep[] = [
  { key: "companyProfile" },
  ...WORKSPACE_STEPS,
];
const WORK_STEPS: CoreStep[] = [
  { key: "firstProject" },
  { key: "firstTask" },
  { key: "firstPage" },
];
const PLANT_STEPS: CoreStep[] = [{ key: "site" }, { key: "apps" }];
const GOLIVE_STEPS: CoreStep[] = [
  { key: "trainPeople", manual: true },
  { key: "goLive", manual: true },
];

/**
 * The core sections a workspace of this type sees, in order. Module
 * sections go between "plant" and "golive".
 */
export function coreSections(
  kind: WorkspaceKind,
): { key: CoreSectionKey; steps: CoreStep[] }[] {
  const plant = kind !== "projects";
  const work = kind !== "manufacturing";
  return [
    {
      key: "workspace",
      steps: plant ? PLANT_WORKSPACE_STEPS : WORKSPACE_STEPS,
    },
    ...(work ? [{ key: "work" as const, steps: WORK_STEPS }] : []),
    ...(plant ? [{ key: "plant" as const, steps: PLANT_STEPS }] : []),
    { key: "golive", steps: GOLIVE_STEPS },
  ];
}

export function isManualStep(key: string): key is ManualStepKey {
  return (MANUAL_STEP_KEYS as readonly string[]).includes(key);
}
