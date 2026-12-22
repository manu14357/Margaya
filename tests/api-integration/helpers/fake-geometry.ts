import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in for the geometry service, with its contract
// (services/geometry/README.md): it fetches the file it is given and
// answers with a small assembly.

type Call = {
  path: string;
  authorization: string | undefined;
  cookie: string | undefined;
  // biome-ignore lint/suspicious/noExplicitAny: requests are read loosely here
  body: any;
  /** What the source address answered. */
  source: { status: number; text: string } | null;
};

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const at = (x: number) => [...IDENTITY.slice(0, 12), x, 0, 0, 1];
const bounds = (x: number) => ({ min: [x, 0, 0], max: [x + 10, 20, 30] });

export const fakeResult = () => ({
  format: "step",
  unit: "mm",
  sourceUnit: "mm",
  bounds: { min: [0, 0, 0], max: [100, 50, 25] },
  partCount: 3,
  triangles: 1200,
  tree: {
    id: "root",
    kind: "assembly",
    name: "Gearbox",
    colour: null,
    shape: null,
    count: 1,
    transform: IDENTITY,
    bounds: { min: [0, 0, 0], max: [100, 50, 25] },
    volumeMm3: 18000,
    children: [
      {
        id: "root/bracket",
        kind: "part",
        name: "Bracket",
        colour: "#336699",
        shape: "s1",
        count: 1,
        transform: at(0),
        bounds: bounds(0),
        volumeMm3: 6000,
        children: [],
      },
      ...[1, 2].map((n) => ({
        id: `root/bolt:${n}`,
        kind: "part",
        name: `Bolt M5:${n}`,
        colour: null,
        shape: "s2",
        count: 2,
        transform: at(n * 20),
        bounds: bounds(n * 20),
        volumeMm3: 6000,
        children: [],
      })),
    ],
  },
  pmi: [
    {
      id: "d1",
      kind: "dimension",
      type: "diameter",
      text: "⌀12 H7",
      nominal: 12,
      upper: 0.018,
      lower: 0,
      unit: "mm",
      modifiers: ["fit:H7"],
      datums: [],
      partIds: ["root/bracket"],
      position: [1, 2, 3],
    },
  ],
  mass: {
    massKg: null,
    volumeMm3: 18000,
    areaMm2: 5200,
    centreOfGravity: [50, 25, 12],
    densityKgPerM3: null,
  },
  warnings: [{ code: "names_missing", message: "server text", partIds: [] }],
  timings: { total: 5 },
});

export type FakeGeometry = Awaited<ReturnType<typeof startFakeGeometry>>;

export async function startFakeGeometry(token: string) {
  const calls: Call[] = [];
  let refusal: {
    status: number;
    code: string;
    retryAfter?: number;
  } | null = null;
  let result: unknown = fakeResult();

  const read = async (request: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  };
  const server = createServer(async (request, response) => {
    const refuse = (status: number, code: string, retryAfter?: number) => {
      response.writeHead(status, {
        "content-type": "application/json",
        ...(retryAfter ? { "retry-after": String(retryAfter) } : {}),
      });
      response.end(JSON.stringify({ code, message: "server text" }));
    };
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "ok", version: "1", kernel: "k" }));
      return;
    }
    const body = JSON.parse((await read(request)) || "{}");
    const call: Call = {
      path: request.url ?? "",
      authorization: request.headers.authorization,
      cookie: request.headers.cookie,
      body,
      source: null,
    };
    calls.push(call);
    if (request.headers.authorization !== `Bearer ${token}`) {
      return refuse(401, "unauthorized");
    }
    if (refusal) {
      return refuse(refusal.status, refusal.code, refusal.retryAfter);
    }
    const source = await fetch(body.sourceUrl);
    call.source = { status: source.status, text: await source.text() };
    if (!source.ok) return refuse(422, "source_unavailable");
    if (request.url === "/v1/interference") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          contacts: [{ a: "root/bracket", b: "root/bolt:1", depthMm: 0.4 }],
          checkedPairs: 3,
          truncated: false,
          toleranceMm: 0.01,
          warnings: [],
        }),
      );
      return;
    }
    const form = new FormData();
    form.append(
      "result",
      new Blob([JSON.stringify(result)], { type: "application/json" }),
      "result.json",
    );
    form.append("model.glb", new Blob(["glTF-model"]), "model.glb");
    form.append(
      "thumbnail.png",
      new Blob([Buffer.from("\x89PNG-picture", "latin1")]),
      "thumbnail.png",
    );
    const answer = new Response(form);
    response.writeHead(200, {
      "content-type": answer.headers.get("content-type") ?? "",
    });
    response.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    /** Refuses every call from now on; null answers again. */
    refuse(next: typeof refusal) {
      refusal = next;
    },
    answer(next: unknown) {
      result = next;
    },
    stop: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
