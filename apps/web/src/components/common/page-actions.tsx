import { createContext, type ReactNode, useContext, useState } from "react";
import { createPortal } from "react-dom";

// A module page's top bar belongs to the page, but its buttons belong to the
// open tab. The tab renders <PageActions> next to the dialogs they open, and
// the buttons appear in the bar, where the page put <PageActionsOutlet>.

const SlotContext = createContext<{
  slot: HTMLElement | null;
  setSlot: (slot: HTMLElement | null) => void;
}>({ slot: null, setSlot: () => {} });

export function PageActionsProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <SlotContext.Provider value={{ slot, setSlot }}>
      {children}
    </SlotContext.Provider>
  );
}

export function PageActionsOutlet() {
  const { setSlot } = useContext(SlotContext);
  return <div ref={setSlot} className="flex items-center gap-1.5" />;
}

/** At most one primary button, then <MoreActions> for the rest. */
export function PageActions({ children }: { children: ReactNode }) {
  const { slot } = useContext(SlotContext);
  return slot ? createPortal(children, slot) : null;
}
