import { publishEvent } from "../events";
import { INVENTORY_CHANGED_EVENT } from "../inventory/types";

// Results arrive one by one, many a minute, and every hint makes each open
// Inventory screen of the workspace load again. So a count says "something
// changed" at once and then at most every few seconds, the last change
// always included. Only a hint: losing a pending one with the process loses
// nothing but a refresh.

const QUIET_MS = 3_000;
const pending = new Map<string, { again: boolean }>();

function send(workspaceId: string) {
  void Promise.resolve(
    publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId }),
  ).catch((error: unknown) => {
    console.warn("Stock count: the change hint was not sent", error);
  });
}

export function announceCount(workspaceId: string, countId: string) {
  const waiting = pending.get(countId);
  if (waiting) {
    waiting.again = true;
    return;
  }
  const state = { again: false };
  pending.set(countId, state);
  send(workspaceId);
  const timer = setTimeout(() => {
    pending.delete(countId);
    if (state.again) announceCount(workspaceId, countId);
  }, QUIET_MS);
  timer.unref?.();
}
