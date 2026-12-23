// The suggestion box (People app). Events carry the idea's id; the author
// only on an idea sent with a name. Never in webhooks: an idea is internal
// talk, and an anonymous one must stay so.

export const SUGGESTION_EVENTS = {
  created: "suggestion.created",
  answered: "suggestion.answered",
  closed: "suggestion.closed",
  reopened: "suggestion.reopened",
  converted: "suggestion.converted",
  withdrawn: "suggestion.withdrawn",
} as const;

/** Notification types; the web puts them into words. */
export const SUGGESTION_RECEIVED_NOTICE = "suggestion_received";
export const SUGGESTION_ANSWERED_NOTICE = "suggestion_answered";

export const MAX_TITLE = 200;
export const MAX_BODY = 5_000;
export const MAX_ANSWER = 5_000;
/** Open ideas one person may have at a time; a flood guard, not a quota. */
export const MAX_OPEN_PER_PERSON = 50;

export const SUGGESTION_NOT_FOUND = "Idea not found";
