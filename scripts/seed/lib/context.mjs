// The shared toolbox every area gets: who is signed in, what exists already,
// and `scene()`, which makes one small story and remembers it.

import { createHash } from "node:crypto";
import { ApiError, Session } from "./client.mjs";

/** Something an earlier scene should have made is not there. */
class MissingError extends Error {
  constructor(key) {
    super(`needs "${key}", which was not made`);
  }
}

/** Bodies count as the same when only the dates in them moved. */
const DATES = /\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?/g;

/**
 * One story, such as "the order that ships late". Each write is remembered as
 * soon as it lands: when a story stops half way, the next run gets the
 * answers of what landed and sends only the rest.
 */
class Scene {
  constructor(ctx, key) {
    this.ctx = ctx;
    this.key = key;
    this.landed = Object.values(ctx.state.data.calls[key] ?? {});
    this.unused = [...this.landed];
    this.incomplete = false;
  }

  /** The answer of the same write in an earlier run, once per write. */
  recall(at, body) {
    const index = this.unused.findIndex(
      (entry) => entry.at === at && (entry.body ?? body) === body,
    );
    return index < 0 ? null : this.unused.splice(index, 1)[0];
  }

  async write(who, method, path, body, options) {
    const at = `${method} ${path}`;
    const sent = createHash("sha1")
      .update(JSON.stringify(body ?? null).replace(DATES, ""))
      .digest("base64")
      .slice(0, 12);
    const before = this.recall(at, sent);
    if (before) return before.answer;
    const answer = await this.send(
      this.ctx.as(who),
      method,
      path,
      body,
      options,
    );
    this.landed.push({ at, body: sent, answer: slim(answer) });
    this.ctx.state.data.calls[this.key] = this.landed;
    this.ctx.state.save();
    this.ctx.made += 1;
    return answer;
  }

  /** Warnings that the app asks a person to confirm are confirmed. */
  async send(session, method, path, body, options) {
    try {
      return await session.call(method, path, body, options);
    } catch (error) {
      if (error.status !== 409 || !error.text.includes("PREFLIGHT_WARNINGS")) {
        throw error;
      }
      const { problems } = JSON.parse(error.text);
      if (problems.some((problem) => problem.severity !== "warn")) throw error;
      return session.call(
        method,
        path,
        {
          ...body,
          acknowledgedWarnings: [...new Set(problems.map((p) => p.code))],
        },
        options,
      );
    }
  }

  post(who, path, body = {}) {
    return this.write(who, "POST", path, body);
  }

  put(who, path, body = {}) {
    return this.write(who, "PUT", path, body);
  }

  patch(who, path, body = {}) {
    return this.write(who, "PATCH", path, body);
  }

  del(who, path) {
    return this.write(who, "DELETE", path);
  }

  get(who, path, query) {
    return this.ctx.as(who).get(path, query);
  }

  /**
   * Writes the story can do without: a failure is listed, the story goes on,
   * and the next run tries only this part again.
   */
  async try(what, run) {
    try {
      return await run();
    } catch (error) {
      this.incomplete = true;
      this.ctx.fail(`${this.key}: ${what}`, error);
      return null;
    }
  }
}

/** Long texts and file contents are not worth remembering. */
function slim(value, depth = 0) {
  if (typeof value === "string") return value.length > 400 ? "" : value;
  if (Array.isArray(value)) {
    return depth > 4 ? [] : value.slice(0, 200).map((v) => slim(v, depth + 1));
  }
  if (value && typeof value === "object") {
    if (depth > 4) return {};
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, slim(v, depth + 1)]),
    );
  }
  return value;
}

export class SeedContext {
  constructor({ target, state, log }) {
    this.target = target;
    this.state = state;
    this.log = log;
    this.people = {};
    this.workspace = null;
    this.area = null;
    this.made = 0;
    this.failures = [];
  }

  /** The workspace id, for paths. */
  get id() {
    return this.workspace.id;
  }

  as(who) {
    const session = typeof who === "string" ? this.people[who] : who;
    if (!session) throw new Error(`Nobody called "${who}" is signed in`);
    return session;
  }

  /** Somebody without an account, such as a customer on a shared link. */
  publicSession() {
    this.visitor ??= new Session(this.target, { name: "Visitor" });
    return this.visitor;
  }

  /** The user id of a person of the company. */
  uid(who) {
    return this.as(who).id;
  }

  uids(...names) {
    return names.map((who) => this.uid(who));
  }

  /** What an earlier scene made, or null. */
  find(key) {
    return this.state.data.done[key] ?? null;
  }

  /** What an earlier scene made; stops this scene with a clear reason if not. */
  need(key) {
    const value = this.state.data.done[key];
    if (value === undefined || value === null) {
      throw new MissingError(key);
    }
    return value;
  }

  /**
   * Runs `story` once per workspace and remembers what it returns (ids).
   * Never throws: a failure is noted and the seed goes on.
   */
  async scene(key, story) {
    const { done, calls } = this.state.data;
    // Remembered calls next to a result: parts of the story are missing.
    if (key in done && !calls[key]) return done[key];
    try {
      const scene = new Scene(this, key);
      const result = (await story(scene)) ?? true;
      done[key] = result;
      if (!scene.incomplete) delete calls[key];
      else calls[key] ??= [];
      this.state.save();
      return result;
    } catch (error) {
      this.fail(key, error);
      return null;
    }
  }

  fail(what, error) {
    this.failures.push({
      area: this.area,
      what,
      followsFrom: error instanceof MissingError,
      reason:
        error instanceof ApiError || !(error instanceof TypeError)
          ? error.message
          : `${error.message} (${error.stack?.split("\n")[1]?.trim() ?? ""})`,
    });
    if (process.env.SEED_DEBUG) console.error(`  ! ${what}: ${error.stack}`);
  }

  /** Runs stories side by side, a few at a time. */
  async all(stories, width = 6) {
    const queue = [...stories];
    const results = [];
    const worker = async () => {
      while (queue.length > 0) {
        const index = stories.length - queue.length;
        results[index] = await queue.shift()();
      }
    };
    await Promise.all(Array.from({ length: width }, worker));
    return results;
  }
}
