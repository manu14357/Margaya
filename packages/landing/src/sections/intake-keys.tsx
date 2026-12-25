"use client";

import { useLandingCopy } from "../copy";

const KEYS = [
  { keys: ["J", "K"], id: "move" },
  { keys: ["A"], id: "accept" },
  { keys: ["D"], id: "decline" },
  { keys: ["S"], id: "snooze" },
  { keys: ["U"], id: "duplicate" },
  { keys: ["↵"], id: "open" },
] as const;

/** The intake queue's keys: under the intake demo on the planning page. */
export function IntakeKeys() {
  const copy = useLandingCopy().pages.plan.intakeKeys;
  return (
    <section className="mt-12 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12">
      <div>
        <h3 className="font-medium text-base text-foreground">{copy.title}</h3>
        <p className="mt-2 text-pretty text-muted-foreground text-sm leading-relaxed">
          {copy.description}
        </p>
      </div>
      <dl className="grid gap-x-10 border-border border-t sm:grid-cols-2">
        {KEYS.map((item) => (
          <div
            key={item.id}
            className="flex items-center gap-3 border-border border-b py-2.5"
          >
            <dt className="flex w-14 shrink-0 items-center gap-1">
              {item.keys.map((key) => (
                <kbd
                  key={key}
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 font-medium font-sans text-foreground text-xs"
                >
                  {key}
                </kbd>
              ))}
            </dt>
            <dd className="text-muted-foreground text-sm">{copy[item.id]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
