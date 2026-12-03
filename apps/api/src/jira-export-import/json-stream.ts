import { ImportFailure } from "../import-run/failure";

// Splits a large JSON file into the objects an import cares about, without
// building the whole file as one value: the text is scanned as it arrives,
// and only the objects at wanted paths (one issue, one link) are collected
// and parsed, one at a time.

export const JSON_LIMITS = {
  depth: 64,
  /** One collected object: an issue with its comments and history. */
  valueChars: 16 * 1024 * 1024,
  keyChars: 1024,
};

export const JSON_MESSAGES = {
  malformed: "This file can't be read as JSON",
  tooDeep: "This JSON file is nested too deeply to read",
  tooLarge: "One entry of this JSON file is too large to read",
};

export type JsonPath = ReadonlyArray<string | number>;

type Frame = { array: boolean; key: string; index: number; expectKey: boolean };

function fail(message: string): never {
  throw new ImportFailure(message);
}

/**
 * `wants(path)` is asked for every object in the file, with its place (keys
 * and array indexes from the root); a wanted object is handed to `emit`
 * parsed, and nothing inside it is asked about.
 */
export function createJsonSplitter(
  wants: (path: JsonPath) => boolean,
  emit: (path: JsonPath, value: Record<string, unknown>) => void,
) {
  const stack: Frame[] = [];
  let ended = false;
  let started = false;
  let done = false;
  // A string outside a collected object: a key, or a value to skip.
  let inString = false;
  let escaped = false;
  let keyText: string | null = null;
  // The object being collected, its nesting and its place.
  let collected: string[] | null = null;
  let collectedChars = 0;
  let collectDepth = 0;
  let collectInString = false;
  let collectEscaped = false;
  let collectPath: JsonPath = [];
  let inPrimitive = false;

  const pathOfValue = (): JsonPath =>
    stack.map((frame) => (frame.array ? frame.index : frame.key));

  const valueEnded = () => {
    const parent = stack[stack.length - 1];
    if (!parent) done = true;
  };

  const write = (chunk: string) => {
    if (ended) return;
    let index = 0;
    const length = chunk.length;
    while (index < length) {
      if (collected) {
        // Fast path: copy until the object closes.
        const from = index;
        while (index < length) {
          const char = chunk.charCodeAt(index++);
          if (collectInString) {
            if (collectEscaped) collectEscaped = false;
            else if (char === 0x5c) collectEscaped = true;
            else if (char === 0x22) collectInString = false;
          } else if (char === 0x22) collectInString = true;
          else if (char === 0x7b || char === 0x5b) collectDepth += 1;
          else if (char === 0x7d || char === 0x5d) {
            collectDepth -= 1;
            if (collectDepth === 0) break;
          }
        }
        collectedChars += index - from;
        if (collectedChars > JSON_LIMITS.valueChars)
          fail(JSON_MESSAGES.tooLarge);
        collected.push(chunk.slice(from, index));
        if (collectDepth === 0) {
          let value: unknown;
          try {
            value = JSON.parse(collected.join(""));
          } catch {
            fail(JSON_MESSAGES.malformed);
          }
          collected = null;
          emit(collectPath, value as Record<string, unknown>);
          valueEnded();
        }
        continue;
      }

      const char = chunk[index++] as string;
      if (inString) {
        if (escaped) {
          escaped = false;
          if (keyText !== null) keyText += char;
        } else if (char === "\\") {
          escaped = true;
          if (keyText !== null) keyText += char;
        } else if (char === '"') {
          inString = false;
          const frame = stack[stack.length - 1];
          if (keyText !== null && frame) {
            try {
              frame.key = JSON.parse(`"${keyText}"`) as string;
            } catch {
              fail(JSON_MESSAGES.malformed);
            }
            frame.expectKey = false;
            keyText = null;
          } else {
            valueEnded();
          }
        } else if (keyText !== null) {
          keyText += char;
          if (keyText.length > JSON_LIMITS.keyChars)
            fail(JSON_MESSAGES.tooLarge);
        }
        continue;
      }
      if (inPrimitive) {
        if (/[\s,}\]]/.test(char)) {
          inPrimitive = false;
          valueEnded();
          index -= 1;
        }
        continue;
      }
      if (char === " " || char === "\n" || char === "\r" || char === "\t") {
        continue;
      }
      if (char === "\uFEFF" && !started) continue;
      if (done) fail(JSON_MESSAGES.malformed);
      started = true;
      const frame = stack[stack.length - 1];

      if (char === '"') {
        inString = true;
        keyText = frame && !frame.array && frame.expectKey ? "" : null;
      } else if (char === ":") {
        if (!frame || frame.array || frame.expectKey)
          fail(JSON_MESSAGES.malformed);
      } else if (char === ",") {
        if (!frame) fail(JSON_MESSAGES.malformed);
        if (frame.array) frame.index += 1;
        else frame.expectKey = true;
      } else if (char === "{" || char === "[") {
        if (frame && !frame.array && frame.expectKey)
          fail(JSON_MESSAGES.malformed);
        if (char === "{" && wants(pathOfValue())) {
          collectPath = pathOfValue();
          collected = ["{"];
          collectedChars = 1;
          collectDepth = 1;
          collectInString = false;
          collectEscaped = false;
          continue;
        }
        if (stack.length >= JSON_LIMITS.depth) fail(JSON_MESSAGES.tooDeep);
        stack.push({
          array: char === "[",
          key: "",
          index: 0,
          expectKey: char === "{",
        });
      } else if (char === "}" || char === "]") {
        const closed = stack.pop();
        if (!closed || closed.array !== (char === "]")) {
          fail(JSON_MESSAGES.malformed);
        }
        valueEnded();
      } else {
        // A number, true, false or null: skipped to its end.
        if (frame && !frame.array && frame.expectKey)
          fail(JSON_MESSAGES.malformed);
        inPrimitive = true;
      }
    }
  };

  return {
    write,
    end() {
      if (ended) return;
      ended = true;
      if (inPrimitive && stack.length === 0) done = true;
      if (collected || inString || stack.length > 0 || !done) {
        fail(JSON_MESSAGES.malformed);
      }
    },
  };
}
