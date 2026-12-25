"use client";

import { useLandingCopy } from "../copy";
import { LazyMount } from "../lib/lazy-mount";
import { CyclesDemo, WorklistDemo } from "../scenes";
import { LandingSection } from "./section";

/** A project's cycle beside the plant's make and buy suggestions. */
export function PlanSection() {
  const copy = useLandingCopy().home.plan;
  return (
    <LandingSection
      id="plan"
      copy={copy}
      tours={["plan", "docs", "manufacturing"]}
    >
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-2 lg:gap-8">
        <LazyMount className="aspect-[4/5]">
          <CyclesDemo />
        </LazyMount>
        <LazyMount className="aspect-[4/5]">
          <WorklistDemo />
        </LazyMount>
      </div>
    </LandingSection>
  );
}
