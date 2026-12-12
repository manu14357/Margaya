export type CenterId = "press" | "weld" | "paint" | "cnc";
export type CenterState = "running" | "idle" | "down";

export type PlantState = {
  /** Good pieces reported on the work order. */
  done: number;
  total: number;
  /** Finished pieces in stock. */
  inStock: number;
  centers: Record<CenterId, CenterState>;
  /** The maintenance order raised for a machine that went down. */
  maintenanceFor: CenterId | null;
  /** The success toast after a report. */
  toast: boolean;
  /** What just changed, highlighted for a moment. */
  fresh: "order" | "stock" | CenterId | null;
};

export type PlantAction =
  | { type: "report"; good: number }
  | { type: "machine"; id: CenterId; state: CenterState }
  | { type: "settle" };

export const CENTER_IDS: readonly CenterId[] = [
  "press",
  "weld",
  "paint",
  "cnc",
];

export const initialPlantState: PlantState = {
  done: 32,
  total: 50,
  inStock: 120,
  centers: { press: "running", weld: "running", paint: "idle", cnc: "running" },
  maintenanceFor: null,
  toast: false,
  fresh: null,
};

/** A report adds good pieces (never past the order) and puts them in stock. */
export function plantReducer(
  state: PlantState,
  action: PlantAction,
): PlantState {
  switch (action.type) {
    case "report": {
      const good = Math.max(0, Math.min(action.good, state.total - state.done));
      // A finished order takes no more pieces: nothing changes.
      if (good === 0) return state;
      return {
        ...state,
        done: state.done + good,
        inStock: state.inStock + good,
        toast: true,
        fresh: "stock",
      };
    }
    case "machine":
      return {
        ...state,
        centers: { ...state.centers, [action.id]: action.state },
        // A machine that stops raises a maintenance order; one back up
        // doesn't take the order away.
        maintenanceFor:
          action.state === "down" ? action.id : state.maintenanceFor,
        fresh: action.id,
      };
    case "settle":
      return { ...state, toast: false, fresh: null };
  }
}
