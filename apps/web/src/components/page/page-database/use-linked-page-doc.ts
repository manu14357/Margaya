import { useEffect, useState } from "react";
import * as Y from "yjs";
import {
  CONTROL_MESSAGE_TYPE,
  readControlMessage,
} from "../collab/collab-protocol";
import {
  type CollabProvider,
  createPageProvider,
} from "../collab/use-page-collaboration";

export type LinkedPageDoc = {
  doc: Y.Doc | null;
  /** Synced with the server at least once. */
  synced: boolean;
  /** The socket allows edits to that page. */
  canWrite: boolean;
};

/**
 * Another page's live Yjs document over the page socket, without presence:
 * a row page reads and edits its row in the page holding the database.
 * The socket applies that page's own access rules (a page the person can't
 * open never syncs, and a read-only one refuses writes).
 */
export function useLinkedPageDoc(
  pageId: string | null,
  createProvider: (
    doc: Y.Doc,
    pageId: string,
  ) => CollabProvider = createPageProvider,
): LinkedPageDoc {
  const [state, setState] = useState<LinkedPageDoc>({
    doc: null,
    synced: false,
    canWrite: false,
  });

  useEffect(() => {
    if (!pageId) return;
    const doc = new Y.Doc();
    const provider = createProvider(doc, pageId);
    // Present on the page being read, not on this one.
    provider.awareness.setLocalState(null);
    provider.messageHandlers[CONTROL_MESSAGE_TYPE] = (_encoder, decoder) => {
      const message = readControlMessage(decoder);
      if (message?.kind === "state") {
        setState((current) => ({ ...current, canWrite: message.canWrite }));
      }
    };
    const onSync = (synced: boolean) => {
      if (synced) setState((current) => ({ ...current, synced: true }));
    };
    provider.on("sync", onSync as never);
    setState({ doc, synced: false, canWrite: false });
    provider.connect();
    return () => {
      provider.off("sync", onSync as never);
      delete provider.messageHandlers[CONTROL_MESSAGE_TYPE];
      provider.destroy();
      doc.destroy();
      setState({ doc: null, synced: false, canWrite: false });
    };
  }, [pageId, createProvider]);

  return state;
}
