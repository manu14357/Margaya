import { generateLink } from "@/lib/generate-link";

// What a QR code can open. Each kind knows its link; labels and dialogs only
// see { url, title, subtitle }. New kinds (an asset register, say) add a
// case here and nothing else changes.

export type QrTarget =
  | {
      kind: "intake-form";
      /** The form's path, with ?preset= for a prefilled link. */
      path: string;
      title: string;
    }
  | {
      kind: "task";
      /** The task's shareable URL (its key link when it has one). */
      url: string;
      title: string;
      taskKey?: string | null;
    }
  | {
      kind: "view";
      path: string;
      title: string;
    }
  | {
      /** An asset or location's page; scanning needs a signed-in session. */
      kind: "asset";
      workspaceId: string;
      assetId: string;
      title: string;
      /** Printed under the title. */
      code: string;
    };

export type QrTargetKind = QrTarget["kind"];

export type QrLabel = {
  /** Stable within a sheet, for React keys and selection. */
  id: string;
  url: string;
  title: string;
  subtitle?: string | null;
};

/** The absolute link a code for `target` encodes. */
export function qrTargetUrl(target: QrTarget): string {
  switch (target.kind) {
    case "intake-form":
    case "view":
      return generateLink(target.path);
    case "task":
      return target.url;
    case "asset":
      return generateLink(assetPath(target.workspaceId, target.assetId));
  }
}

/** The asset page's path in the web app. */
export function assetPath(workspaceId: string, assetId: string) {
  return `/dashboard/workspace/${encodeURIComponent(workspaceId)}/assets/${encodeURIComponent(assetId)}`;
}

/** A label for `target`: its title, and a task key under a task's title. */
export function qrLabelOf(target: QrTarget, id: string): QrLabel {
  return {
    id,
    url: qrTargetUrl(target),
    title: target.title,
    subtitle:
      target.kind === "task"
        ? (target.taskKey ?? null)
        : target.kind === "asset"
          ? target.code
          : null,
  };
}
