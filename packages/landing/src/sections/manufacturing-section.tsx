"use client";

import {
  Box,
  CalendarClock,
  Factory,
  Handshake,
  type LucideIcon,
  MonitorSmartphone,
  Server,
  ShieldCheck,
  Sparkles,
  Warehouse,
  Wrench,
} from "lucide-react";
import { useLandingCopy } from "../copy";
import { LandingButton } from "../lib/button";
import { LazyMount } from "../lib/lazy-mount";
import { useLandingLinks } from "../links";
import { PlantFloorDemo } from "../scenes/plant/plant-scene";
import { LandingSection } from "./section";

type ItemKey =
  | "plan"
  | "make"
  | "stock"
  | "quality"
  | "maintenance"
  | "sell"
  | "live"
  | "models"
  | "ai"
  | "server";

const ITEMS: { key: ItemKey; icon: LucideIcon }[] = [
  { key: "plan", icon: CalendarClock },
  { key: "make", icon: Factory },
  { key: "stock", icon: Warehouse },
  { key: "quality", icon: ShieldCheck },
  { key: "maintenance", icon: Wrench },
  { key: "sell", icon: Handshake },
  { key: "live", icon: MonitorSmartphone },
  { key: "models", icon: Box },
  { key: "ai", icon: Sparkles },
  { key: "server", icon: Server },
];

/** The manufacturing guides, under the docs wherever they are published. */
export function manufacturingGuideHref(docs: string): string {
  return `${docs.replace(/\/+$/, "")}/core/manufacturing`;
}

/**
 * Margaya for manufacturing: the plant apps a workspace can turn on, a live
 * shop-floor demo, and a link to the manufacturing guides.
 */
export function ManufacturingSection() {
  const copy = useLandingCopy().home.manufacturing;
  const links = useLandingLinks();

  return (
    <LandingSection id="manufacturing" copy={copy}>
      <div className="grid gap-10 lg:grid-cols-2 lg:gap-8">
        <LazyMount className="aspect-[19/14]">
          <PlantFloorDemo />
        </LazyMount>
        <div className="flex flex-col items-start gap-6">
          <ul className="grid w-full gap-px self-start overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2">
            {ITEMS.map(({ key, icon: Icon }) => (
              <li key={key} className="bg-background p-5">
                <Icon aria-hidden className="size-4 text-muted-foreground" />
                <h3 className="mt-3 font-medium text-foreground text-sm">
                  {copy.items[key].title}
                </h3>
                <p className="mt-1.5 text-muted-foreground text-sm leading-relaxed">
                  {copy.items[key].body}
                </p>
              </li>
            ))}
          </ul>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <LandingButton
              href={links.features.manufacturing}
              variant="outline"
              size="md"
            >
              {copy.tour}
            </LandingButton>
            <LandingButton
              href={
                links.manufacturingGuide ?? manufacturingGuideHref(links.docs)
              }
              variant="ghost"
              size="md"
            >
              {copy.cta}
            </LandingButton>
          </div>
        </div>
      </div>
    </LandingSection>
  );
}
