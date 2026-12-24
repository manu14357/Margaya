import { createHash } from "node:crypto";
import type { ParsedJiraDate } from "../jira-import/dates";
import {
  type JiraIssue,
  type JiraLink,
  linkKindOf,
} from "../jira-import/issues";
import { isValidDateString } from "../utils/calendar-date";
import { htmlToMarkdown } from "./html";
import type { XmlAttributes } from "./xml";

// One issue of a JSON or XML export, in the shape the CSV import already
// plans and writes, plus what only these exports carry: change history.

export type JiraHistoryEntry = {
  /** Stable across exports of the same change: dedups re-imports. */
  hash: string;
  createdAt: Date | null;
  author: string;
  field: string;
  from: string;
  to: string;
};

export type JiraExportIssue = JiraIssue & {
  history: JiraHistoryEntry[];
  /** XML exports write rendered HTML, already reduced to Markdown here. */
  markdown: boolean;
};

export const EXPORT_LIMITS = {
  comments: 1000,
  history: 1000,
  attachments: 200,
  labels: 100,
  links: 200,
  textChars: 1_000_000,
  commentChars: 100_000,
  /** A status, priority, type, sprint or component name. */
  nameChars: 200,
  /** A person: a name or an email. */
  personChars: 320,
};

/** Clocks differ a little; anything later than this is not a past event. */
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000;

/**
 * Bounds what an issue carries whatever the file says, and drops times that
 * lie in the future: history can't have happened later than today.
 */
function finish(issue: JiraExportIssue): JiraExportIssue {
  const { nameChars, personChars } = EXPORT_LIMITS;
  const latest = Date.now() + FUTURE_SLACK_MS;
  const past = (name: "created" | "updated" | "resolved") => {
    const value = issue[name];
    if (value && value.date.getTime() > latest) {
      issue[name] = null;
      issue.badDates.push(name);
    }
  };
  past("created");
  past("updated");
  past("resolved");
  issue.description = issue.description.slice(0, EXPORT_LIMITS.textChars);
  issue.issueType = issue.issueType.slice(0, nameChars);
  issue.status = issue.status.slice(0, nameChars);
  issue.statusCategory = issue.statusCategory.slice(0, nameChars);
  issue.priority = issue.priority.slice(0, nameChars);
  issue.assignee = issue.assignee.slice(0, personChars);
  issue.reporter = issue.reporter.slice(0, personChars);
  issue.parent = issue.parent.slice(0, 100);
  issue.labels = issue.labels.map((name) => name.slice(0, nameChars));
  issue.components = issue.components
    .slice(0, EXPORT_LIMITS.labels)
    .map((name) => name.slice(0, nameChars));
  issue.sprints = issue.sprints
    .slice(0, EXPORT_LIMITS.labels)
    .map((name) => name.slice(0, nameChars));
  for (const link of issue.links) link.key = link.key.slice(0, 100);
  for (const comment of issue.comments) {
    comment.author = comment.author.slice(0, personChars);
    comment.body = comment.body.slice(0, EXPORT_LIMITS.commentChars);
    if (comment.createdAt && comment.createdAt.getTime() > latest) {
      comment.createdAt = null;
    }
  }
  for (const entry of issue.history) {
    entry.author = entry.author.slice(0, 120);
    if (entry.createdAt && entry.createdAt.getTime() > latest) {
      entry.createdAt = null;
    }
  }
  return issue;
}

type Obj = Record<string, unknown>;

const obj = (value: unknown): Obj | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Obj)
    : null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string =>
  typeof value === "string"
    ? value.slice(0, EXPORT_LIMITS.textChars)
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : "";

function hashOf(parts: readonly string[]) {
  return createHash("sha256")
    .update(parts.join("\n"))
    .digest("hex")
    .slice(0, 32);
}

/**
 * ISO 8601 with any offset form ("+0000", "+00:00", "Z"), the RFC 2822
 * dates of the XML export, and milliseconds since 1970.
 */
export function parseExportTime(value: unknown): ParsedJiraDate | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0 || value > 8.64e15) return null;
    return { date: new Date(value), dateOnly: false };
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 64) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return isValidDateString(text)
      ? { date: new Date(`${text}T00:00:00Z`), dateOnly: true }
      : null;
  }
  if (/^\d{11,14}$/.test(text)) return parseExportTime(Number(text));
  // "2024-01-15T10:00:00.000+0000" → "+00:00", which every engine reads.
  const normal = text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const time = Date.parse(normal);
  if (Number.isNaN(time)) return null;
  const year = new Date(time).getUTCFullYear();
  return year < 1970 || year > 2200
    ? null
    : { date: new Date(time), dateOnly: false };
}

/**
 * The people a file lists apart from its issues, by the login its issues
 * name them with: their email for matching members, their name for showing.
 */
export type ExportUsers = {
  emails: ReadonlyMap<string, string>;
  names: ReadonlyMap<string, string>;
};

export const NO_EXPORT_USERS: ExportUsers = {
  emails: new Map(),
  names: new Map(),
};

/** A person as the export writes them: an email when there is one. */
function personOf(value: unknown, users: ExportUsers): string {
  if (typeof value === "string") {
    return users.emails.get(value) ?? users.names.get(value) ?? value.trim();
  }
  const person = obj(value);
  if (!person) return "";
  return (
    str(person.emailAddress) ||
    str(person.email) ||
    str(person.displayName) ||
    str(person.fullname) ||
    str(person.name) ||
    str(person.accountId)
  ).trim();
}

/** A person's name for a comment or a history line, never an account id. */
function nameOf(value: unknown, users: ExportUsers): string {
  if (typeof value === "string") {
    return users.names.get(value) ?? users.emails.get(value) ?? value.trim();
  }
  const person = obj(value);
  if (!person) return "";
  return (
    str(person.displayName) ||
    str(person.fullname) ||
    str(person.name) ||
    str(person.emailAddress)
  ).trim();
}

/** The text of a rich-text document some exports write instead of a string. */
function richText(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  const node = obj(value);
  if (!node || depth > 40) return "";
  if (typeof node.text === "string") return node.text;
  const children = list(node.content).map((child) =>
    richText(child, depth + 1),
  );
  const type = str(node.type);
  if (type === "hardBreak") return "\n";
  if (type === "doc" || type === "bulletList" || type === "orderedList") {
    return children.filter(Boolean).join("\n\n");
  }
  if (type === "listItem") return `- ${children.join(" ")}`;
  return children.join("");
}

function textOf(value: unknown) {
  return richText(value).slice(0, EXPORT_LIMITS.textChars).trim();
}

function historyOf(
  entries: unknown,
  users: ExportUsers,
  truncated: () => void,
): JiraHistoryEntry[] {
  const history: JiraHistoryEntry[] = [];
  for (const raw of list(entries)) {
    const entry = obj(raw);
    if (!entry) continue;
    const created = parseExportTime(entry.created);
    const author = nameOf(entry.author, users);
    for (const rawItem of list(entry.items)) {
      const item = obj(rawItem);
      if (!item) continue;
      const field = str(item.field).trim().slice(0, 120);
      if (!field) continue;
      const from = (str(item.fromString) || str(item.from)).slice(0, 500);
      const to = (str(item.toString) || str(item.to)).slice(0, 500);
      if (!from && !to) continue;
      if (history.length >= EXPORT_LIMITS.history) {
        truncated();
        return history;
      }
      history.push({
        hash: hashOf([
          created?.date.toISOString() ?? "",
          author,
          field,
          from,
          to,
        ]),
        createdAt: created?.date ?? null,
        author,
        field,
        from,
        to,
      });
    }
  }
  return history;
}

function emptyIssue(line: number): JiraExportIssue {
  return {
    line,
    key: "",
    id: "",
    summary: "",
    description: "",
    issueType: "",
    status: "",
    statusCategory: "",
    priority: "",
    assignee: "",
    reporter: "",
    labels: [],
    created: null,
    updated: null,
    resolved: null,
    dueDate: null,
    badDates: [],
    storyPoints: null,
    originalEstimateSeconds: null,
    parent: "",
    links: [],
    comments: [],
    sprints: [],
    components: [],
    attachments: [],
    history: [],
    markdown: false,
  };
}

/** The keys of the three status categories and their English names. */
const CATEGORY_NAMES: Partial<Record<string, string>> = {
  new: "To Do",
  indeterminate: "In Progress",
  done: "Done",
};

const RFC_DAY = /^(?:[a-z]{3},\s*)?(\d{1,2})\s+([a-z]{3})\s+(\d{4})\b/i;
const RFC_MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

/**
 * A due date is a calendar day. The XML export writes it as midnight in the
 * exporter's zone ("Wed, 4 Mar 2026 00:00:00 +0530"), so the day is the one
 * written there, not the UTC day of that instant.
 */
export function parseExportDay(value: unknown): ParsedJiraDate | null {
  const text = typeof value === "string" ? value.trim() : "";
  const written = RFC_DAY.exec(text);
  if (written) {
    const month = RFC_MONTHS.indexOf(String(written[2]).toLowerCase()) + 1;
    const day = [
      written[3],
      String(month).padStart(2, "0"),
      String(written[1]).padStart(2, "0"),
    ].join("-");
    return month > 0 ? parseExportTime(day) : null;
  }
  const iso = /^(\d{4}-\d{2}-\d{2})T/.exec(text)?.[1];
  return parseExportTime(iso ?? value);
}

function dayField(
  issue: JiraExportIssue,
  name: string,
  value: unknown,
): ParsedJiraDate | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = parseExportDay(value);
  if (!parsed) issue.badDates.push(name);
  return parsed;
}

function dateField(
  issue: JiraExportIssue,
  name: string,
  value: unknown,
): ParsedJiraDate | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = parseExportTime(value);
  if (!parsed) issue.badDates.push(name);
  return parsed;
}

function names(values: unknown): string[] {
  return list(values)
    .map((value) => (typeof value === "string" ? value : str(obj(value)?.name)))
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, EXPORT_LIMITS.labels);
}

export type ReadNotes = {
  /** Called when an issue has more of something than is read. */
  truncated(what: "comments" | "history" | "attachments"): void;
};

/**
 * One issue of a JSON export. Two layouts are read: issues with a `fields`
 * object and a `changelog` (the search and issue API's JSON), and flat
 * issues with `comments`, `attachments` and `history` lists (the JSON
 * import file format).
 */
export function issueFromJson(
  value: Obj,
  line: number,
  users: ExportUsers,
  notes: ReadNotes,
): JiraExportIssue {
  const issue = emptyIssue(line);
  const fields = obj(value.fields);
  const source = fields ?? value;
  const nameIn = (field: unknown) =>
    typeof field === "string" ? field.trim() : str(obj(field)?.name).trim();

  issue.key = (str(value.key) || str(value.externalId)).trim().slice(0, 100);
  issue.id = (str(value.id) || str(value.externalId)).trim().slice(0, 100);
  issue.summary = str(source.summary).trim().slice(0, 500);
  issue.description = textOf(source.description);
  issue.issueType = nameIn(source.issuetype ?? source.issueType);
  issue.status = nameIn(source.status);
  // The key is the same in every language; the name is translated.
  const category = obj(obj(source.status)?.statusCategory);
  issue.statusCategory =
    CATEGORY_NAMES[str(category?.key)] ?? str(category?.name).trim();
  issue.priority = nameIn(source.priority);
  issue.assignee = personOf(source.assignee, users);
  issue.reporter = personOf(source.reporter, users);
  issue.labels = names(source.labels);
  issue.components = names(source.components);
  issue.created = dateField(issue, "created", source.created);
  issue.updated = dateField(issue, "updated", source.updated);
  issue.resolved = dateField(
    issue,
    "resolved",
    source.resolutiondate ?? source.resolutionDate ?? source.resolved,
  );
  issue.dueDate = dayField(issue, "due date", source.duedate ?? source.dueDate);
  const estimate = source.timeoriginalestimate;
  issue.originalEstimateSeconds =
    typeof estimate === "number" && estimate >= 0 ? estimate : null;
  issue.parent = str(obj(source.parent)?.key ?? source.parent).trim();

  for (const raw of list(source.issuelinks).slice(0, EXPORT_LIMITS.links)) {
    const link = obj(raw);
    const kind = link ? linkKindOf(str(obj(link.type)?.name)) : null;
    if (!link || !kind) continue;
    const outward = str(obj(link.outwardIssue)?.key);
    const inward = str(obj(link.inwardIssue)?.key);
    if (outward) issue.links.push({ kind, direction: "outward", key: outward });
    if (inward) issue.links.push({ kind, direction: "inward", key: inward });
  }

  const sprints = [
    ...list(source.closedSprints),
    source.sprint,
    ...list(source.sprints),
  ];
  issue.sprints = names(sprints.filter(Boolean));
  for (const raw of list(value.customFieldValues)) {
    const field = obj(raw);
    const fieldName = str(field?.fieldName).trim().toLowerCase();
    if (!field) continue;
    if (fieldName === "sprint") {
      issue.sprints.push(
        ...names(
          list(field.value).concat(
            typeof field.value === "string" ? [field.value] : [],
          ),
        ),
      );
    } else if (fieldName === "story points") {
      const points = Number(field.value);
      if (Number.isFinite(points)) issue.storyPoints = points;
    }
  }

  const comments = list(obj(source.comment)?.comments ?? value.comments);
  if (comments.length > EXPORT_LIMITS.comments) notes.truncated("comments");
  for (const raw of comments.slice(0, EXPORT_LIMITS.comments)) {
    const comment = obj(raw);
    const body = comment ? textOf(comment.body) : "";
    if (!comment || !body) continue;
    const created = parseExportTime(comment.created);
    const author = nameOf(comment.author, users);
    issue.comments.push({
      hash: hashOf([created?.date.toISOString() ?? "", author, body]),
      createdAt: created?.date ?? null,
      author,
      body,
    });
  }

  const attachments = list(source.attachment ?? value.attachments);
  if (attachments.length > EXPORT_LIMITS.attachments) {
    notes.truncated("attachments");
  }
  for (const raw of attachments.slice(0, EXPORT_LIMITS.attachments)) {
    const attachment = obj(raw);
    const name = attachment
      ? (str(attachment.filename) || str(attachment.name)).trim()
      : "";
    if (!attachment || !name) continue;
    issue.attachments.push({
      name: name.slice(0, 255),
      url: webAddress(str(attachment.content) || str(attachment.uri)),
    });
  }

  issue.history = historyOf(
    obj(value.changelog)?.histories ?? value.history,
    users,
    () => notes.truncated("history"),
  );
  return finish(issue);
}

/** A link is kept only when it is a plain web address. */
function webAddress(value: string): string | null {
  const url = value.trim();
  return /^https?:\/\/[^\s<>()]+$/i.test(url) && url.length <= 2000
    ? url
    : null;
}

// ---- XML (the issue list's XML view: one <item> per issue) ----

export type XmlNode = {
  name: string;
  attributes: XmlAttributes;
  text: string;
  children: XmlNode[];
};

function child(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((entry) => entry.name === name);
}
function children(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((entry) => entry.name === name) : [];
}
function textIn(node: XmlNode, name: string): string {
  return (child(node, name)?.text ?? "").trim();
}

/** Seconds from an estimate element's `seconds` attribute. */
function secondsOf(node: XmlNode | undefined): number | null {
  const seconds = Number(node?.attributes.seconds);
  return node && Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export function issueFromXmlItem(
  item: XmlNode,
  line: number,
  notes: ReadNotes,
): JiraExportIssue {
  const issue = emptyIssue(line);
  issue.markdown = true;
  const key = child(item, "key");
  issue.key = (key?.text ?? "").trim().slice(0, 100);
  issue.id = (key?.attributes.id ?? "").trim().slice(0, 100);
  issue.summary = (
    textIn(item, "summary") ||
    // "[KEY-1] Summary" when the summary element is missing.
    textIn(item, "title").replace(/^\[[^\]]+\]\s*/, "")
  ).slice(0, 500);
  issue.description = htmlToMarkdown(
    textIn(item, "description").slice(0, EXPORT_LIMITS.textChars),
  );
  issue.issueType = textIn(item, "type");
  issue.status = textIn(item, "status");
  const category = child(item, "statusCategory")?.attributes.key ?? "";
  issue.statusCategory = CATEGORY_NAMES[category] ?? "";
  issue.priority = textIn(item, "priority");
  const assignee = textIn(item, "assignee");
  issue.assignee = /^unassigned$/i.test(assignee) ? "" : assignee;
  issue.reporter = textIn(item, "reporter");
  issue.labels = children(child(item, "labels"), "label")
    .map((label) => label.text.trim())
    .filter(Boolean)
    .slice(0, EXPORT_LIMITS.labels);
  issue.components = children(item, "component")
    .map((component) => component.text.trim())
    .filter(Boolean);
  issue.created = dateField(issue, "created", textIn(item, "created"));
  issue.updated = dateField(issue, "updated", textIn(item, "updated"));
  issue.resolved = dateField(issue, "resolved", textIn(item, "resolved"));
  issue.dueDate = dayField(issue, "due", textIn(item, "due"));
  issue.originalEstimateSeconds = secondsOf(
    child(item, "timeoriginalestimate"),
  );
  issue.parent = textIn(item, "parent");

  for (const type of children(child(item, "issuelinks"), "issuelinktype")) {
    const kind = linkKindOf(textIn(type, "name"));
    if (!kind) continue;
    for (const direction of ["outward", "inward"] as const) {
      for (const link of children(
        child(type, `${direction}links`),
        "issuelink",
      )) {
        const target = textIn(link, "issuekey");
        if (target && issue.links.length < EXPORT_LIMITS.links) {
          issue.links.push({ kind, direction, key: target } as JiraLink);
        }
      }
    }
  }

  for (const field of children(child(item, "customfields"), "customfield")) {
    const name = textIn(field, "customfieldname").toLowerCase();
    const values = children(
      child(field, "customfieldvalues"),
      "customfieldvalue",
    )
      .map((value) => value.text.trim())
      .filter(Boolean);
    if (name === "sprint") issue.sprints.push(...values);
    else if (name === "story points") {
      const points = Number(values[0]);
      if (Number.isFinite(points)) issue.storyPoints = points;
    }
  }

  const comments = children(child(item, "comments"), "comment");
  if (comments.length > EXPORT_LIMITS.comments) notes.truncated("comments");
  for (const comment of comments.slice(0, EXPORT_LIMITS.comments)) {
    const body = htmlToMarkdown(
      comment.text.slice(0, EXPORT_LIMITS.commentChars),
    );
    if (!body) continue;
    const created = parseExportTime(comment.attributes.created);
    const author = (comment.attributes.author ?? "").trim();
    issue.comments.push({
      hash: hashOf([
        comment.attributes.id ?? "",
        created?.date.toISOString() ?? "",
        author,
        body,
      ]),
      createdAt: created?.date ?? null,
      author,
      body,
    });
  }

  const attachments = children(child(item, "attachments"), "attachment");
  if (attachments.length > EXPORT_LIMITS.attachments) {
    notes.truncated("attachments");
  }
  for (const attachment of attachments.slice(0, EXPORT_LIMITS.attachments)) {
    const name = (attachment.attributes.name ?? "").trim();
    if (name) issue.attachments.push({ name: name.slice(0, 255), url: null });
  }
  return finish(issue);
}
