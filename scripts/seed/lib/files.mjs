// Files on tasks and records. They need file storage; the built-in local
// store is on by default, and without any the demo goes on without files.

/** Sends bytes to the address the API hands out, then attaches the file. */
export async function attachToRecord(
  s,
  ctx,
  who,
  record,
  { fileName, contentType, bytes, kind = "file" },
) {
  const path = `/workspace/${ctx.id}/records/${record}/files`;
  const meta = { fileName, contentType, size: bytes.length, kind };
  const upload = await ctx.as(who).call("POST", `${path}/upload`, meta);
  await put(upload, bytes);
  return s.post(who, path, { ...meta, key: upload.key });
}

export async function attachToTask(
  s,
  ctx,
  who,
  taskId,
  { filename, contentType, bytes },
) {
  const path = `/task-attachment/${taskId}`;
  const meta = { filename, contentType, size: bytes.length };
  const upload = await ctx.as(who).call("POST", `${path}/upload`, meta);
  await put(upload, bytes);
  return s.post(who, `${path}/finalize`, { ...meta, key: upload.key });
}

async function put(upload, bytes) {
  const sent = await fetch(upload.uploadUrl, {
    method: "PUT",
    headers: upload.headers,
    body: bytes,
  });
  if (!sent.ok) throw new Error(`the file store answered ${sent.status}`);
}
