import { create } from "zustand";

// Help → "Show tips for this page" asks the tips host to open this page's
// tour, also when it was seen or tours are off.

type TipsRequestStore = { request: number };

export const useTipsRequest = create<TipsRequestStore>()(() => ({
  request: 0,
}));

export function requestPageTips() {
  useTipsRequest.setState((state) => ({ request: state.request + 1 }));
}
