import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DEFAULT_WEDGE_OPTIONS } from "@/lib/scan/wedge";
import { isKeyOwningTarget, shortcutKey } from "@/lib/shortcut-key";

/**
 * Keys closer together than this belong to one burst: a keyboard-wedge
 * scanner "typing" a code (the scan router's own threshold). People are
 * slower, even when two keys roll over.
 */
export const SCAN_BURST_GAP_MS = DEFAULT_WEDGE_OPTIONS.maxGapMs;
/** This many keys in one burst make it a scan, never shortcuts. */
export const SCAN_BURST_MIN_KEYS = DEFAULT_WEDGE_OPTIONS.minLength;

export function getModifierKeyText(): string {
  if (typeof window === "undefined") return "";
  return navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";
}

type ShortcutHandler = () => void;
type ShortcutKey = string;
type PrefixKey = string;
type SequentialKey = string;

type KeyboardShortcutsContextType = {
  registerShortcut: (key: ShortcutKey, handler: ShortcutHandler) => void;
  registerSequentialShortcut: (
    prefix: PrefixKey,
    key: SequentialKey,
    handler: ShortcutHandler,
  ) => void;
  registerModifierShortcut: (
    modifierKey: string,
    key: string,
    handler: ShortcutHandler,
  ) => void;
  unregisterShortcut: (key: ShortcutKey) => void;
  unregisterSequentialShortcut: (prefix: PrefixKey, key: SequentialKey) => void;
  unregisterModifierShortcut: (modifierKey: string, key: string) => void;
  activePrefix: string | null;
};

const KeyboardShortcutsContext =
  createContext<KeyboardShortcutsContextType | null>(null);

export function useKeyboardShortcuts() {
  const context = useContext(KeyboardShortcutsContext);
  if (!context) {
    throw new Error(
      "useKeyboardShortcuts must be used within a KeyboardShortcutsProvider",
    );
  }
  return context;
}

/** The half-typed prefix (`g` of `g h`), or null; also outside a provider. */
export function useActiveShortcutPrefix(): string | null {
  return useContext(KeyboardShortcutsContext)?.activePrefix ?? null;
}

type Burst = {
  /** Keys waiting to see whether more follow at scanner speed. */
  queue: KeyboardEvent[];
  lastAt: number;
  /** The current burst is a scan: its keys are dropped until it pauses. */
  scanning: boolean;
  timer: number | null;
};

export function KeyboardShortcutsProvider({
  children,
  scanGuard = false,
}: {
  children: React.ReactNode;
  /**
   * Hold single-key and sequence shortcuts for a moment so a scanner's
   * burst ("ga-0001" typed in a few milliseconds, without Shift) is never
   * read as "g a" and friends. The app turns it on; a held key runs as soon
   * as the next one is late enough to be a person's.
   */
  scanGuard?: boolean;
}) {
  const [shortcuts, setShortcuts] = useState<Map<string, ShortcutHandler>>(
    new Map(),
  );
  const [sequentialShortcuts, setSequentialShortcuts] = useState<
    Map<string, Map<string, ShortcutHandler>>
  >(new Map());
  const [modifierShortcuts, setModifierShortcuts] = useState<
    Map<string, ShortcutHandler>
  >(new Map());
  const [activePrefix, setActivePrefixState] = useState<string | null>(null);
  // Read by keys flushed together, before a re-render catches up.
  const activePrefixRef = useRef<string | null>(null);
  const setActivePrefix = useCallback((prefix: string | null) => {
    activePrefixRef.current = prefix;
    setActivePrefixState(prefix);
  }, []);
  const [prefixTimeout, setPrefixTimeout] = useState<number | null>(null);

  const resetPrefix = useCallback(() => {
    setActivePrefix(null);
    if (prefixTimeout) {
      window.clearTimeout(prefixTimeout);
      setPrefixTimeout(null);
    }
  }, [prefixTimeout, setActivePrefix]);

  const setPrefixWithTimeout = useCallback(
    (prefix: string) => {
      if (prefixTimeout) {
        window.clearTimeout(prefixTimeout);
      }

      setActivePrefix(prefix);

      const timeout = window.setTimeout(() => {
        setActivePrefix(null);
        setPrefixTimeout(null);
      }, 2000);

      setPrefixTimeout(timeout);
    },
    [prefixTimeout, setActivePrefix],
  );

  const registerShortcut = useCallback(
    (key: string, handler: ShortcutHandler) => {
      setShortcuts((prev) => new Map(prev).set(key.toLowerCase(), handler));
    },
    [],
  );

  const registerSequentialShortcut = useCallback(
    (inputPrefix: string, inputKey: string, handler: ShortcutHandler) => {
      const prefix = inputPrefix.toLowerCase();
      const key = inputKey.toLowerCase();
      setSequentialShortcuts((prev) => {
        const newMap = new Map(prev);
        if (!newMap.has(prefix)) {
          newMap.set(prefix, new Map());
        }
        const prefixMap = newMap.get(prefix);
        if (prefixMap) {
          prefixMap.set(key, handler);
        }
        return newMap;
      });
    },
    [],
  );

  const registerModifierShortcut = useCallback(
    (modifierKey: string, key: string, handler: ShortcutHandler) => {
      const shortcutKey = `${modifierKey}+${key.toLowerCase()}`;
      setModifierShortcuts((prev) => new Map(prev).set(shortcutKey, handler));
    },
    [],
  );

  const unregisterShortcut = useCallback((key: string) => {
    setShortcuts((prev) => {
      const newMap = new Map(prev);
      newMap.delete(key.toLowerCase());
      return newMap;
    });
  }, []);

  const unregisterSequentialShortcut = useCallback(
    (inputPrefix: string, inputKey: string) => {
      const prefix = inputPrefix.toLowerCase();
      const key = inputKey.toLowerCase();
      setSequentialShortcuts((prev) => {
        const newMap = new Map(prev);
        if (newMap.has(prefix)) {
          const prefixMap = newMap.get(prefix);
          if (prefixMap) {
            prefixMap.delete(key);
            if (prefixMap.size === 0) {
              newMap.delete(prefix);
            }
          }
        }
        return newMap;
      });
    },
    [],
  );

  const unregisterModifierShortcut = useCallback(
    (modifierKey: string, key: string) => {
      const shortcutKey = `${modifierKey}+${key.toLowerCase()}`;
      setModifierShortcuts((prev) => {
        const newMap = new Map(prev);
        newMap.delete(shortcutKey);
        return newMap;
      });
    },
    [],
  );

  const handleKeyPress = useCallback(
    (event: KeyboardEvent) => {
      // An IME is mid-composition; the key belongs to it.
      if (event.isComposing || event.key === "Process") return;
      const isEditingText = isKeyOwningTarget(event.target);
      if (isEditingText && !event.metaKey && !event.ctrlKey) {
        return;
      }

      const key = shortcutKey(event).toLowerCase();

      // Editors own their chords (cmd+b bold in TipTap and friends); only
      // the palette (K) and Ask AI (J) toggles may pass while typing.
      if (
        isEditingText &&
        ((key !== "k" && key !== "j") || event.altKey || event.shiftKey)
      ) {
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        const modifierKey = event.metaKey
          ? "⌘"
          : event.ctrlKey
            ? "Ctrl"
            : event.altKey
              ? "Alt"
              : "Shift";
        const shortcutKey = `${modifierKey}+${key}`;

        if (modifierShortcuts.has(shortcutKey)) {
          event.preventDefault();
          const handler = modifierShortcuts.get(shortcutKey);
          if (handler) {
            handler();
          }
          return;
        }
        return;
      }

      const activePrefix = activePrefixRef.current;
      if (activePrefix && sequentialShortcuts.has(activePrefix)) {
        const prefixMap = sequentialShortcuts.get(activePrefix);
        if (prefixMap?.has(key)) {
          event.preventDefault();
          const handler = prefixMap.get(key);
          if (handler) {
            handler();
          }
          resetPrefix();
          return;
        }
      }

      if (shortcuts.has(key)) {
        event.preventDefault();
        const handler = shortcuts.get(key);
        if (handler) {
          handler();
        }
      } else if (sequentialShortcuts.has(key)) {
        event.preventDefault();
        setPrefixWithTimeout(key);
      }
    },
    [
      shortcuts,
      sequentialShortcuts,
      modifierShortcuts,
      resetPrefix,
      setPrefixWithTimeout,
    ],
  );

  // Held keys run through the latest handler, whatever it was when held.
  // Synced in an effect, not during render, so the provider stays pure
  // (and its context value stable; see the value below).
  const handleRef = useRef(handleKeyPress);
  useLayoutEffect(() => {
    handleRef.current = handleKeyPress;
  }, [handleKeyPress]);
  const burstRef = useRef<Burst>({
    queue: [],
    lastAt: Number.NEGATIVE_INFINITY,
    scanning: false,
    timer: null,
  });

  const flushBurst = useCallback(() => {
    const burst = burstRef.current;
    if (burst.timer !== null) window.clearTimeout(burst.timer);
    burst.timer = null;
    const held = burst.queue;
    burst.queue = [];
    for (const event of held) handleRef.current(event);
  }, []);

  /** Whether a key would run or start a shortcut right now. */
  const wouldHandle = useCallback(
    (event: KeyboardEvent) => {
      const key = shortcutKey(event).toLowerCase();
      const prefix = activePrefixRef.current;
      return (
        shortcuts.has(key) ||
        sequentialShortcuts.has(key) ||
        Boolean(prefix && sequentialShortcuts.get(prefix)?.has(key))
      );
    },
    [shortcuts, sequentialShortcuts],
  );

  const guardedKeyPress = useCallback(
    (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.key === "Process" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isKeyOwningTarget(event.target)
      ) {
        handleKeyPress(event);
        return;
      }
      const burst = burstRef.current;
      const now = performance.now();
      const gap = now - burst.lastAt;
      if (gap > SCAN_BURST_GAP_MS) {
        // A pause: the last burst is over (its held keys already ran).
        flushBurst();
        burst.scanning = false;
      }
      burst.lastAt = now;
      // Mid-scan, every key (the ending Enter included) belongs to the code.
      if (burst.scanning) return;
      if (event.key.length !== 1) {
        flushBurst();
        handleKeyPress(event);
        return;
      }
      burst.queue.push(event);
      if (burst.queue.length >= SCAN_BURST_MIN_KEYS) {
        // A scan: drop what was held, and any half-typed sequence.
        if (burst.timer !== null) window.clearTimeout(burst.timer);
        burst.timer = null;
        burst.queue = [];
        burst.scanning = true;
        resetPrefix();
        return;
      }
      // Keep the key from doing anything else while it waits.
      if (wouldHandle(event)) event.preventDefault();
      if (burst.timer !== null) window.clearTimeout(burst.timer);
      burst.timer = window.setTimeout(flushBurst, SCAN_BURST_GAP_MS + 1);
    },
    [flushBurst, handleKeyPress, resetPrefix, wouldHandle],
  );

  useEffect(() => {
    const listener = scanGuard ? guardedKeyPress : handleKeyPress;
    document.addEventListener("keydown", listener);
    return () => {
      document.removeEventListener("keydown", listener);
      if (prefixTimeout) {
        window.clearTimeout(prefixTimeout);
      }
    };
  }, [guardedKeyPress, handleKeyPress, prefixTimeout, scanGuard]);

  useEffect(() => {
    const burst = burstRef.current;
    return () => {
      if (burst.timer !== null) window.clearTimeout(burst.timer);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (prefixTimeout) {
        window.clearTimeout(prefixTimeout);
      }
    };
  }, [prefixTimeout]);

  // Stable between renders: consumers re-register their shortcuts whenever
  // the context changes, and each registration re-renders this provider.
  const value = useMemo(
    () => ({
      registerShortcut,
      registerSequentialShortcut,
      registerModifierShortcut,
      unregisterShortcut,
      unregisterSequentialShortcut,
      unregisterModifierShortcut,
      activePrefix,
    }),
    [
      registerShortcut,
      registerSequentialShortcut,
      registerModifierShortcut,
      unregisterShortcut,
      unregisterSequentialShortcut,
      unregisterModifierShortcut,
      activePrefix,
    ],
  );

  return React.createElement(
    KeyboardShortcutsContext.Provider,
    { value },
    children,
  );
}

export function useRegisterShortcuts(shortcutsConfig: {
  shortcuts?: { [key: string]: ShortcutHandler };
  sequentialShortcuts?: {
    [prefix: string]: { [key: string]: ShortcutHandler };
  };
  modifierShortcuts?: {
    [modifierKey: string]: { [key: string]: ShortcutHandler };
  };
}) {
  const {
    registerShortcut,
    registerSequentialShortcut,
    registerModifierShortcut,
    unregisterShortcut,
    unregisterSequentialShortcut,
    unregisterModifierShortcut,
  } = useKeyboardShortcuts();

  useEffect(() => {
    if (shortcutsConfig.shortcuts) {
      for (const [key, handler] of Object.entries(shortcutsConfig.shortcuts)) {
        registerShortcut(key, handler);
      }
    }

    if (shortcutsConfig.sequentialShortcuts) {
      for (const [prefix, prefixMap] of Object.entries(
        shortcutsConfig.sequentialShortcuts,
      )) {
        for (const [key, handler] of Object.entries(prefixMap)) {
          registerSequentialShortcut(prefix, key, handler);
        }
      }
    }

    if (shortcutsConfig.modifierShortcuts) {
      for (const [modifierKey, keyMap] of Object.entries(
        shortcutsConfig.modifierShortcuts,
      )) {
        for (const [key, handler] of Object.entries(keyMap)) {
          registerModifierShortcut(modifierKey, key, handler);
        }
      }
    }

    return () => {
      if (shortcutsConfig.shortcuts) {
        for (const key of Object.keys(shortcutsConfig.shortcuts)) {
          unregisterShortcut(key);
        }
      }

      if (shortcutsConfig.sequentialShortcuts) {
        for (const [prefix, prefixMap] of Object.entries(
          shortcutsConfig.sequentialShortcuts,
        )) {
          for (const key of Object.keys(prefixMap)) {
            unregisterSequentialShortcut(prefix, key);
          }
        }
      }

      if (shortcutsConfig.modifierShortcuts) {
        for (const [modifierKey, keyMap] of Object.entries(
          shortcutsConfig.modifierShortcuts,
        )) {
          for (const key of Object.keys(keyMap)) {
            unregisterModifierShortcut(modifierKey, key);
          }
        }
      }
    };
  }, [
    registerShortcut,
    registerSequentialShortcut,
    registerModifierShortcut,
    unregisterShortcut,
    unregisterSequentialShortcut,
    unregisterModifierShortcut,
    shortcutsConfig,
  ]);
}
