import { type ChildProcess, fork } from "node:child_process";
import { existsSync } from "node:fs";
import { constants, setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import type { ConvertAnswer, ConvertJob } from "./types";

// Runs one conversion in a process of its own. The kernel is native code
// compiled to WebAssembly reading files people uploaded: it can loop, abort
// or fill its memory. Here that ends one child, never the API. The child
// gets no environment secrets and yields the CPU to the API; not at the
// lowest priority, where a busy machine would leave it no time at all.

/** The built worker next to the bundle, or the source in development. */
function workerEntry(): string {
  for (const candidate of ["./model-conversion/worker.js", "./worker.ts"]) {
    const path = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw new Error("The model converter isn't part of this build.");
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
  "MODEL_CONVERSION_KERNEL_DIR",
];

function childEnvironment(): NodeJS.ProcessEnv {
  const out: Record<string, string> = {};
  for (const name of PASSED_ON) {
    const value = process.env[name];
    if (value !== undefined) out[name] = value;
  }
  return out as NodeJS.ProcessEnv;
}

export type RunningConversion = {
  answer: Promise<ConvertAnswer>;
  stop: () => void;
};

export function startConversion(
  job: ConvertJob,
  limits: { timeoutMs: number; memoryMb: number },
): RunningConversion {
  const child: ChildProcess = fork(workerEntry(), [], {
    env: childEnvironment(),
    // Keeps the development loader; a debugger port can't be shared.
    execArgv: [
      ...process.execArgv.filter(
        (flag) =>
          !flag.startsWith("--inspect") && !flag.startsWith("--max-old-space"),
      ),
      `--max-old-space-size=${limits.memoryMb}`,
    ],
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  try {
    if (child.pid)
      setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not allowed here: it runs at the normal priority.
  }
  const answer = new Promise<ConvertAnswer>((resolve) => {
    let settled = false;
    const settle = (value: ConvertAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(value);
    };
    const timer = setTimeout(
      () => settle({ ok: false, reason: "timeout" }),
      limits.timeoutMs,
    );
    child.once("message", (message) => settle(message as ConvertAnswer));
    child.once("error", () => settle({ ok: false, reason: "interrupted" }));
    // Gone without an answer: the kernel aborted or ran out of memory.
    child.once("exit", () => settle({ ok: false, reason: "too_complex" }));
    child.send(job, (error) => {
      if (error) settle({ ok: false, reason: "interrupted" });
    });
  });
  return { answer, stop: () => void child.kill("SIGKILL") };
}
