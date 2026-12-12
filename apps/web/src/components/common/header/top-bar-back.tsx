import { ChevronLeft } from "lucide-react";
import type { ReactElement } from "react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type TopBarBackProps = {
  /** Where it goes, e.g. "Back to pages". Also the accessible name. */
  label: string;
  /** The link to the list this item was opened from. */
  link: ReactElement;
};

/**
 * The way back from one item (a page, a cycle, a board, a view, a profile)
 * to the list it belongs to: the first thing in the top bar, at every width,
 * so a narrow window that hides the item's place in the bar still has it.
 * It goes to the parent list rather than history back, so it does the same
 * thing in a new tab, after a reload or from a shared link.
 */
export function TopBarBack({ label, link }: TopBarBackProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className="shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11"
            data-slot="top-bar-back"
            data-tip="page.back"
            render={link}
          >
            <ChevronLeft className="size-4" />
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
