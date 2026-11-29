import {
  MINDMAP_TOGGLE,
  type MindMapElement,
  mindMapGeometry,
  mindMapTogglePoint,
} from "@margaya/whiteboard";
import type { BoardController } from "./controller";
import { activeNodeId, mindMapDrag, selectedMindMap } from "./mindmap";
import { type ChromeColors, withAlpha } from "./theme-colors";

// The mind map's part of the interactive layer: the picked topic, the
// collapse buttons of a selected map, and the drop preview while a topic
// is dragged. Drawn in screen pixels like the rest of the overlay.

type Ctx = CanvasRenderingContext2D;
type Project = (x: number, y: number) => { x: number; y: number };

function roundedRect(
  ctx: Ctx,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function screenBox(
  map: MindMapElement,
  nodeId: string,
  project: Project,
  zoom: number,
) {
  const box = mindMapGeometry(map).byId.get(nodeId);
  if (!box) return null;
  const at = project(map.x + box.x, map.y + box.y);
  return { ...at, width: box.width * zoom, height: box.height * zoom, box };
}

export function paintMindMapOverlay(
  ctx: Ctx,
  c: BoardController,
  project: Project,
  zoom: number,
  colors: ChromeColors,
): void {
  const drag = mindMapDrag(c);
  const map = selectedMindMap(c);
  if (map && !c.state.mindMapEditing) {
    const nodeId = activeNodeId(c, map);
    const picked = nodeId ? screenBox(map, nodeId, project, zoom) : null;
    if (picked) {
      ctx.save();
      ctx.strokeStyle = colors.selection;
      ctx.lineWidth = 2;
      roundedRect(
        ctx,
        picked.x - 3,
        picked.y - 3,
        picked.width + 6,
        picked.height + 6,
        8,
      );
      ctx.stroke();
      ctx.restore();
    }
    if (!c.readOnly && !map.locked)
      paintToggles(ctx, map, project, zoom, colors);
  }
  if (!drag) return;
  const dragged = c.get(drag.mapId);
  if (dragged?.type !== "mindmap") return;
  const source = screenBox(dragged, drag.nodeId, project, zoom);
  if (source) {
    // A ghost of the topic follows the pointer.
    const at = project(drag.point.x, drag.point.y);
    ctx.save();
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = colors.selectionFill;
    ctx.strokeStyle = colors.selection;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    roundedRect(
      ctx,
      at.x - source.width / 2,
      at.y - source.height / 2,
      source.width,
      source.height,
      8,
    );
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  const drop = drag.drop;
  const target = drop ? screenBox(dragged, drop.targetId, project, zoom) : null;
  if (!drop || !target) return;
  ctx.save();
  ctx.strokeStyle = colors.selection;
  ctx.fillStyle = withAlpha(colors.selection, 0.16);
  if (drop.kind === "child") {
    ctx.lineWidth = 2;
    roundedRect(
      ctx,
      target.x - 4,
      target.y - 4,
      target.width + 8,
      target.height + 8,
      9,
    );
    ctx.fill();
    ctx.stroke();
  } else {
    const y =
      drop.kind === "before" ? target.y - 6 : target.y + target.height + 6;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(target.x, y);
    ctx.lineTo(target.x + target.width, y);
    ctx.stroke();
  }
  ctx.restore();
}

/** The fold buttons of open topics; collapsed ones show their count badge. */
function paintToggles(
  ctx: Ctx,
  map: MindMapElement,
  project: Project,
  zoom: number,
  colors: ChromeColors,
) {
  const radius = Math.max(6, MINDMAP_TOGGLE.radius * zoom);
  for (const box of mindMapGeometry(map).boxes) {
    if (box.childCount === 0 || box.collapsed) continue;
    const point = mindMapTogglePoint(box);
    const at = project(map.x + point.x, map.y + point.y);
    ctx.save();
    ctx.fillStyle = colors.handleFill;
    ctx.strokeStyle = colors.selection;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(at.x - radius / 2, at.y);
    ctx.lineTo(at.x + radius / 2, at.y);
    ctx.stroke();
    ctx.restore();
  }
}
