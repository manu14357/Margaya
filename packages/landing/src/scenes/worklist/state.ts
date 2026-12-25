export type SuggestionId =
  | "sheet"
  | "bracket"
  | "frame"
  | "paint"
  | "hinge"
  | "bolts";
export type SuggestionKind = "order" | "make" | "expedite" | "defer";

export type Suggestion = {
  id: SuggestionId;
  kind: SuggestionKind;
  item: string;
  quantity: number;
};

export type WorklistState = {
  open: readonly Suggestion[];
  /** The message after a suggestion became an order. */
  toast: boolean;
};

export type WorklistAction =
  | { type: "accept"; id: SuggestionId }
  | { type: "dismiss"; id: SuggestionId }
  | { type: "settle" };

export const initialWorklistState: WorklistState = {
  open: [
    { id: "sheet", kind: "order", item: "IT-00031", quantity: 120 },
    { id: "bracket", kind: "make", item: "IT-00007", quantity: 40 },
    { id: "frame", kind: "expedite", item: "IT-00012", quantity: 60 },
    { id: "paint", kind: "order", item: "IT-00044", quantity: 25 },
    { id: "hinge", kind: "defer", item: "IT-00018", quantity: 80 },
    { id: "bolts", kind: "order", item: "IT-00052", quantity: 400 },
  ],
  toast: false,
};

/** An accepted or dismissed line leaves the list; only orders are announced. */
export function worklistReducer(
  state: WorklistState,
  action: WorklistAction,
): WorklistState {
  if (action.type === "settle") {
    return state.toast ? { ...state, toast: false } : state;
  }
  const open = state.open.filter((line) => line.id !== action.id);
  if (open.length === state.open.length) return state;
  return {
    open,
    toast: action.type === "accept" && action.id === "bracket",
  };
}
