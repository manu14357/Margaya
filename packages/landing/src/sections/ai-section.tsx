"use client";

import { useLandingCopy } from "../copy";
import { LazyMount } from "../lib/lazy-mount";
import { AskDemo } from "../scenes";
import { LandingSection } from "./section";

/** Ask AI, then Build mode, where a person confirms each change. */
export function AiSection() {
  const copy = useLandingCopy().home.ai;
  return (
    <LandingSection id="ai" copy={copy} tours={["ai"]}>
      <LazyMount className="aspect-[16/10]">
        <AskDemo />
      </LazyMount>
    </LandingSection>
  );
}
