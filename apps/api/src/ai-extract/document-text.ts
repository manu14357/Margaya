import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { constants, setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import { HTTPException } from "hono/http-exception";
import { sniffImageType } from "../ai-capture/images";
import { parsePositiveInt } from "../storage/s3";
import type {
  Box,
  DocumentAnswer,
  DocumentContent,
  DocumentFailure,
  DocumentJob,
  DocumentKind,
  ImageChoice,
  PageImage,
} from "./document-types";

export { hasUsefulText } from "./document-lines";
export type {
  Box,
  DocumentContent,
  DocumentLine,
  DocumentPage,
  DocumentWord,
  PageImage,
} from "./document-types";

// A file (PDF, JPEG or PNG) as text with positions and pictures of its
// pages. Every feature that reads a document goes through here; nothing in
// this file knows about AI, workspaces or storage. Each call runs in a
// process of its own, without the API's secrets, with a time and a memory
// limit.

/** Largest file read. */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
/** Pages read when the caller doesn't say. */
export const DEFAULT_MAX_PAGES = 10;
/** Longest side of a picture for a model: fine print stays readable. */
export const MODEL_IMAGE_SIDE = 1600;
/** Longest side of a picture for a person. */
export const VIEW_IMAGE_SIDE = 2000;
const MAX_IMAGE_SIDE = 4000;
/** Readers at once; the rest wait their turn. */
const MAX_READERS = 2;
const MEMORY_MB = 512;

const MESSAGES: Record<DocumentFailure, string> = {
  unreadable: "The file can't be read. Is it a complete PDF, JPEG or PNG?",
  locked: "The PDF asks for a password. Save it without one and try again.",
  timeout: "The file took too long to read",
  too_complex: "The file is too complex to read here",
};

export class DocumentReadError extends HTTPException {
  constructor(readonly reason: DocumentFailure) {
    super(422, { message: MESSAGES[reason] });
  }
}

/** What the bytes really are, whatever the name or type claims. */
export function documentKindOf(bytes: Uint8Array): DocumentKind | null {
  // The header may follow a few stray bytes.
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  if (head.includes("%PDF-")) return "pdf";
  const image = sniffImageType(bytes);
  if (image === "image/jpeg") return "jpeg";
  if (image === "image/png") return "png";
  return null;
}

/** The built reader next to the bundle, or the source in development. */
function workerEntry(): string {
  for (const candidate of [
    "./ai-extract/document-worker.js",
    "./document-worker.ts",
  ]) {
    const path = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw new Error("The document reader isn't part of this build.");
}

const PASSED_ON = [
  "PATH",
  "NODE_ENV",
  "NODE_PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "SystemRoot",
  "LOCALAPPDATA",
];

function runJob(job: DocumentJob): Promise<DocumentAnswer> {
  const env: Record<string, string> = {};
  for (const name of PASSED_ON) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  const timeoutMs =
    parsePositiveInt(process.env.DOCUMENT_READ_TIMEOUT_SECONDS, 60) * 1000;
  const entry = workerEntry();
  // Only the source needs a loader, and `tsx src/index.ts` passes its own on.
  const loader =
    entry.endsWith(".ts") && !process.execArgv.join(" ").includes("tsx")
      ? ["--import", "tsx"]
      : [];
  const child = fork(entry, [], {
    env: env as NodeJS.ProcessEnv,
    // Keeps the development loader; a debugger port can't be shared.
    execArgv: [
      ...loader,
      ...process.execArgv.filter(
        (flag) =>
          !flag.startsWith("--inspect") && !flag.startsWith("--max-old-space"),
      ),
      `--max-old-space-size=${MEMORY_MB}`,
    ],
    // Bytes travel as bytes, not as JSON.
    serialization: "advanced",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  try {
    if (child.pid) {
      setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    }
  } catch {
    // Not allowed here: it runs at the normal priority.
  }
  return new Promise((resolve) => {
    let settled = false;
    const settle = (answer: DocumentAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(answer);
    };
    const timer = setTimeout(
      () => settle({ ok: false, reason: "timeout" }),
      timeoutMs,
    );
    child.once("message", (message) => settle(message as DocumentAnswer));
    child.once("error", () => settle({ ok: false, reason: "too_complex" }));
    // Gone without an answer: out of memory, or the reader aborted.
    child.once("exit", () => settle({ ok: false, reason: "too_complex" }));
    child.send(job, (error) => {
      if (error) settle({ ok: false, reason: "too_complex" });
    });
  });
}

let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_READERS) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await work();
  } finally {
    // The slot goes straight to the next in line.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

async function run(
  bytes: Uint8Array,
  job: Omit<DocumentJob, "bytes" | "kind">,
): Promise<DocumentContent> {
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new HTTPException(413, {
      message: `The file is larger than ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB`,
    });
  }
  const kind = documentKindOf(bytes);
  if (!kind) {
    throw new HTTPException(415, {
      message: "Only PDF, JPEG and PNG files can be read",
    });
  }
  const answer = await inTurn(() => runJob({ bytes, kind, ...job }));
  if (!answer.ok) throw new DocumentReadError(answer.reason);
  return answer.content;
}

/**
 * The file's text with the place of every word, page by page. With
 * `images` "when_no_text" (the default) only pages without a usable text
 * layer (scans, photos, drawings whose letters are lines) bring a grey
 * picture for a model that can see. Throws 413, 415 or 422
 * (DocumentReadError) with a message a person can act on.
 */
export function readDocumentText(
  bytes: Uint8Array,
  options: {
    maxPages?: number;
    images?: ImageChoice;
    maxImages?: number;
    imageSide?: number;
  } = {},
): Promise<DocumentContent> {
  return run(bytes, {
    maxPages: options.maxPages ?? DEFAULT_MAX_PAGES,
    text: true,
    images: options.images ?? "when_no_text",
    maxImages: options.maxImages ?? options.maxPages ?? DEFAULT_MAX_PAGES,
    imageSide: Math.min(options.imageSide ?? MODEL_IMAGE_SIDE, MAX_IMAGE_SIDE),
    grey: true,
  });
}

/**
 * One page, or only an `area` of it at the same size, as a colour picture
 * for a person to look at; null when the file has no such page.
 */
export async function renderDocumentPage(
  bytes: Uint8Array,
  page: number,
  options: { side?: number; grey?: boolean; area?: Box } = {},
): Promise<PageImage | null> {
  const content = await run(bytes, {
    pages: [page],
    maxPages: 1,
    text: false,
    images: "always",
    maxImages: 1,
    imageSide: Math.min(options.side ?? VIEW_IMAGE_SIDE, MAX_IMAGE_SIDE),
    grey: options.grey ?? false,
    area: options.area,
  });
  return content.pages[0]?.image ?? null;
}
