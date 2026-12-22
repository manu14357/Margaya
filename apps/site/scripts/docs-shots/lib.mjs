/** Helpers more than one spec file needs. They create nothing on import. */

const PROJECTS = {
  // Where work orders make their tasks.
  production: { name: "Production", slug: "PRD", icon: "Factory" },
  // Where service jobs make theirs.
  service: { name: "Field service", slug: "SVC", icon: "Wrench" },
};

/** The demo workspace's project for shop or service work, made once. */
export async function workProject(session, workspaceId, key) {
  const wanted = PROJECTS[key];
  const projects = await session.get("/project", {
    workspaceId,
    includeArchived: "true",
  });
  return (
    projects.find((entry) => entry.slug.toUpperCase() === wanted.slug) ??
    session.call("POST", "/project", { ...wanted, workspaceId })
  );
}

/**
 * A new share link for a record, ending after a day. A link's address is
 * shown once, so every run needs a new one; a record may only have a few live
 * ones, so those of earlier runs (without an answer) are turned off first.
 */
export async function shareLink(session, workspaceId, body) {
  const path = `/workspace/${workspaceId}/share-links`;
  const { recordType, recordId } = body;
  const { links } = await session.get(path, { recordType, recordId });
  for (const link of links) {
    const live =
      !link.revokedAt && new Date(link.expiresAt).getTime() > Date.now();
    if (live && !link.answeredAt) {
      await session.call("DELETE", `${path}/${link.id}`);
    }
  }
  return session.call("POST", path, { expiresInDays: 1, ...body });
}

/** Sends it, and once more with the warnings it answers with. */
export async function acknowledged(session, method, path, body = {}) {
  try {
    return await session.call(method, path, body);
  } catch (error) {
    const codes = [...String(error.message).matchAll(/"code":"([a-z_]+)"/g)]
      .map((match) => match[1])
      .filter((code) => code !== "warnings");
    if (codes.length === 0) throw error;
    return session.call(method, path, {
      ...body,
      acknowledgedWarnings: [...new Set(codes)],
    });
  }
}
