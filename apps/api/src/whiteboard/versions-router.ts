import { apiRouter, type BaseVariables } from "../openapi";
import {
  deleteWhiteboardVersion,
  getWhiteboardVersion,
  listWhiteboardVersions,
  renderWhiteboardVersionPreview,
  restoreWhiteboardVersion,
  saveWhiteboardVersion,
} from "./controllers/versions";
import { callerPageCards } from "./page-cards";
import { elementsJson } from "./response";
import { whiteboardCallerOf } from "./shared";
import {
  deleteWhiteboardVersionRoute,
  getWhiteboardVersionPreviewRoute,
  getWhiteboardVersionRoute,
  listWhiteboardVersionsRoute,
  restoreWhiteboardVersionRoute,
  saveWhiteboardVersionRoute,
} from "./version-routes";

// The board version history, mounted on the whiteboard router.

type Variables = BaseVariables & {
  workspaceId: string;
  projectId: string | null;
};

const PREVIEW_HEADERS = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "Cache-Control": "private, max-age=300",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline'",
};

const whiteboardVersions = apiRouter<Variables>()
  .openapi(listWhiteboardVersionsRoute, async (c) =>
    c.json(
      await listWhiteboardVersions(
        c.req.valid("param").id,
        await whiteboardCallerOf(c),
      ),
      200,
    ),
  )
  .openapi(saveWhiteboardVersionRoute, async (c) =>
    c.json(
      await saveWhiteboardVersion({
        whiteboardId: c.req.valid("param").id,
        // The body is optional; without one the version has no name.
        name: c.req.valid("json")?.name ?? null,
        caller: await whiteboardCallerOf(c),
      }),
      201,
    ),
  )
  .openapi(getWhiteboardVersionRoute, async (c) => {
    const { id, versionId } = c.req.valid("param");
    const version = await getWhiteboardVersion(
      id,
      versionId,
      await whiteboardCallerOf(c),
    );
    return c.json(
      { ...version, elements: elementsJson(version.elements) },
      200,
    );
  })
  .openapi(getWhiteboardVersionPreviewRoute, async (c) => {
    const { id, versionId } = c.req.valid("param");
    const svg = await renderWhiteboardVersionPreview(id, versionId, {
      pageCards: (await callerPageCards(c)) ?? undefined,
    });
    return c.body(svg, 200, PREVIEW_HEADERS);
  })
  .openapi(restoreWhiteboardVersionRoute, async (c) => {
    const { id, versionId } = c.req.valid("param");
    return c.json(
      await restoreWhiteboardVersion({
        whiteboardId: id,
        versionId,
        caller: await whiteboardCallerOf(c),
      }),
      200,
    );
  })
  .openapi(deleteWhiteboardVersionRoute, async (c) => {
    const { id, versionId } = c.req.valid("param");
    return c.json(
      await deleteWhiteboardVersion({
        whiteboardId: id,
        versionId,
        caller: await whiteboardCallerOf(c),
      }),
      200,
    );
  });

export default whiteboardVersions;
