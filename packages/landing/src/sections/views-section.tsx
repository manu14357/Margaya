"use client";

import { useLandingCopy } from "../copy";
import { WorkViewsDemo } from "../scenes";
import { LandingSection } from "./section";

/** The same work as a board, a calendar, a Gantt chart and a plant schedule. */
export function ViewsSection() {
  const copy = useLandingCopy().home.views;
  return (
    <LandingSection id="views" copy={copy} tours={["views", "manufacturing"]}>
      <WorkViewsDemo />
    </LandingSection>
  );
}
