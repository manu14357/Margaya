"use client";

import { ArrowRight } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useLandingCopy } from "../copy";
import { cn } from "../lib/cn";
import { LandingLink, type LandingLinks, useLandingLinks } from "../links";

export type SectionCopy = {
  eyebrow?: string;
  title: string;
  description?: string;
};

/** A feature page a home section leads to. */
export type LandingTour = keyof LandingLinks["features"];

/**
 * The frame every landing section uses: an anchor id, a quiet eyebrow, the
 * title, a short description and links to the feature pages that hold the
 * detail, then the section's own content. Every section shares the same
 * rhythm, so pages read as one calm column.
 */
export function LandingSection({
  id,
  copy,
  tours = [],
  children,
  className,
  align = "start",
}: {
  /** The in-page anchor, e.g. "views" for `#views`. */
  id: string;
  copy: SectionCopy;
  /** The feature pages this section leads to, most relevant first. */
  tours?: readonly LandingTour[];
  children?: ReactNode;
  className?: string;
  align?: "start" | "center";
}) {
  const titleId = useId();
  const tourLabels = useLandingCopy().home.tours;
  const { features } = useLandingLinks();
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className={cn("scroll-mt-20 px-4 py-20 sm:px-6 md:py-28", className)}
    >
      <div className="mx-auto w-full max-w-6xl">
        <header
          className={cn(
            "max-w-2xl",
            align === "center" && "mx-auto text-center",
          )}
        >
          {copy.eyebrow && (
            <p className="mb-3 font-medium text-muted-foreground text-sm">
              {copy.eyebrow}
            </p>
          )}
          <h2
            id={titleId}
            className="text-balance font-medium text-3xl leading-[1.15] tracking-[-0.02em] md:text-[2.5rem]"
          >
            {copy.title}
          </h2>
          {copy.description && (
            <p className="mt-4 text-pretty text-base text-muted-foreground leading-relaxed md:text-lg">
              {copy.description}
            </p>
          )}
          {tours.length > 0 && (
            <ul
              className={cn(
                "mt-3 flex flex-wrap gap-x-6",
                align === "center" && "justify-center",
              )}
            >
              {tours.map((tour) => (
                <li key={tour}>
                  <LandingLink
                    href={features[tour]}
                    className="group inline-flex min-h-9 items-center gap-1.5 rounded-sm font-medium text-foreground text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    {tourLabels[tour]}
                    <ArrowRight
                      aria-hidden
                      className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none rtl:rotate-180"
                    />
                  </LandingLink>
                </li>
              ))}
            </ul>
          )}
        </header>
        {children && <div className="mt-10 md:mt-14">{children}</div>}
      </div>
    </section>
  );
}
