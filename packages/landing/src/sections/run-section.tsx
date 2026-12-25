"use client";

import { useLandingCopy } from "../copy";
import { LazyMount } from "../lib/lazy-mount";
import { InboxDemo, PlantFloorDemo } from "../scenes";
import { LandingSection } from "./section";

/** The working day: the shop floor beside the inbox. */
export function RunSection() {
  const copy = useLandingCopy().home.run;
  return (
    <LandingSection id="run" copy={copy} tours={["manufacturing", "automate"]}>
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-5 lg:gap-8">
        <div className="lg:col-span-3">
          <LazyMount className="aspect-[19/14]">
            <PlantFloorDemo />
          </LazyMount>
        </div>
        <div className="lg:col-span-2">
          <LazyMount className="aspect-[48/55]">
            <InboxDemo />
          </LazyMount>
        </div>
      </div>
    </LandingSection>
  );
}
