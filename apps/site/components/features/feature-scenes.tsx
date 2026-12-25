"use client";

import {
  ApiDemo,
  AskDemo,
  CommandPaletteDemo,
  CyclesDemo,
  DigestPreview,
  DocsSlashDemo,
  DocsTasksDemo,
  DocsTogetherDemo,
  EstimatesPreview,
  HeroDemo,
  HomeDemo,
  IntakeDemo,
  IntakeKeys,
  IntegrationsDemo,
  JiraImportDemo,
  McpDemo,
  ModulesDemo,
  PlantFloorDemo,
  PublicBoardDemo,
  ScheduleViewDemo,
  ShortcutList,
  SpreadsheetViewDemo,
  TimelineViewsDemo,
  TraceDemo,
  TrustDemo,
  ViewsDemo,
  YourWorkDemo,
} from "@margaya/landing";
import type { ComponentType } from "react";
import type { FeatureCopyKey } from "@/lib/features";

type SceneComponent = ComponentType<{ className?: string }>;

/**
 * The demo shown beside each feature-page section, keyed by
 * `<page copy key>.<section key>` (see `landing.pages` in i18n/en-US.json).
 *
 * - A component: the live scene from `@margaya/landing`.
 * - `"pending"`: a scene is planned; a placeholder holds its place until the
 *   scene lands in the package, then swap in the component here.
 * - Missing: the section is text only.
 */
const scenes: Partial<Record<string, SceneComponent | "pending">> = {
  "plan.cycles": CyclesDemo,
  "plan.modules": ModulesDemo,
  "plan.estimates": EstimatesPreview,
  "plan.intake": IntakeDemo,
  "plan.publicBoards": PublicBoardDemo,
  "views.board": HeroDemo,
  "views.spreadsheet": SpreadsheetViewDemo,
  "views.timeline": TimelineViewsDemo,
  "views.saved": ViewsDemo,
  "views.home": HomeDemo,
  "views.yourWork": YourWorkDemo,
  "views.digest": DigestPreview,
  "views.keyboard": CommandPaletteDemo,
  "docs.together": DocsTogetherDemo,
  "docs.slash": DocsSlashDemo,
  "docs.tasks": DocsTasksDemo,
  "automate.integrations": IntegrationsDemo,
  "automate.api": ApiDemo,
  "automate.mcp": McpDemo,
  "automate.jira": JiraImportDemo,
  "ai.ask": AskDemo,
  "manufacturing.floor": PlantFloorDemo,
  "manufacturing.plan": ScheduleViewDemo,
  "manufacturing.trace": TraceDemo,
  "selfHost.safety": TrustDemo,
};

/** What some sections show under their demo. */
const extras: Partial<Record<string, ComponentType>> = {
  "plan.intake": IntakeKeys,
  "views.keyboard": ShortcutList,
};

export function featureExtra(page: FeatureCopyKey, section: string) {
  return extras[`${page}.${section}`];
}

export function featureScene(page: FeatureCopyKey, section: string) {
  return scenes[`${page}.${section}`];
}
