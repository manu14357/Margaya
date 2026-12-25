// Fills a Margaya with a made-up company: every module and every screen has
// something to show.
//
//   pnpm db:seed                     the server on http://localhost:1337
//   pnpm db:seed --fresh             start the demo workspace over
//   pnpm db:seed --only sales        one area (see --help)
//   pnpm db:seed --api http://localhost:3341
//
// It only talks to the HTTP API, as people signed in to it would, so
// numbering, permissions, history and notifications are the real thing. It
// works in one workspace of its own and never touches another.

import { parseArgs } from "node:util";
import { AREAS } from "./areas/index.mjs";
import { PASSWORD, PEOPLE, WORKSPACE } from "./company.mjs";
import { checkCoverage, printCoverage } from "./coverage.mjs";
import { requests, slowest } from "./lib/client.mjs";
import { SeedContext } from "./lib/context.mjs";
import {
  createWorkspace,
  ensureMembers,
  ensureRoles,
  findWorkspace,
  retireWorkspace,
  signIn,
} from "./lib/people.mjs";
import { SeedState } from "./lib/state.mjs";
import { isLocal, readFrom, refusal } from "./lib/target.mjs";

const HELP = `
Fills a Margaya with demo data: the made-up company "${WORKSPACE.name}".

  pnpm db:seed [options]

  --api <url>       the API to fill (default: SEED_API_URL or http://localhost:1337)
  --web <url>       the web address people sign in at (default: what the API says)
  --fresh           retire the demo workspace of an earlier run and make a new one
  --only <areas>    only these areas, separated by commas: ${AREAS.map((a) => a.key).join(", ")}
  --check           make nothing, only check that every screen has data
  --allow-remote    allow a server that is not on this computer, or that people
                    open at an address that is not; it must have an account
  --help            this text
`;

const log = (message = "") => console.log(message);

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function options() {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2).filter((arg) => arg !== "--"),
      options: {
        api: { type: "string" },
        web: { type: "string" },
        fresh: { type: "boolean" },
        only: { type: "string" },
        check: { type: "boolean" },
        "allow-remote": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
    return values;
  } catch (error) {
    return stop(`${error.message}\n${HELP}`);
  }
}

async function readTarget(args) {
  let url;
  try {
    url = new URL(
      args.api ?? process.env.SEED_API_URL ?? "http://localhost:1337",
    );
  } catch {
    return stop(
      `"${args.api}" is not an address. Use one like http://localhost:1337.`,
    );
  }
  const allowRemote = args["allow-remote"];
  // An address that is clearly elsewhere is not even asked.
  if (!isLocal(url.origin) && !allowRemote) {
    stop(refusal({ api: url.origin }));
  }
  let config;
  let status;
  try {
    config = await readFrom(url.origin, "/api/config");
    status = await readFrom(url.origin, "/api/instance/status");
  } catch (error) {
    stop(
      `No Margaya answers at ${url.origin} (${error.cause?.code ?? error.message}).\nStart it first: "pnpm dev", or your Docker install.`,
    );
  }
  const web = args.web ?? process.env.SEED_CLIENT_URL;
  const reason = refusal({
    api: url.origin,
    // What the server says counts, whatever --web says.
    web: config.desktop?.webUrl,
    ownApi: config.desktop?.apiUrl,
    hasUsers: status.hasUsers === true,
    allowRemote,
  });
  if (reason) stop(reason);
  return {
    apiURL: url.origin,
    clientURL: web ?? config.desktop.webUrl ?? url.origin,
    config,
    isEmpty: status.hasUsers !== true,
  };
}

/** Runs the areas, each as soon as the ones it builds on are ready. */
async function runAreas(ctx, areas) {
  const running = new Map();
  for (const area of areas) {
    const before = area.needs.map((key) => running.get(key)).filter(Boolean);
    running.set(
      area.key,
      Promise.all(before).then(() => runArea(ctx, area)),
    );
  }
  await Promise.all(running.values());
}

async function runArea(shared, area) {
  // Its own counters; people, memory and failures are shared.
  const ctx = Object.assign(Object.create(shared), { area: area.key, made: 0 });
  const at = Date.now();
  try {
    await area.run(ctx);
  } catch (error) {
    ctx.fail("the whole area", error);
  }
  const failed = shared.failures.filter((f) => f.area === area.key).length;
  log(
    `${area.title.padEnd(30)}${ctx.made ? `${String(ctx.made).padStart(5)} writes` : "already there"}${failed ? `, ${failed} failed` : ""}  (${((Date.now() - at) / 1000).toFixed(1)} s)`,
  );
}

async function main() {
  const args = options();
  if (args.help) return log(HELP);
  const started = Date.now();
  const only = args.only
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const unknown = only?.find((key) => !AREAS.some((area) => area.key === key));
  if (unknown) {
    stop(
      `There is no area "${unknown}". Areas: ${AREAS.map((a) => a.key).join(", ")}.`,
    );
  }

  const target = await readTarget(args);
  if (args.check && target.isEmpty) {
    stop(`There is no "${WORKSPACE.name}" here yet. Run "pnpm db:seed" first.`);
  }
  const state = new SeedState(target.apiURL);
  const flush = () => state.flush();
  process.once("SIGINT", () => {
    flush();
    log("\nStopped. Run the same command again to go on from here.");
    process.exit(130);
  });

  log(`\nMargaya at ${target.apiURL} (web: ${target.clientURL})`);
  if (!args.check) {
    log(
      `This makes ${Object.keys(PEOPLE).length} demo accounts (…@fernhollow.example) and one workspace, "${WORKSPACE.name}".\nOther workspaces and accounts are not touched.`,
    );
    if (target.isEmpty) {
      log(
        `This server has no account yet. The first one becomes its instance admin, and that will be ${PEOPLE.elena.name} (${PEOPLE.elena.email}), with a password everybody can read.\nTo keep that for yourself, press Ctrl+C now, make your own account and run this again.`,
      );
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    if (target.config.hasSmtp) {
      log(
        "This server can send email. The demo's addresses end in .example and reach nobody, but its invitations are handed to your mail server.",
      );
    }
  }

  // People first: everything after this is done by one of them.
  log("\nAccounts");
  const ctx = new SeedContext({ target, state, log });
  ctx.people.elena = await signIn(target, PEOPLE.elena, !args.check);
  let workspace = await findWorkspace(ctx.people.elena, state.data.workspaceId);
  if (args.check && !workspace) {
    stop(`There is no "${WORKSPACE.name}" here yet. Run "pnpm db:seed" first.`);
  }
  if (workspace && args.fresh && !args.check) {
    const { dueAt } = await retireWorkspace(
      ctx.people.elena,
      workspace,
      state.data.workspaceId,
    );
    log(
      `  the old "${WORKSPACE.name}" is retired; the server deletes it after ${dueAt?.slice(0, 10)}`,
    );
    workspace = null;
  }
  if (workspace && state.data.workspaceId !== workspace.id && !args.check) {
    stop(
      `"${WORKSPACE.name}" is already on this server, but it was made from another copy of these scripts, so this run cannot know what is missing.\nNothing was changed. Use --fresh to replace it with a new one.`,
    );
  }
  const slow = setTimeout(
    () =>
      log(
        "  this server takes only a few new accounts a minute, so the first run waits here for about five minutes",
      ),
    15_000,
  );
  for (const [key, person] of Object.entries(PEOPLE)) {
    ctx.people[key] ??= await signIn(target, person, !args.check);
  }
  clearTimeout(slow);
  log(`  ${Object.keys(PEOPLE).length} people signed in`);
  if (!workspace) {
    workspace = await createWorkspace(ctx.people.elena);
    state.reset(workspace.id);
    log(`  made the workspace "${workspace.name}"`);
  }
  ctx.workspace = workspace;

  if (!args.check) {
    await ensureRoles(ctx.people.elena, workspace.id);
    await ensureMembers(ctx.people.elena, ctx.people, workspace.id);
    for (const session of Object.values(ctx.people)) {
      await session.call("POST", "/auth/organization/set-active", {
        organizationId: workspace.id,
      });
    }
    log();
    await runAreas(
      ctx,
      AREAS.filter((area) => !only || only.includes(area.key)),
    );
    flush();
  }

  const rows = only && !args.check ? [] : await checkCoverage(ctx);
  if (rows.length) printCoverage(rows, log);

  if (ctx.failures.length) {
    // What only failed because something before it did is counted, not listed.
    const causes = ctx.failures.filter((failure) => !failure.followsFrom);
    const rest = ctx.failures.length - causes.length;
    log(`\n${ctx.failures.length} things could not be made:`);
    for (const failure of causes) {
      log(`  [${failure.area}] ${failure.what}: ${failure.reason}`);
    }
    if (rest) log(`  … and ${rest} more that build on these.`);
    log("Run the same command again to try only these once more.");
  }
  if (process.env.SEED_DEBUG) {
    for (const { route, ms, times } of slowest()) {
      log(
        `${String(ms).padStart(8)} ms ${String(times).padStart(5)} x ${route}`,
      );
    }
  }
  log(
    `\nDone in ${Math.round((Date.now() - started) / 1000)} s (${requests.total} requests).`,
  );
  log(`\nSign in at ${target.clientURL} (password for everyone: ${PASSWORD})`);
  for (const person of Object.values(PEOPLE)) {
    log(
      `  ${person.email.padEnd(28)} ${person.role.padEnd(18)} ${person.name}, ${person.title}`,
    );
  }
  log(`\nWorkspace: ${target.clientURL}/dashboard/workspace/${workspace.id}\n`);
  if (ctx.failures.length || rows.some((row) => row.missing))
    process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  if (process.env.SEED_DEBUG) console.error(error);
  stop(`Stopped: ${error.message}`);
}
