import type * as React from "react";

import { cn } from "@/lib/cn";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded bg-muted px-1 font-medium font-sans text-muted-foreground text-xs [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      data-slot="kbd"
      {...props}
    />
  );
}

function KbdGroup({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn("inline-flex items-center gap-1", className)}
      data-slot="kbd-group"
      {...props}
    />
  );
}

/** Held together with the next key; any other keys are pressed in turn. */
const MODIFIERS = new Set(["ctrl", "⌘", "cmd", "meta", "alt", "⌥", "shift"]);

/**
 * A shortcut's keys: "Ctrl + K" for keys held together, "G H" for keys
 * pressed one after the other. `description` says what it does, before them.
 */
function KbdSequence({
  keys,
  className,
  description,
  separator = MODIFIERS.has(keys[0]?.toLowerCase() ?? "") ? "+" : "",
}: {
  keys: string[];
  className?: string;
  description?: string;
  separator?: string;
}) {
  const sequence = (
    <KbdGroup className={className}>
      {keys.map((key, index) => (
        <span key={key} className="inline-flex items-center gap-1">
          <Kbd>{key}</Kbd>
          {separator && index < keys.length - 1 ? (
            <span className="text-muted-foreground/72 text-xs">
              {separator}
            </span>
          ) : null}
        </span>
      ))}
    </KbdGroup>
  );
  if (!description) return sequence;
  return (
    <span className="inline-flex items-center gap-2">
      {description}
      {sequence}
    </span>
  );
}

export { Kbd, KbdGroup, KbdSequence };
