import { generateLink } from "@/lib/generate-link";
import { type QrLabel, qrLabelOf } from "@/lib/qr/targets";

// QR labels for assets: one opens the asset's page (signed-in people), the
// other a project's request form with the asset locked in ("report a
// problem"). Both print the code under the name.

type LabelAsset = { id: string; name: string; code: string };

export function assetLabels(
  workspaceId: string,
  assets: readonly LabelAsset[],
): QrLabel[] {
  return assets.map((asset) =>
    qrLabelOf(
      {
        kind: "asset",
        workspaceId,
        assetId: asset.id,
        title: asset.name,
        code: asset.code,
      },
      asset.id,
    ),
  );
}

export function reportLabels(
  assets: readonly LabelAsset[],
  links: readonly { assetId: string; path: string }[],
): QrLabel[] {
  const pathOf = new Map(links.map((link) => [link.assetId, link.path]));
  return assets.flatMap((asset) => {
    const path = pathOf.get(asset.id);
    return path
      ? [
          {
            id: asset.id,
            url: generateLink(path),
            title: asset.name,
            subtitle: asset.code,
          },
        ]
      : [];
  });
}
