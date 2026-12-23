"use client";

import { useLandingCopy } from "../copy";
import { LazyMount } from "../lib/lazy-mount";
import { AnalyticsDemo, TraceDemo } from "../scenes";
import { LandingSection } from "./section";

/** What happened: charts from the tasks, and a batch traced both ways. */
export function KnowSection() {
  const copy = useLandingCopy().home.know;
  return (
    <LandingSection id="know" copy={copy} tours={["manufacturing", "selfHost"]}>
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-5 lg:gap-8">
        <div className="lg:col-span-2">
          <LazyMount className="aspect-[32/33]">
            <AnalyticsDemo />
          </LazyMount>
        </div>
        <div className="lg:col-span-3">
          <LazyMount className="aspect-[19/14]">
            <TraceDemo />
          </LazyMount>
        </div>
      </div>
    </LandingSection>
  );
}
