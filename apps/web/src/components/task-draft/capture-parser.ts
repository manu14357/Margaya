/**
 * The capture bar's token parser (DESIGN-SYSTEM §7.3, §13): `@name` picks an
 * assignee, `#label` a label, `!urgent` a priority, date and time words a due
 * date, and "every …" a repeat. Whatever does not match stays in the title,
 * and every date is a local calendar day ("yyyy-MM-dd"), so no timezone
 * shifts it. A word that starts with a backslash is never read as a token.
 *
 * English words are built in. A caller may add the words of one more
 * language (`CaptureVocabulary`); the English ones keep working next to them.
 *
 * The API's Slack command parses with the same rules, so this file is copied
 * byte for byte to apps/api/src/slack-app/capture-parser.ts and has no
 * dependencies; tests/api/slack-app/capture-parser.test.ts keeps them equal.
 */

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/** The same day `months` later, or that month's last day when it is shorter. */
function addMonths(date: Date, months: number): Date {
  const first = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const last = daysInMonth(first.getFullYear(), first.getMonth());
  return new Date(
    first.getFullYear(),
    first.getMonth(),
    Math.min(date.getDate(), last),
  );
}

/** Monday of the date's week, at local midnight. */
function startOfIsoWeek(date: Date): Date {
  return addDays(startOfDay(date), -((date.getDay() + 6) % 7));
}

export type CapturePriority = "urgent" | "high" | "medium" | "low";

export const CAPTURE_PRIORITIES: readonly CapturePriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
];

export type CaptureMember = { id: string; name: string };
export type CaptureLabel = { name: string; color: string };

/** A repeat the text asks for, in the shape of the task repeat rule. */
export type CaptureRepeat = {
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  /** Weekly: 0 Sunday to 6 Saturday. */
  weekdays?: number[];
  /** Monthly: 1 to 31. */
  monthDay?: number;
  /** Monthly, with monthWeekday: the 1st to 4th (1 to 4) or last (-1) one. */
  monthWeek?: 1 | 2 | 3 | 4 | -1;
  monthWeekday?: number;
};

/**
 * The date and repeat words of one language. Lists hold every spelling that
 * should match, in any case; a term may be several words ("tous les").
 */
export type CaptureVocabulary = {
  today: readonly string[];
  tomorrow: readonly string[];
  /** "next" next to a weekday or "week" (before or after it). */
  next: readonly string[];
  /** One term for "next week", where the language has it. */
  nextWeek?: readonly string[];
  /** "last" before a weekday in a repeat ("every last friday"). */
  last?: readonly string[];
  every: readonly string[];
  /** After the unit or weekday instead: "2週間ごと", "월요일마다". */
  everySuffix?: readonly string[];
  /** "in" of "in 3 days", before the number. */
  inPrefix: readonly string[];
  /** After the unit instead: "3 gün sonra", "3日後". */
  inSuffix?: readonly string[];
  day: readonly string[];
  week: readonly string[];
  month: readonly string[];
  year: readonly string[];
  /** One word for "every day", "every week", … where it cannot mean anything else. */
  daily?: readonly string[];
  weekly?: readonly string[];
  monthly?: readonly string[];
  yearly?: readonly string[];
  /** "every weekday": Monday to Friday. */
  workdays?: readonly string[];
  /** "todo dia 15": the word that makes a number after "every" a day of the month. */
  dayOfMonth?: readonly string[];
  /** Words dropped with the date or time they lead: on, by, due, at. */
  leadIns: readonly string[];
  /** Words allowed inside a phrase: "the", "of", "and". */
  joiners: readonly string[];
  /** Words that trail a date, attached or not: "まで", "को". */
  particles?: readonly string[];
  /** Seven lists, Sunday first. */
  weekdays: readonly (readonly string[])[];
  /** Weekday spellings that are also everyday words; they need "on", "next" or "every". */
  shyWeekdays?: readonly (readonly string[])[];
  /** Twelve lists, January first. */
  months: readonly (readonly string[])[];
  /** What marks a number as a day: "st", "th", "." in German, "日". */
  ordinals: readonly string[];
  am: readonly string[];
  pm: readonly string[];
  /** After the hour: "15h", "15 Uhr", "15時". */
  hour?: readonly string[];
  /** After the minutes: "15時30分". */
  minute?: readonly string[];
  /** Number words inside a repeat or "in N days". */
  numerals?: Readonly<Record<string, number>>;
  /** `@me`. */
  me: readonly string[];
  priorities?: Readonly<Partial<Record<CapturePriority, readonly string[]>>>;
  /** Order of an all-number date such as 12/10/2026. */
  dateOrder: "dmy" | "mdy" | "ymd";
  /**
   * The language writes phrases without spaces (Japanese, Chinese) or glues
   * particles on (Korean): a word made up only of known terms is read as
   * that phrase.
   */
  compact?: boolean;
  /** Accents change the meaning (Vietnamese): match them exactly. */
  exactMarks?: boolean;
};

type TokenBase = {
  /** The text as typed, e.g. "@ana" or "next week". */
  raw: string;
  /** Identity for removing a chip: the same raw text is ignored everywhere. */
  key: string;
  start: number;
  end: number;
};

export type CaptureToken =
  | (TokenBase & { kind: "assignee"; member: CaptureMember })
  | (TokenBase & {
      kind: "label";
      name: string;
      color: string;
      /** Not in the workspace yet: it is created with the task. */
      isNew: boolean;
    })
  | (TokenBase & { kind: "priority"; priority: CapturePriority })
  | (TokenBase & { kind: "due"; date: string })
  | (TokenBase & { kind: "time"; time: string })
  | (TokenBase & { kind: "repeat"; repeat: CaptureRepeat });

export type CaptureResult = {
  title: string;
  tokens: CaptureToken[];
  assigneeIds: string[];
  labels: Array<{ name: string; color: string; isNew: boolean }>;
  priority: CapturePriority | null;
  /**
   * A local calendar day, "yyyy-MM-dd": the typed date, else the first day
   * of the typed repeat, else the day of the typed time.
   */
  dueDate: string | null;
  /** A local time of day, "HH:mm". */
  dueTime: string | null;
  repeat: CaptureRepeat | null;
};

export type CaptureContext = {
  members: readonly CaptureMember[];
  labels: readonly CaptureLabel[];
  /** Unknown `#names` become new labels only when the user may create them. */
  allowNewLabels: boolean;
  /** "Now" in local time; date words count from its calendar day. */
  today: Date;
  /** Token keys whose chips were removed: their text stays in the title. */
  ignored?: ReadonlySet<string>;
  /** The words of the user's language; English always works as well. */
  vocabulary?: CaptureVocabulary;
  /** Read "3pm" and "15:00"; off unless the caller's dates are the user's own. */
  times?: boolean;
  /** Read "every monday" and friends; off unless the caller can save a repeat. */
  repeats?: boolean;
  /** The member `@me` means. */
  me?: string;
};

export const NEW_LABEL_COLOR = "gray";

const ENGLISH: CaptureVocabulary = {
  today: ["today"],
  tomorrow: ["tomorrow", "tmrw"],
  next: ["next"],
  last: ["last"],
  every: ["every", "each"],
  inPrefix: ["in"],
  day: ["day", "days"],
  week: ["week", "weeks"],
  month: ["month", "months"],
  year: ["year", "years"],
  workdays: ["weekday", "weekdays", "workday", "workdays", "working day"],
  leadIns: ["on", "by", "due", "at", "until", "till", "before"],
  joiners: ["and", "the", "of", "on"],
  weekdays: [
    ["sunday"],
    ["monday"],
    ["tuesday"],
    ["wednesday"],
    ["thursday"],
    ["friday"],
    ["saturday"],
  ],
  months: [
    ["january"],
    ["february"],
    ["march"],
    ["april"],
    ["may"],
    ["june"],
    ["july"],
    ["august"],
    ["september"],
    ["october"],
    ["november"],
    ["december"],
  ],
  ordinals: ["st", "nd", "rd", "th"],
  am: ["am", "a.m."],
  pm: ["pm", "p.m."],
  numerals: {
    other: 2,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  },
  me: ["me", "myself"],
  priorities: {
    urgent: ["urgent"],
    high: ["high"],
    medium: ["medium"],
    low: ["low"],
  },
  dateOrder: "mdy",
};

// Short English forms read only in English: in another language they are
// words of their own ("mon" in French, "mar" in Spanish).
const ENGLISH_SHORT: Pick<
  CaptureVocabulary,
  "weekdays" | "shyWeekdays" | "months"
> = {
  weekdays: [
    [],
    ["mon"],
    ["tue", "tues"],
    ["weds"],
    ["thu", "thur", "thurs"],
    ["fri"],
    [],
  ],
  shyWeekdays: [["sun"], [], [], ["wed"], [], [], ["sat"]],
  months: [
    ["jan"],
    ["feb"],
    ["mar"],
    ["apr"],
    [],
    ["jun"],
    ["jul"],
    ["aug"],
    ["sep", "sept"],
    ["oct"],
    ["nov"],
    ["dec"],
  ],
};

type Unit = "day" | "week" | "month" | "year";

type Role =
  | "today"
  | "tomorrow"
  | "next"
  | "nextWeek"
  | "last"
  | "every"
  | "everySuffix"
  | "inPrefix"
  | "inSuffix"
  | Unit
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly"
  | "workdays"
  | "dayOfMonth"
  | "leadIn"
  | "joiner"
  | "particle"
  | "weekday"
  | "monthName"
  | "ordinal"
  | "am"
  | "pm"
  | "hour"
  | "minute"
  | "numeral";

type Entry = { role: Role; value: number; shy: boolean };

type Lexicon = {
  terms: Map<string, Entry[]>;
  /** The most words one term spans. */
  maxWords: number;
  /** The longest one-word term, for splitting unspaced phrases. */
  maxLength: number;
  dotOrdinal: boolean;
  compact: boolean;
  keepMarks: boolean;
  dateOrder: CaptureVocabulary["dateOrder"];
  me: Set<string>;
  priorities: Array<[CapturePriority, string[]]>;
};

/** Lowercased, with full-width forms, Devanagari digits and accents folded. */
function fold(text: string, keepMarks: boolean): string {
  let out = "";
  for (const char of text.normalize("NFC").toLowerCase()) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0).toLowerCase();
    } else if (code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966);
    } else if (char === "ς") {
      out += "σ";
    } else if (char === "ı") {
      out += "i";
    } else if (char === "’" || char === "ʼ") {
      out += "'";
    } else if (!keepMarks && code >= 0x00c0 && code < 0x0530) {
      // Latin, Greek and Cyrillic only: other scripts need their marks.
      out += char.normalize("NFD").replace(/[̀-ͯ]/g, "");
    } else {
      out += char;
    }
  }
  return out;
}

const SIMPLE_ROLES: ReadonlyArray<[keyof CaptureVocabulary & string, Role]> = [
  ["today", "today"],
  ["tomorrow", "tomorrow"],
  ["next", "next"],
  ["nextWeek", "nextWeek"],
  ["last", "last"],
  ["every", "every"],
  ["everySuffix", "everySuffix"],
  ["inPrefix", "inPrefix"],
  ["inSuffix", "inSuffix"],
  ["day", "day"],
  ["week", "week"],
  ["month", "month"],
  ["year", "year"],
  ["daily", "daily"],
  ["weekly", "weekly"],
  ["monthly", "monthly"],
  ["yearly", "yearly"],
  ["workdays", "workdays"],
  ["dayOfMonth", "dayOfMonth"],
  ["leadIns", "leadIn"],
  ["joiners", "joiner"],
  ["particles", "particle"],
  ["ordinals", "ordinal"],
  ["am", "am"],
  ["pm", "pm"],
  ["hour", "hour"],
  ["minute", "minute"],
];

function addVocabulary(
  lexicon: Lexicon,
  vocabulary: Partial<CaptureVocabulary>,
): void {
  const add = (term: string, role: Role, value = 0, shy = false) => {
    const key = fold(term, lexicon.keepMarks)
      .replace(/\./g, "")
      .trim()
      .replace(/\s+/g, " ");
    if (!key) {
      if (role === "ordinal" && term.includes(".")) lexicon.dotOrdinal = true;
      return;
    }
    const entries = lexicon.terms.get(key) ?? [];
    if (!entries.some((entry) => entry.role === role)) {
      entries.push({ role, value, shy });
    }
    lexicon.terms.set(key, entries);
    const words = key.split(" ").length;
    lexicon.maxWords = Math.max(lexicon.maxWords, words);
    if (words === 1)
      lexicon.maxLength = Math.max(lexicon.maxLength, key.length);
  };

  for (const [field, role] of SIMPLE_ROLES) {
    const list = vocabulary[field];
    if (Array.isArray(list)) {
      for (const term of list) if (typeof term === "string") add(term, role);
    }
  }
  vocabulary.weekdays?.forEach((list, day) => {
    for (const term of list) add(term, "weekday", day);
  });
  vocabulary.shyWeekdays?.forEach((list, day) => {
    for (const term of list) add(term, "weekday", day, true);
  });
  vocabulary.months?.forEach((list, month) => {
    for (const term of list) add(term, "monthName", month);
  });
  for (const [term, value] of Object.entries(vocabulary.numerals ?? {})) {
    add(term, "numeral", value);
  }
  for (const term of vocabulary.me ?? []) {
    lexicon.me.add(compactName(fold(term, lexicon.keepMarks)));
  }
  for (const priority of CAPTURE_PRIORITIES) {
    const names = vocabulary.priorities?.[priority];
    if (!names) continue;
    const known = lexicon.priorities.find((entry) => entry[0] === priority);
    const folded = names
      .map((name) => compactName(fold(name, lexicon.keepMarks)))
      .filter(Boolean);
    if (known) known[1].push(...folded);
    else lexicon.priorities.push([priority, folded]);
  }
}

function buildLexicon(vocabulary: CaptureVocabulary | undefined): Lexicon {
  const lexicon: Lexicon = {
    terms: new Map(),
    maxWords: 1,
    maxLength: 1,
    dotOrdinal: false,
    compact: vocabulary?.compact ?? false,
    keepMarks: vocabulary?.exactMarks ?? false,
    dateOrder: vocabulary?.dateOrder ?? ENGLISH.dateOrder,
    me: new Set(),
    priorities: [],
  };
  addVocabulary(lexicon, ENGLISH);
  if (vocabulary) addVocabulary(lexicon, vocabulary);
  else addVocabulary(lexicon, ENGLISH_SHORT);
  return lexicon;
}

let englishLexicon: Lexicon | undefined;
const lexicons = new WeakMap<CaptureVocabulary, Lexicon>();

function lexiconOf(vocabulary: CaptureVocabulary | undefined): Lexicon {
  if (!vocabulary) {
    englishLexicon ??= buildLexicon(undefined);
    return englishLexicon;
  }
  let lexicon = lexicons.get(vocabulary);
  if (!lexicon) {
    lexicon = buildLexicon(vocabulary);
    lexicons.set(vocabulary, lexicon);
  }
  return lexicon;
}

/** Trailing punctuation a token may carry ("@ana," "fri."). */
const TRAILING = /[,.;:!?)]+$/;
/** The same without the dot, which also ends "12.10." and "1." (the first). */
const TRAILING_NO_DOT = /[,;:!?)、。，；：！？）]+$/;

type Word = {
  text: string;
  start: number;
  end: number;
  /** The folded word without trailing punctuation; a trailing dot stays. */
  core: string;
  /** Index of its first piece, and how many it has. */
  first: number;
  count: number;
  /** Never matched: a sigil word, an escaped word or a removed chip's text. */
  closed: boolean;
};

/** A word, or one term of an unspaced word ("毎週月曜日" is three pieces). */
type Piece = { text: string; word: number };

function bare(text: string): string {
  return text.replace(TRAILING, "").toLowerCase();
}

/** Lowercased, without spaces, dots, dashes or underscores. */
export function compactName(name: string): string {
  return name.toLowerCase().replace(/[\s._-]+/g, "");
}

function toDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function toTime(minutes: number): string {
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  return `${hours}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Splits an unspaced run into known terms, longest first; null when it has other text. */
function segment(run: string, lexicon: Lexicon): string[] | null {
  const dead = new Set<number>();
  const walk = (from: number): string[] | null => {
    if (from === run.length) return [];
    if (dead.has(from)) return null;
    const longest = Math.min(lexicon.maxLength, run.length - from);
    for (let length = longest; length >= 1; length -= 1) {
      const part = run.slice(from, from + length);
      if (!lexicon.terms.has(part)) continue;
      const rest = walk(from + length);
      if (rest) return [part, ...rest];
    }
    dead.add(from);
    return null;
  };
  return walk(0);
}

/** The terms and numbers a word is made of, or the word itself. */
function piecesOf(core: string, lexicon: Lexicon): string[] {
  const plain = core.replace(/\.+$/, "");
  const key = plain.replace(/\./g, "");
  if (!key) return [plain];
  if (lexicon.terms.has(key)) return [key];
  // Dates and times keep their punctuation: 12/10, 15:00, 12.10, 2026-10-12.
  if (/[/:]/.test(plain) || /^\d[\d.-]*$/.test(plain)) return [plain];
  const runs = key.match(/\d+|\D+/g) ?? [key];
  if (runs.length === 1 && !lexicon.compact) return [key];
  const pieces: string[] = [];
  for (const run of runs) {
    if (/^\d/.test(run) || lexicon.terms.has(run)) {
      pieces.push(run);
      continue;
    }
    if (!lexicon.compact || run.length > 16) return [key];
    const parts = segment(run, lexicon);
    if (!parts) return [key];
    pieces.push(...parts);
  }
  return pieces;
}

/** A real calendar day, or null (31 Feb). */
function calendarDay(year: number, month: number, day: number): Date | null {
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const date = new Date(year, month, day);
  date.setFullYear(year);
  return date.getMonth() === month && date.getDate() === day ? date : null;
}

/** A day and month this year, or next year once it has passed. */
function dayOfMonth(
  today: Date,
  month: number,
  day: number,
  year?: number,
): Date | null {
  if (year !== undefined) return calendarDay(year, month, day);
  const thisYear = calendarDay(today.getFullYear(), month, day);
  if (thisYear && thisYear.getTime() >= today.getTime()) return thisYear;
  return calendarDay(today.getFullYear() + 1, month, day);
}

/** The next given weekday strictly after today (1 to 7 days ahead). */
function nextWeekday(today: Date, weekday: number): Date {
  return addDays(today, (weekday - today.getDay() + 7) % 7 || 7);
}

/** The given weekday in the week after this one (weeks start on Monday). */
function weekdayNextWeek(today: Date, weekday: number): Date {
  return addDays(startOfIsoWeek(addDays(today, 7)), (weekday + 6) % 7);
}

/** The next day with this day-of-month number, today included. */
function nextMonthDay(today: Date, day: number): Date | null {
  for (let offset = 0; offset < 12; offset += 1) {
    const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    const date = calendarDay(month.getFullYear(), month.getMonth(), day);
    if (date && date.getTime() >= today.getTime()) return date;
  }
  return null;
}

/** The first day a repeat falls on, today included. */
function firstOccurrence(repeat: CaptureRepeat, today: Date): Date {
  if (repeat.frequency === "weekly" && repeat.weekdays?.length) {
    for (let offset = 0; offset < 7; offset += 1) {
      const date = addDays(today, offset);
      if (repeat.weekdays.includes(date.getDay())) return date;
    }
  }
  if (
    repeat.frequency === "monthly" &&
    repeat.monthWeek &&
    repeat.monthWeekday !== undefined
  ) {
    for (let offset = 0; offset < 2; offset += 1) {
      const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
      const last = daysInMonth(month.getFullYear(), month.getMonth());
      const from = repeat.monthWeek < 0 ? last - 6 : repeat.monthWeek * 7 - 6;
      const first = new Date(month.getFullYear(), month.getMonth(), from);
      const date = addDays(
        first,
        (repeat.monthWeekday - first.getDay() + 7) % 7,
      );
      if (date.getTime() >= today.getTime()) return date;
    }
  }
  if (repeat.frequency === "monthly" && repeat.monthDay) {
    // The API clamps a day to shorter months, and so does the first one.
    for (let offset = 0; offset < 2; offset += 1) {
      const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
      const last = daysInMonth(month.getFullYear(), month.getMonth());
      const date = new Date(
        month.getFullYear(),
        month.getMonth(),
        Math.min(repeat.monthDay, last),
      );
      if (date.getTime() >= today.getTime()) return date;
    }
  }
  return today;
}

type Found = { length: number; entry: Entry };

type Match =
  | { kind: "due"; length: number; date: Date }
  | { kind: "time"; length: number; minutes: number }
  | { kind: "repeat"; length: number; repeat: CaptureRepeat };

/** The grammar over one text's pieces. */
function reader(
  words: readonly Word[],
  pieces: readonly Piece[],
  used: readonly boolean[],
  lexicon: Lexicon,
  now: Date,
) {
  const today = startOfDay(now);

  const at = (index: number): Piece | null => {
    const piece = pieces[index];
    if (!piece || used[index] || words[piece.word]?.closed) return null;
    return piece;
  };
  const alone = (piece: Piece) => words[piece.word]?.count === 1;

  /** The longest term with this role starting at `index`. */
  const find = (index: number, role: Role): Found | null => {
    const first = at(index);
    if (!first) return null;
    let longest = 1;
    if (alone(first)) {
      while (longest < lexicon.maxWords) {
        const next = at(index + longest);
        if (!next || !alone(next)) break;
        longest += 1;
      }
    }
    for (let length = longest; length >= 1; length -= 1) {
      let key = first.text;
      for (let offset = 1; offset < length; offset += 1) {
        key += ` ${pieces[index + offset]?.text ?? ""}`;
      }
      const entry = lexicon.terms.get(key)?.find((item) => item.role === role);
      if (entry) return { length, entry };
    }
    return null;
  };

  const digits = (index: number, max = 4): number | null => {
    const piece = at(index);
    if (!piece || !/^\d+$/.test(piece.text) || piece.text.length > max) {
      return null;
    }
    return Number(piece.text);
  };

  /** A number in digits, or a number word ("two"). */
  const count = (index: number): { length: number; value: number } | null => {
    const value = digits(index, 3);
    if (value !== null) return value > 0 ? { length: 1, value } : null;
    const word = find(index, "numeral");
    return word ? { length: word.length, value: word.entry.value } : null;
  };

  /** A day number that says it is one: "15th", "15.", "15日", "15 तारीख". */
  const ordinal = (index: number): { length: number; value: number } | null => {
    const value = digits(index, 2);
    const piece = at(index);
    if (value === null || !piece || value < 1 || value > 31) return null;
    const suffix = find(index + 1, "ordinal");
    const next = pieces[index + 1];
    // A short suffix must be glued on ("15th"); a word may follow ("15 числа").
    if (suffix && next && (next.word === piece.word || next.text.length >= 4)) {
      return { length: 1 + suffix.length, value };
    }
    if (
      lexicon.dotOrdinal &&
      alone(piece) &&
      words[piece.word]?.core.endsWith(".")
    ) {
      return { length: 1, value };
    }
    return null;
  };

  const plainDay = (
    index: number,
  ): { length: number; value: number } | null => {
    const value = digits(index, 2);
    return value !== null && value >= 1 && value <= 31
      ? { length: 1, value }
      : null;
  };

  const unit = (index: number): { length: number; unit: Unit } | null => {
    for (const name of ["day", "week", "month", "year"] as const) {
      const found = find(index, name);
      if (found) return { length: found.length, unit: name };
    }
    return null;
  };

  /** How many pieces a term with this role takes right before `index`. */
  const wordBefore = (index: number, role: Role): number => {
    for (const length of [2, 1]) {
      const piece = at(index - length);
      if (!piece || !alone(piece)) continue;
      if (find(index - length, role)?.length === length) return length;
    }
    return 0;
  };

  /**
   * Where the lead-in before `index` starts: "on", "bis zum", or "on the"
   * before a day number. `index` itself when there is none.
   */
  const leadStart = (index: number): number => {
    let start = index;
    if (!wordBefore(start, "leadIn")) {
      const joiner = wordBefore(start, "joiner");
      if (!joiner || !wordBefore(start - joiner, "leadIn")) return index;
      start -= joiner;
    }
    for (let taken = 0; taken < 2; taken += 1) {
      const lead = wordBefore(start, "leadIn");
      if (!lead) break;
      start -= lead;
    }
    return start;
  };
  const led = (index: number) => leadStart(index) !== index;
  const trailed = (index: number) => find(index, "particle") !== null;

  const year = (index: number): number | undefined => {
    const piece = at(index);
    if (!piece || !/^\d{4}$/.test(piece.text)) return undefined;
    return Number(piece.text);
  };

  const shifted = (amount: number, by: Unit): Date => {
    if (by === "day") return addDays(today, amount);
    if (by === "week") return addDays(today, amount * 7);
    return addMonths(today, by === "month" ? amount : amount * 12);
  };

  /** 12/10/2026, 12.10.2026, 2026-10-12, and after a lead-in 12/10 or 12.10. */
  const numericDate = (index: number): Date | null => {
    const piece = at(index);
    if (!piece) return null;
    const full = /^(\d{1,4})([/.-])(\d{1,2})\2(\d{1,4})$/.exec(piece.text);
    if (full) {
      const [, a = "", , b = "", c = ""] = full;
      if (a.length === 4) {
        return c.length <= 2
          ? calendarDay(Number(a), Number(b) - 1, Number(c))
          : null;
      }
      if (c.length !== 4 || a.length > 2) return null;
      return lexicon.dateOrder === "dmy"
        ? calendarDay(Number(c), Number(b) - 1, Number(a))
        : calendarDay(Number(c), Number(a) - 1, Number(b));
    }
    const short = /^(\d{1,2})([/.])(\d{1,2})$/.exec(piece.text);
    if (!short || !(led(index) || trailed(index + 1))) return null;
    const [, a = "", separator, b = ""] = short;
    if (lexicon.dateOrder === "dmy") {
      return dayOfMonth(today, Number(b) - 1, Number(a));
    }
    // A dot between two numbers is a date only where days come first.
    if (separator === ".") return null;
    return dayOfMonth(today, Number(a) - 1, Number(b));
  };

  const dateAt = (index: number): Match | null => {
    const due = (date: Date | null, length: number): Match | null =>
      date ? { kind: "due", length, date } : null;

    const todayWord = find(index, "today");
    if (todayWord) return due(today, todayWord.length);
    const tomorrow = find(index, "tomorrow");
    if (tomorrow) return due(addDays(today, 1), tomorrow.length);

    const nextWeekStart = startOfIsoWeek(addDays(today, 7));
    const next = find(index, "next");
    if (next) {
      const after = index + next.length;
      const weekday = find(after, "weekday");
      if (weekday) {
        return due(
          weekdayNextWeek(today, weekday.entry.value),
          next.length + weekday.length,
        );
      }
      const week = find(after, "week");
      if (week) return due(nextWeekStart, next.length + week.length);
    }
    const nextWeek = find(index, "nextWeek");
    if (nextWeek) return due(nextWeekStart, nextWeek.length);
    const week = find(index, "week");
    if (week) {
      const after = find(index + week.length, "next");
      if (after) return due(nextWeekStart, week.length + after.length);
    }

    const weekday = find(index, "weekday");
    if (weekday) {
      const after = find(index + weekday.length, "next");
      if (after) {
        return due(
          weekdayNextWeek(today, weekday.entry.value),
          weekday.length + after.length,
        );
      }
      if (!weekday.entry.shy || led(index)) {
        return due(nextWeekday(today, weekday.entry.value), weekday.length);
      }
    }

    // "in 3 days", "3 days later"
    const inPrefix = find(index, "inPrefix");
    if (inPrefix) {
      const amount = count(index + inPrefix.length);
      const by = amount ? unit(index + inPrefix.length + amount.length) : null;
      if (amount && by) {
        return due(
          shifted(amount.value, by.unit),
          inPrefix.length + amount.length + by.length,
        );
      }
    }
    const amount = count(index);
    if (amount) {
      const by = unit(index + amount.length);
      const later = by
        ? find(index + amount.length + by.length, "inSuffix")
        : null;
      if (by && later) {
        return due(
          shifted(amount.value, by.unit),
          amount.length + by.length + later.length,
        );
      }
    }

    const numeric = numericDate(index);
    if (numeric) return due(numeric, 1);

    // "2027年3月4日", "10月12日": a month number with its mark, then the day.
    if (lexicon.compact) {
      let start = index;
      let explicitYear: number | undefined;
      const yearMark = year(index) ? find(index + 1, "year") : null;
      if (yearMark) {
        explicitYear = year(index);
        start = index + 1 + yearMark.length;
      }
      const month = digits(start, 2);
      const monthMark = month ? find(start + 1, "month") : null;
      const day = monthMark ? ordinal(start + 1 + monthMark.length) : null;
      if (month && monthMark && day) {
        return due(
          dayOfMonth(today, month - 1, day.value, explicitYear),
          start + 1 + monthMark.length + day.length - index,
        );
      }
    }

    // "12 Oct", "12th of October 2027", "12 de octubre"
    const day = ordinal(index) ?? plainDay(index);
    if (day) {
      let after = index + day.length;
      const joiner = find(after, "joiner");
      let month = find(after, "monthName");
      if (!month && joiner) {
        after += joiner.length;
        month = find(after, "monthName");
      }
      if (month) {
        after += month.length;
        const explicitYear = year(after);
        const date = dayOfMonth(
          today,
          month.entry.value,
          day.value,
          explicitYear,
        );
        if (date) {
          return due(
            date,
            after + (explicitYear === undefined ? 0 : 1) - index,
          );
        }
      }
    }
    // "Oct 12", "Oct 12 2027"
    const month = find(index, "monthName");
    if (month) {
      const monthDay =
        ordinal(index + month.length) ?? plainDay(index + month.length);
      if (monthDay) {
        const after = index + month.length + monthDay.length;
        const explicitYear = year(after);
        const date = dayOfMonth(
          today,
          month.entry.value,
          monthDay.value,
          explicitYear,
        );
        if (date) {
          return due(
            date,
            after + (explicitYear === undefined ? 0 : 1) - index,
          );
        }
      }
    }

    // "by the 15th", "am 15.", "15日までに": a day number alone needs a lead.
    const lone = ordinal(index);
    if (lone && (led(index) || trailed(index + lone.length))) {
      return due(nextMonthDay(today, lone.value), lone.length);
    }
    return null;
  };

  const meridiem = (index: number): { length: number; pm: boolean } | null => {
    const pm = find(index, "pm");
    if (pm) return { length: pm.length, pm: true };
    const am = find(index, "am");
    return am ? { length: am.length, pm: false } : null;
  };

  const clock = (hours: number, minutes: number, half?: boolean): number => {
    if (minutes > 59) return -1;
    if (half === undefined) return hours <= 23 ? hours * 60 + minutes : -1;
    if (hours < 1 || hours > 12) return -1;
    return ((hours % 12) + (half ? 12 : 0)) * 60 + minutes;
  };

  const timeAt = (index: number): Match | null => {
    const time = (minutes: number, length: number): Match | null =>
      minutes >= 0 ? { kind: "time", length, minutes } : null;

    // "午後3時", "오후 3시 30분", "शाम 5 बजे"
    const before = meridiem(index);
    const start = before ? index + before.length : index;
    const piece = at(start);
    if (!piece) return null;

    const literal = /^(\d{1,2}):(\d{2})(\D*)$/.exec(piece.text);
    if (literal) {
      const [, hourText = "", minuteText = "", tail = ""] = literal;
      const hours = Number(hourText);
      const minutes = Number(minuteText);
      let half = before?.pm;
      let length = start + 1 - index;
      if (tail) {
        const roles = lexicon.terms.get(tail.replace(/\./g, ""));
        const pm = roles?.some((entry) => entry.role === "pm");
        if (!pm && !roles?.some((entry) => entry.role === "am")) return null;
        half = Boolean(pm);
      } else if (half === undefined) {
        const after = meridiem(start + 1);
        if (after) {
          half = after.pm;
          length += after.length;
        }
      }
      // "9:30" alone is as likely a ratio or a score as a time.
      if (half === undefined && hourText.length < 2 && !led(index)) return null;
      return time(clock(hours, minutes, half), length);
    }

    const hours = digits(start, 2);
    if (hours === null) return null;
    let after = start + 1;
    const mark = find(after, "hour");
    if (mark) {
      after += mark.length;
      let minutes = 0;
      const minutePiece = at(after);
      if (minutePiece && /^\d{2}$/.test(minutePiece.text)) {
        minutes = Number(minutePiece.text);
        after += 1;
        const minuteMark = find(after, "minute");
        if (minuteMark) after += minuteMark.length;
      }
      let half = before?.pm;
      if (half === undefined) {
        const late = meridiem(after);
        if (late) {
          half = late.pm;
          after += late.length;
        }
      }
      // "2h" is more often two hours than two o'clock.
      const short = (pieces[start + 1]?.text.length ?? 0) <= 1;
      if (
        short &&
        half === undefined &&
        after === start + 1 + mark.length &&
        hours < 13 &&
        !led(index)
      ) {
        return null;
      }
      return time(clock(hours, minutes, half), after - index);
    }
    // "am 3." is German for "on the 3rd": a leading mark needs an hour mark.
    if (before) return null;
    const late = meridiem(after);
    if (late)
      return time(clock(hours, 0, late.pm), after + late.length - index);
    return null;
  };

  /** "monday", "mon and thu", "mon, wed, fri" */
  const weekdayList = (
    index: number,
  ): { length: number; days: number[] } | null => {
    const days: number[] = [];
    let after = index;
    for (;;) {
      const weekday = find(after, "weekday");
      if (!weekday) break;
      if (!days.includes(weekday.entry.value)) days.push(weekday.entry.value);
      after += weekday.length;
      const last = pieces[after - 1];
      const listed = /[,、，]$/.test(words[last?.word ?? -1]?.text ?? "");
      if (listed && find(after, "weekday")) continue;
      const joiner = find(after, "joiner");
      if (!joiner || !find(after + joiner.length, "weekday")) break;
      after += joiner.length;
    }
    if (days.length === 0) return null;
    return { length: after - index, days: days.sort((a, b) => a - b) };
  };

  /** Up to two small words between the parts of a repeat ("on the"). */
  const fillers = (index: number): number => {
    let after = index;
    for (let step = 0; step < 2; step += 1) {
      const filler =
        find(after, "joiner") ??
        find(after, "leadIn") ??
        find(after, "dayOfMonth");
      if (!filler) break;
      after += filler.length;
    }
    return after - index;
  };

  const FREQUENCY: Record<Unit, CaptureRepeat["frequency"]> = {
    day: "daily",
    week: "weekly",
    month: "monthly",
    year: "yearly",
  };

  const repeatAt = (index: number): Match | null => {
    const repeats = (repeat: CaptureRepeat, length: number): Match => ({
      kind: "repeat",
      length,
      repeat,
    });

    /** "2nd tuesday" or "last friday": a weekday of the month. */
    const weekdayOfMonth = (at: number) => {
      const last = find(at, "last");
      const nth = last ? null : ordinal(at);
      const week = last ? -1 : nth?.value;
      const length = last?.length ?? nth?.length ?? 0;
      if (week !== -1 && week !== 1 && week !== 2 && week !== 3 && week !== 4) {
        return null;
      }
      const weekday = find(at + length, "weekday");
      if (!weekday) return null;
      return {
        repeat: {
          frequency: "monthly",
          interval: 1,
          monthWeek: week,
          monthWeekday: weekday.entry.value,
        } satisfies CaptureRepeat,
        length: length + weekday.length,
      };
    };

    for (const frequency of ["daily", "weekly", "monthly", "yearly"] as const) {
      const word = find(index, frequency);
      if (word) return repeats({ frequency, interval: 1 }, word.length);
    }

    const every = find(index, "every");
    if (every) {
      const start = index + every.length;
      // "every 2nd tuesday", "every last friday"
      const inMonth = weekdayOfMonth(start);
      if (inMonth) {
        return repeats(inMonth.repeat, start + inMonth.length - index);
      }
      const dayWord = find(start, "dayOfMonth");
      if (dayWord) {
        const day =
          ordinal(start + dayWord.length) ?? plainDay(start + dayWord.length);
        if (day) {
          return repeats(
            { frequency: "monthly", interval: 1, monthDay: day.value },
            start + dayWord.length + day.length - index,
          );
        }
      }
      const workdays = find(start, "workdays");
      if (workdays) {
        return repeats(
          { frequency: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] },
          start + workdays.length - index,
        );
      }
      const day = ordinal(start);
      const nth = day ? unit(start + day.length) : null;
      if (day && nth) {
        // "every 2nd week"
        return repeats(
          { frequency: FREQUENCY[nth.unit], interval: day.value },
          start + day.length + nth.length - index,
        );
      }
      if (day) {
        return repeats(
          { frequency: "monthly", interval: 1, monthDay: day.value },
          start + day.length - index,
        );
      }
      const amount = count(start);
      const by = unit(start + (amount?.length ?? 0));
      if (by && (!amount || amount.value <= 365)) {
        let after = start + (amount?.length ?? 0) + by.length;
        const repeat: CaptureRepeat = {
          frequency: FREQUENCY[by.unit],
          interval: amount?.value ?? 1,
        };
        const skipped = fillers(after);
        if (by.unit === "week") {
          const list = weekdayList(after + skipped);
          if (list) {
            repeat.weekdays = list.days;
            after += skipped + list.length;
          }
        } else if (by.unit === "month") {
          const on = weekdayOfMonth(after + skipped);
          if (on) {
            // "every month on the last friday"
            return repeats(
              { ...on.repeat, interval: repeat.interval },
              after + skipped + on.length - index,
            );
          }
          const monthDay =
            ordinal(after + skipped) ??
            (skipped > 0 ? plainDay(after + skipped) : null);
          if (monthDay) {
            repeat.monthDay = monthDay.value;
            after += skipped + monthDay.length;
          }
        }
        return repeats(repeat, after - index);
      }
      if (!amount) {
        const list = weekdayList(start);
        if (list) {
          return repeats(
            { frequency: "weekly", interval: 1, weekdays: list.days },
            start + list.length - index,
          );
        }
      }
      return null;
    }

    // "2週間ごと", "2주마다", "월요일마다"
    const amount = count(index);
    const by = unit(index + (amount?.length ?? 0));
    if (by && (!amount || amount.value <= 365)) {
      const length = (amount?.length ?? 0) + by.length;
      const suffix = find(index + length, "everySuffix");
      if (suffix) {
        return repeats(
          { frequency: FREQUENCY[by.unit], interval: amount?.value ?? 1 },
          length + suffix.length,
        );
      }
    }
    const weekday = find(index, "weekday");
    const suffix = weekday ? find(index + weekday.length, "everySuffix") : null;
    if (weekday && suffix) {
      return repeats(
        { frequency: "weekly", interval: 1, weekdays: [weekday.entry.value] },
        weekday.length + suffix.length,
      );
    }
    return null;
  };

  /** Particles after a match: the rest of its word, or the next word. */
  const particlesAfter = (index: number): number => {
    let after = index;
    for (;;) {
      const particle = find(after, "particle");
      if (!particle) break;
      after += particle.length;
    }
    return after - index;
  };

  return { dateAt, timeAt, repeatAt, leadStart, particlesAfter };
}

function matchMember(
  query: string,
  members: readonly CaptureMember[],
  lexicon: Lexicon,
  me: string | undefined,
): CaptureMember | null {
  const wanted = compactName(query);
  if (!wanted) return null;
  const keysOf = (member: CaptureMember) => {
    const parts = member.name.trim().toLowerCase().split(/\s+/);
    return [compactName(member.name), compactName(parts[0] ?? "")].filter(
      Boolean,
    );
  };
  const exact = members.filter((member) => keysOf(member).includes(wanted));
  if (exact.length === 1) return exact[0] ?? null;
  if (exact.length > 1) return null;
  if (me && lexicon.me.has(compactName(fold(query, lexicon.keepMarks)))) {
    const self = members.find((member) => member.id === me);
    if (self) return self;
  }
  // A unique prefix ("@an" for Ana) also counts, from two letters on.
  if (wanted.length < 2) return null;
  const prefixed = members.filter((member) =>
    keysOf(member).some((key) => key.startsWith(wanted)),
  );
  return prefixed.length === 1 ? (prefixed[0] ?? null) : null;
}

function matchPriority(
  query: string,
  lexicon: Lexicon,
): CapturePriority | null {
  if (!query) return null;
  const english = CAPTURE_PRIORITIES.find((value) => value.startsWith(query));
  if (english) return english;
  const wanted = compactName(fold(query, lexicon.keepMarks));
  if (!wanted) return null;
  for (const priority of CAPTURE_PRIORITIES) {
    const names = lexicon.priorities.find((entry) => entry[0] === priority);
    if (names?.[1].some((name) => name.startsWith(wanted))) return priority;
  }
  return null;
}

function matchLabel(
  query: string,
  labels: readonly CaptureLabel[],
): CaptureLabel | null {
  const wanted = compactName(query);
  return labels.find((label) => compactName(label.name) === wanted) ?? null;
}

const SIGILS: Record<string, "@" | "#" | "!"> = {
  "@": "@",
  "#": "#",
  "!": "!",
  "＠": "@",
  "＃": "#",
  "！": "!",
};

type Phrase = {
  token: CaptureToken;
  /** The pieces it took. */
  from: number;
  to: number;
};

/** Turns the capture bar's text into a title and task properties. */
export function parseCapture(
  input: string,
  context: CaptureContext,
): CaptureResult {
  const lexicon = lexiconOf(context.vocabulary);
  const ignored = context.ignored ?? new Set<string>();
  const words: Word[] = [];
  const pieces: Piece[] = [];
  const tokens: CaptureToken[] = [];
  /** Character ranges that leave the title. */
  const removed: Array<[number, number]> = [];
  const assigneeIds: string[] = [];
  const labels: CaptureResult["labels"] = [];
  let priority: CapturePriority | null = null;

  for (const match of input.matchAll(/\S+/g)) {
    const text = match[0];
    const start = match.index ?? 0;
    const word: Word = {
      text,
      start,
      end: start + text.length,
      core: fold(text.replace(TRAILING_NO_DOT, ""), lexicon.keepMarks),
      first: pieces.length,
      count: 1,
      closed: false,
    };
    const index = words.length;
    words.push(word);
    const sigil = SIGILS[text[0] ?? ""];
    const body = bare(text.slice(1));

    if (text[0] === "\\" && text.length > 1) {
      // An escaped word is plain text; only the backslash goes.
      word.closed = true;
      removed.push([start, start + 1]);
    } else if (sigil === "@" && body) {
      word.closed = true;
      const key = `assignee:${bare(text)}`;
      const member = ignored.has(key)
        ? null
        : matchMember(body, context.members, lexicon, context.me);
      if (member && !assigneeIds.includes(member.id)) {
        assigneeIds.push(member.id);
        tokens.push({
          kind: "assignee",
          member,
          raw: text,
          key,
          start,
          end: word.end,
        });
        removed.push([start, word.end]);
      }
    } else if (sigil === "#" && body && !/^\d+$/.test(body)) {
      // "#123" reads as a task reference, not a label.
      word.closed = true;
      const key = `label:${bare(text)}`;
      const existing = matchLabel(body, context.labels);
      const name = existing?.name ?? text.slice(1).replace(TRAILING, "");
      const known = labels.some(
        (label) => compactName(label.name) === compactName(name),
      );
      if (!ignored.has(key) && (existing || context.allowNewLabels) && !known) {
        const color = existing?.color ?? NEW_LABEL_COLOR;
        labels.push({ name, color, isNew: !existing });
        tokens.push({
          kind: "label",
          name,
          color,
          isNew: !existing,
          raw: text,
          key,
          start,
          end: word.end,
        });
        removed.push([start, word.end]);
      }
    } else if (sigil === "!" && body) {
      word.closed = true;
      const key = `priority:${bare(text)}`;
      const found: CapturePriority | null =
        priority !== null || ignored.has(key)
          ? null
          : matchPriority(body, lexicon);
      if (found) {
        priority = found;
        tokens.push({
          kind: "priority",
          priority: found,
          raw: text,
          key,
          start,
          end: word.end,
        });
        removed.push([start, word.end]);
      }
    }

    const parts = word.closed ? [word.core] : piecesOf(word.core, lexicon);
    word.count = parts.length;
    for (const part of parts) pieces.push({ text: part, word: index });
  }

  const used: boolean[] = pieces.map(() => false);
  const grammar = reader(words, pieces, used, lexicon, context.today);
  let phrases: Phrase[] = [];
  const has = (kind: CaptureToken["kind"]) =>
    phrases.some((phrase) => phrase.token.kind === kind);

  for (let index = 0; index < pieces.length; ) {
    const piece = pieces[index];
    if (!piece || used[index] || words[piece.word]?.closed) {
      index += 1;
      continue;
    }
    const match =
      (context.repeats && !has("repeat") ? grammar.repeatAt(index) : null) ??
      (has("due") ? null : grammar.dateAt(index)) ??
      (context.times && !has("time") ? grammar.timeAt(index) : null);
    if (!match) {
      index += 1;
      continue;
    }
    const from = match.kind === "repeat" ? index : grammar.leadStart(index);
    const to =
      index + match.length + grammar.particlesAfter(index + match.length);
    const firstWord = words[pieces[from]?.word ?? 0];
    const lastWord = words[pieces[to - 1]?.word ?? 0];
    if (!firstWord || !lastWord) {
      index += 1;
      continue;
    }
    const raw = input.slice(firstWord.start, lastWord.end);
    const key = `${match.kind}:${bare(raw)}`;
    if (ignored.has(key)) {
      // A removed chip's words are plain text, not the start of another one.
      for (
        let at = pieces[from]?.word ?? 0;
        at <= (pieces[to - 1]?.word ?? 0);
        at += 1
      ) {
        const word = words[at];
        if (word) word.closed = true;
      }
      index = to;
      continue;
    }
    const base = { raw, key, start: firstWord.start, end: lastWord.end };
    const token: CaptureToken =
      match.kind === "due"
        ? { ...base, kind: "due", date: toDay(match.date) }
        : match.kind === "time"
          ? { ...base, kind: "time", time: toTime(match.minutes) }
          : { ...base, kind: "repeat", repeat: match.repeat };
    for (let at = from; at < to; at += 1) used[at] = true;
    phrases.push({ token, from, to });
    index = to;
  }

  // A word split into terms counts only when every term was read: "明日" in
  // "明日の会議" is part of a title, not a date.
  for (let changed = true; changed; ) {
    changed = false;
    for (const word of words) {
      let taken = 0;
      for (let at = word.first; at < word.first + word.count; at += 1) {
        if (used[at]) taken += 1;
      }
      if (taken === 0 || taken === word.count) continue;
      const last = word.first + word.count;
      phrases = phrases.filter((phrase) => {
        if (phrase.to <= word.first || phrase.from >= last) return true;
        for (let at = phrase.from; at < phrase.to; at += 1) used[at] = false;
        changed = true;
        return false;
      });
    }
  }

  for (const phrase of phrases) {
    tokens.push(phrase.token);
    removed.push([phrase.token.start, phrase.token.end]);
  }
  tokens.sort((a, b) => a.start - b.start);

  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let repeat: CaptureRepeat | null = null;
  for (const token of tokens) {
    if (token.kind === "due") dueDate = token.date;
    else if (token.kind === "time") dueTime = token.time;
    else if (token.kind === "repeat") repeat = token.repeat;
  }
  const today = startOfDay(context.today);
  if (dueDate === null && repeat) {
    dueDate = toDay(firstOccurrence(repeat, today));
  }
  if (dueDate === null && dueTime !== null) {
    // A time that has passed today means tomorrow.
    const [hours = 0, minutes = 0] = dueTime.split(":").map(Number);
    const nowMinutes =
      context.today.getHours() * 60 + context.today.getMinutes();
    dueDate = toDay(
      hours * 60 + minutes > nowMinutes ? today : addDays(today, 1),
    );
  }

  let title = "";
  let cursor = 0;
  for (const [start, end] of removed.sort((a, b) => a[0] - b[0])) {
    // No space is added: a date inside unspaced text leaves none behind.
    title += input.slice(cursor, start);
    cursor = end;
  }
  title += input.slice(cursor);

  return {
    title: title.replace(/\s+/g, " ").trim(),
    tokens,
    assigneeIds,
    labels,
    priority,
    dueDate,
    dueTime,
    repeat,
  };
}

/**
 * The API's timestamp for a parsed due day: local midnight of that day, or
 * the parsed time ("HH:mm") on it.
 */
export function dueDateToIso(day: string, time?: string | null): string {
  const [year = Number.NaN, month = Number.NaN, date = Number.NaN] = day
    .split("-")
    .map(Number);
  const [hours = 0, minutes = 0] = (time ?? "").split(":").map(Number);
  return new Date(
    year,
    month - 1,
    date,
    hours || 0,
    minutes || 0,
  ).toISOString();
}
