import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { CONTROL_MESSAGE_TYPE, readControlMessage } from "./collab-protocol";
import {
  type CollabProvider,
  createPageProvider,
} from "./use-page-collaboration";

// Another page's live document, for a synced block: the same page socket an
// editor opens, so the server applies the viewer's own rights (a page they
// can't see never connects) and every edit arrives as it is typed. The block
// announces no presence: the reader is on this page, not the source.

export type SyncedPageDoc = {
  doc: Y.Doc | null;
  provider: CollabProvider | null;
  /** The first sync finished: the document holds the source's content. */
  hasSynced: boolean;
  /** The socket accepts edits from this viewer (the server's "state"). */
  canWrite: boolean;
  /** The server closed the socket for good (no access, deleted, signed out). */
  closed: boolean;
};

type Options = {
  enabled: boolean;
  /** Tests inject a fake provider. */
  createProvider?: (doc: Y.Doc, pageId: string) => CollabProvider;
};

export function useSyncedPageDoc(
  pageId: string,
  { enabled, createProvider = createPageProvider }: Options,
): SyncedPageDoc {
  const [session, setSession] = useState<{
    doc: Y.Doc;
    provider: CollabProvider;
  } | null>(null);
  const [hasSynced, setHasSynced] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [closed, setClosed] = useState(false);
  const createProviderRef = useRef(createProvider);
  createProviderRef.current = createProvider;

  useEffect(() => {
    if (!enabled || !pageId) return;
    const doc = new Y.Doc();
    const provider = createProviderRef.current(doc, pageId);
    // No presence on the source page (nothing is sent while it is null).
    provider.awareness.setLocalState(null);
    provider.messageHandlers[CONTROL_MESSAGE_TYPE] = (_encoder, decoder) => {
      const message = readControlMessage(decoder);
      if (message?.kind === "state") setCanWrite(Boolean(message.canWrite));
    };
    const onSync = (state: boolean) => {
      if (state) setHasSynced(true);
    };
    const onClosed = () => setClosed(true);
    provider.on("sync", onSync as never);
    provider.on("closed", onClosed as never);
    setSession({ doc, provider });
    provider.connect();
    return () => {
      provider.off("sync", onSync as never);
      provider.off("closed", onClosed as never);
      delete provider.messageHandlers[CONTROL_MESSAGE_TYPE];
      provider.destroy();
      doc.destroy();
      setSession(null);
      setHasSynced(false);
      setCanWrite(false);
      setClosed(false);
    };
  }, [enabled, pageId]);

  return {
    doc: session?.doc ?? null,
    provider: session?.provider ?? null,
    hasSynced,
    canWrite: canWrite && !closed,
    closed,
  };
}
