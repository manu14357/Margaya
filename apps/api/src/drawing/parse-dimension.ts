import type { DRAWING_FEATURES } from "../database/schema";
import {
  fitDeviation,
  generalTolerance,
  type ToleranceClass,
} from "./tolerances";

// Reads one drawing callout ("Ø12 ±0.05", "25.4 +0.1/-0", "M8x1.25-6H") into
// a feature, a nominal and limits. Pure text in, numbers out: no model is
// asked for a number a drawing states. What the text leaves open stays null.

export type DrawingFeature = (typeof DRAWING_FEATURES)[number];

export type ParsedDimension = {
  /** The callout, tidied: one spelling for ±, Ø, × and the minus sign. */
  text: string;
  feature: DrawingFeature;
  /** number: checked against limits. pass_fail: a gauge or a look decides. */
  kind: "number" | "pass_fail";
  /** How many places the callout stands for ("4x Ø8"). */
  quantity: number;
  nominal: number | null;
  lower: number | null;
  upper: number | null;
  unit: string | null;
  /** Where the limits come from. */
  tolerance: "stated" | "fit" | "general" | "none";
  /** A size in brackets: for information, never inspected. */
  reference: boolean;
  /** 0 to 1: how surely the text is this callout and nothing else. */
  confidence: number;
};

export type ParseOptions = {
  /** What a bare number is measured in; the callout's own mark wins. */
  unit?: "mm" | "in";
  /** The drawing's ISO 2768-1 class for sizes without a tolerance. */
  toleranceClass?: ToleranceClass | null;
};

const NUMBER = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const UNIT = `(?:mm|in|inch|"|″)`;
const MAX_LENGTH = 120;

/** Rounds away the noise of adding decimals (12 + 0.05). */
const tidy = (value: number) => Math.round(value * 1e6) / 1e6;

/** One spelling per symbol, and a point as the decimal mark. */
export function normalizeCallout(raw: string): string {
  return (
    raw
      // The codes drafting programs write for symbols without a font.
      .replace(/%%c/gi, "Ø")
      .replace(/%%d/gi, "°")
      .replace(/%%p/gi, "±")
      .replace(/[⌀∅ϕφΦø]/g, "Ø")
      .replace(/\+\s*\/\s*[-−–]/g, "±")
      .replace(/[−–—‐‑]/g, "-")
      .replace(/[×✕]/g, "x")
      .replace(/º|˚/g, "°")
      .replace(/[′’]/g, "'")
      .replace(/[″”“]/g, '"')
      .replace(/µ/g, "μ")
      .replace(/(\d),(\d)/g, "$1.$2")
      .replace(/\s+/g, " ")
      .trim()
  );
}

type Limits = Pick<ParsedDimension, "nominal" | "lower" | "upper"> & {
  tolerance: ParsedDimension["tolerance"];
  /** Two different sizes in one callout, such as the two parts of a fit. */
  unclear?: boolean;
};

const re = (source: string) => new RegExp(`^${source}$`, "i");
const PLUS_MINUS = re(String.raw`(${NUMBER})\s*±\s*(${NUMBER})`);
const TWO_SIDED = re(
  // Something has to part the size from its first side, or "30" reads as 3 and 0.
  String.raw`(${NUMBER})(?:\s*\(\s*|\s+|(?=[+-]))([+-]?)\s*(${NUMBER})\s*(?:\/|\s)\s*([+-]?)\s*(${NUMBER})\s*\)?`,
);
const ONE_SIDED = re(String.raw`(${NUMBER})\s*([+-])\s*(${NUMBER})`);
const RANGE = re(String.raw`(${NUMBER})\s*(?:-|\/|\.\.\.?|…)\s*(${NUMBER})`);
const AT_MOST = re(
  String.raw`(?:(?:max\.?|≤|<)\s*(${NUMBER})|(${NUMBER})\s*max\.?)`,
);
const AT_LEAST = re(
  String.raw`(?:(?:min\.?|≥|>)\s*(${NUMBER})|(${NUMBER})\s*min\.?)`,
);
const PLAIN = re(`(${NUMBER})`);
const FIT = new RegExp(
  String.raw`^(${NUMBER})\s*((?:JS|js|[A-Za-z])\d{1,2})(?:\s*\/\s*((?:js|[a-z])\d{1,2}))?(?:\s*\(\s*([+-]?\s*${NUMBER})\s*[\/ ]\s*([+-]?\s*${NUMBER})\s*\))?$`,
);

/** The size and its limits, from what is left once symbols are taken off. */
function readLimits(
  rest: string,
  feature: DrawingFeature,
  options: ParseOptions,
  inches: boolean,
): Limits | null {
  let match = PLUS_MINUS.exec(rest);
  if (match) {
    const nominal = Number(match[1]);
    const spread = Number(match[2]);
    return {
      nominal,
      lower: tidy(nominal - spread),
      upper: tidy(nominal + spread),
      tolerance: "stated",
    };
  }
  match = TWO_SIDED.exec(rest);
  // "10 12 14" is three numbers, not a tolerance: one side carries a sign.
  if (match && (match[2] || match[4])) {
    const nominal = Number(match[1]);
    const first = Number(match[3]) * (match[2] === "-" ? -1 : 1);
    const second = Number(match[5]) * (match[4] === "-" ? -1 : 1);
    return {
      nominal,
      lower: tidy(nominal + Math.min(first, second)),
      upper: tidy(nominal + Math.max(first, second)),
      tolerance: "stated",
    };
  }
  match = FIT.exec(rest);
  if (match && feature !== "angle" && !inches) {
    const nominal = Number(match[1]);
    const code = match[2] as string;
    if (match[4] && match[5]) {
      const sides = [match[4], match[5]].map((side) =>
        Number(side.replace(/\s/g, "")),
      );
      return {
        nominal,
        lower: tidy(nominal + Math.min(...sides)),
        upper: tidy(nominal + Math.max(...sides)),
        tolerance: "fit",
      };
    }
    // "12 H7/g6" is a hole and a shaft: two parts, so no limits for one.
    if (match[3]) {
      return {
        nominal,
        lower: null,
        upper: null,
        tolerance: "none",
        unclear: true,
      };
    }
    const deviation = fitDeviation(nominal, code);
    // A letter and digits the tables don't know is a part of some other text.
    if (!deviation) return null;
    return {
      nominal,
      lower: tidy(nominal + deviation.lower),
      upper: tidy(nominal + deviation.upper),
      tolerance: "fit",
    };
  }
  match = ONE_SIDED.exec(rest);
  if (match) {
    const nominal = Number(match[1]);
    const second = Number(match[3]);
    // "10-12": a range, not a size with a tolerance as large as itself.
    if (match[2] === "-" && second >= nominal) {
      return {
        nominal: null,
        lower: nominal,
        upper: second,
        tolerance: "stated",
      };
    }
    if (match[2] === "-" && second > nominal / 2) {
      return {
        nominal: null,
        lower: second,
        upper: nominal,
        tolerance: "stated",
        unclear: true,
      };
    }
    const other = tidy(nominal + (match[2] === "-" ? -second : second));
    return {
      nominal,
      lower: Math.min(nominal, other),
      upper: Math.max(nominal, other),
      tolerance: "stated",
    };
  }
  match = AT_MOST.exec(rest);
  if (match) {
    return {
      nominal: null,
      lower: null,
      upper: Number(match[1] ?? match[2]),
      tolerance: "stated",
    };
  }
  match = AT_LEAST.exec(rest);
  if (match) {
    return {
      nominal: null,
      lower: Number(match[1] ?? match[2]),
      upper: null,
      tolerance: "stated",
    };
  }
  match = RANGE.exec(rest);
  if (match) {
    const sides = [Number(match[1]), Number(match[2])];
    return {
      nominal: null,
      lower: Math.min(...sides),
      upper: Math.max(...sides),
      tolerance: "stated",
    };
  }
  match = PLAIN.exec(rest);
  if (!match) return null;
  const nominal = Number(match[1]);
  const general =
    options.toleranceClass && !inches && feature !== "angle"
      ? generalTolerance(
          nominal,
          options.toleranceClass,
          feature === "radius" || feature === "chamfer" ? "edge" : "linear",
        )
      : null;
  return general === null
    ? { nominal, lower: null, upper: null, tolerance: "none" }
    : {
        nominal,
        lower: tidy(nominal - general),
        upper: tidy(nominal + general),
        tolerance: "general",
      };
}

const METRIC_THREAD = new RegExp(
  String.raw`^M\s?(${NUMBER})(?:\s*x\s*(${NUMBER}))?(?:\s*-?\s*(\d[A-Za-z]{1,2}(?:\s*\d[A-Za-z])?))?(?:\s*-?\s*(LH))?(\s.*)?$`,
);
const INCH_THREAD =
  /^(?:#?\d+|\d+\s+\d+\/\d+|\d+\/\d+|\d*\.\d+)\s*"?\s*-\s*\d+\s*(?:UNC|UNF|UNEF|UNS|UNR|UN|NPT|NPTF|NPSM)(?:\s*-?\s*[123][AB])?(?:\s*-?\s*LH)?(?:\s.*)?$/i;
const PIPE_THREAD =
  /^(?:(?:G|Rp|Rc|R)\s?\d+(?:\s*\/\s*\d+)?(?:\s+\d+\/\d+)?"?\s?[AB]?|\d+(?:\/\d+)?"?\s*(?:NPT|NPTF|BSPP|BSPT|BSP))$/i;
const TRAPEZOID_THREAD = new RegExp(
  String.raw`^(?:Tr|Acme)\s?${NUMBER}\s*x\s*${NUMBER}`,
  "i",
);
const ROUGHNESS = new RegExp(
  String.raw`^(?:√\s*)?(R(?:a|z|q|t|max|p|v|k))\s*=?\s*(?:(max|min)\.?\s*)?(${NUMBER})(?:\s*(μm|μin|um|mm))?\s*(max|min)?\.?$`,
  "i",
);
const GEOMETRIC_SYMBOL = "⏤⏥○⌭⌒⌓∥⫽⊥∠⌖◎⌯↗⌰";
const GEOMETRIC = new RegExp(
  String.raw`^(?:([${GEOMETRIC_SYMBOL}])|(straightness|flatness|roundness|circularity|cylindricity|parallelism|perpendicularity|squareness|angularity|position|true position|concentricity|coaxiality|symmetry|runout|total runout|circular runout|profile))\s*[|:]?\s*(Ø)?\s*(${NUMBER})\s*[ⓂⓁⓅⓈ]?((?:\s*[| ]?\s*[A-Z]\s*[ⓂⓁ]?(?:-[A-Z])?){0,3})$`,
  "i",
);
const CHAMFER = new RegExp(
  String.raw`^(${NUMBER}(?:\s*±\s*${NUMBER})?)\s*x\s*(\d{2}(?:\.\d+)?)\s*°$`,
);
const SHORT_CHAMFER = new RegExp(String.raw`^C\s?(${NUMBER})$`);
const ANGLE_PARTS =
  /^(\d+(?:\.\d+)?)\s*°(?:\s*(\d{1,2})\s*')?(?:\s*(\d{1,2})\s*")?(.*)$/;

function base(text: string): ParsedDimension {
  return {
    text,
    feature: "other",
    kind: "number",
    quantity: 1,
    nominal: null,
    lower: null,
    upper: null,
    unit: null,
    tolerance: "none",
    reference: false,
    confidence: 0.95,
  };
}

/** Degrees, minutes and seconds as degrees; null when it is no angle. */
function readAngle(
  text: string,
  options: ParseOptions,
): { limits: Limits } | null {
  const match = ANGLE_PARTS.exec(text);
  if (!match) return null;
  const degrees =
    Number(match[1]) +
    Number(match[2] ?? 0) / 60 +
    Number(match[3] ?? 0) / 3600;
  // The tolerance may be in minutes: "30° ±15'".
  const rest = (match[4] ?? "")
    .trim()
    .replace(/(\d+(?:\.\d+)?)\s*°\s*(\d{1,2})\s*'/g, (_, whole, minutes) =>
      String(tidy(Number(whole) + Number(minutes) / 60)),
    )
    .replace(/(\d{1,2}(?:\.\d+)?)\s*'/g, (_, minutes) =>
      String(tidy(Number(minutes) / 60)),
    )
    .replace(/°/g, "");
  const limits = readLimits(
    `${tidy(degrees)} ${rest}`.trim(),
    "angle",
    options,
    false,
  );
  return limits ? { limits } : null;
}

/**
 * A callout read into numbers, or null when the text is something else (a
 * title, a date, a part number).
 */
export function parseDimension(
  raw: string,
  options: ParseOptions = {},
): ParsedDimension | null {
  if (raw.length > MAX_LENGTH) return null;
  const text = normalizeCallout(raw);
  if (!text || !/\d/.test(text)) return null;
  const result = base(text);
  let rest = text;

  const bracketed = /^\((.+)\)$/.exec(rest) ?? /^(.+)\s+REF\.?$/i.exec(rest);
  if (bracketed?.[1] && !bracketed[1].includes("(")) {
    result.reference = true;
    rest = bracketed[1].trim();
  }

  // A chamfer reads like a count ("3x 45°"). A capital X with a space after
  // it is how a count is written; everything else at 30, 45 or 60 degrees is
  // taken as a chamfer, unsurely when it is spaced like a count.
  const chamfer = CHAMFER.exec(rest);
  const written = /^\d+X\s/.test(raw.trim());
  if (chamfer && !written && ["30", "45", "60"].includes(chamfer[2] ?? "")) {
    const limits = readLimits(
      chamfer[1] as string,
      "chamfer",
      options,
      options.unit === "in",
    );
    if (!limits) return null;
    return {
      ...result,
      feature: "chamfer",
      ...pick(limits),
      unit: options.unit ?? "mm",
      confidence: /^\d+x\s/.test(rest) ? 0.6 : 0.9,
    };
  }

  const count =
    /^(\d{1,3})\s*(?:x|off|holes?|places|pl\.?)\s*[-:]?\s*(?=\S)/i.exec(rest);
  const afterCount = count ? rest.slice(count[0].length) : "";
  // "10 x 20" is two sizes; a count is followed by a callout of its own.
  if (
    count &&
    /^(?:[^\d.]|\d.*(?:°|±|[+]|\s-\d|[A-Za-z]\d))/.test(afterCount)
  ) {
    result.quantity = Math.max(1, Number(count[1]));
    rest = afterCount;
  }
  const places =
    /\s*\(?\s*(\d{1,3})\s*(?:x|places|pl\.?|holes|off)\s*\)?$/i.exec(rest);
  if (places && result.quantity === 1 && /\s|\(/.test(places[0])) {
    result.quantity = Math.max(1, Number(places[1]));
    rest = rest.slice(0, places.index).trim();
  }

  const thread = METRIC_THREAD.exec(rest);
  if (thread) {
    return {
      ...result,
      feature: "thread",
      kind: "pass_fail",
      nominal: Number(thread[1]),
      unit: "mm",
      confidence: thread[5] ? 0.8 : 0.95,
    };
  }
  if (
    INCH_THREAD.test(rest) ||
    PIPE_THREAD.test(rest) ||
    TRAPEZOID_THREAD.test(rest)
  ) {
    // "R3" is a radius; a pipe thread R has a fraction or a class.
    if (!/^R\s?\d+(?:\.\d+)?$/i.test(rest)) {
      return { ...result, feature: "thread", kind: "pass_fail" };
    }
  }

  const roughness = ROUGHNESS.exec(rest);
  if (roughness) {
    const value = Number(roughness[3]);
    const least = (roughness[2] ?? roughness[5] ?? "").toLowerCase() === "min";
    return {
      ...result,
      feature: "roughness",
      lower: least ? value : null,
      upper: least ? null : value,
      unit:
        roughness[4]?.toLowerCase().replace("um", "μm") ??
        (options.unit === "in" ? "μin" : "μm"),
      tolerance: "stated",
    };
  }

  const geometric = GEOMETRIC.exec(rest);
  if (geometric) {
    return {
      ...result,
      feature: "geometric",
      upper: Number(geometric[4]),
      lower: 0,
      unit: options.unit ?? "mm",
      tolerance: "stated",
      confidence: geometric[1] ? 0.95 : 0.8,
    };
  }

  if (rest.includes("°")) {
    const angle = readAngle(rest.replace(/^∠\s*/, ""), options);
    if (!angle) return null;
    return {
      ...result,
      feature: "angle",
      ...pick(angle.limits),
      unit: "°",
      confidence: angle.limits.unclear ? 0.5 : 0.95,
    };
  }

  const shortChamfer = SHORT_CHAMFER.exec(rest);
  if (shortChamfer) {
    const limits = readLimits(
      shortChamfer[1] as string,
      "chamfer",
      options,
      options.unit === "in",
    );
    return limits
      ? {
          ...result,
          feature: "chamfer",
          ...pick(limits),
          unit: options.unit ?? "mm",
          confidence: 0.6,
        }
      : null;
  }

  let feature: DrawingFeature = "linear";
  let marked = false;
  const symbol = /^(SØ|Ø|SR|R|□|DIA\.?|⌴|⌵|↧)\s*/i.exec(rest);
  if (symbol) {
    marked = true;
    const mark = (symbol[1] as string).toUpperCase().replace(".", "");
    feature =
      mark === "R" || mark === "SR"
        ? "radius"
        : mark.includes("Ø") || mark === "DIA" || mark === "⌴" || mark === "⌵"
          ? "diameter"
          : "linear";
    rest = rest.slice(symbol[0].length).replace(/^Ø\s*/, "");
  }
  // What follows a hole's size: how deep, or that it goes through.
  const depth =
    /\s*(?:THRU(?:\s+ALL)?|THROUGH|DEEP|DP\.?|↧\s*[\d.]+|TIEF|DURCH|TYP\.?|DIA\.?)$/i.exec(
      rest,
    );
  let trailing = false;
  if (depth) {
    if (/DIA/i.test(depth[0])) feature = "diameter";
    marked = true;
    trailing = !/TYP|DIA/i.test(depth[0]);
    rest = rest.slice(0, depth.index).trim();
  }
  const unit = new RegExp(`\\s*${UNIT}(?=$|\\s*[±+-])`, "i").exec(rest);
  let inches = options.unit === "in";
  if (unit) {
    inches = !/mm/i.test(unit[0]);
    marked = true;
    rest = rest
      .replace(new RegExp(`\\s*${UNIT}(?=$|\\s*[±+-])`, "gi"), " ")
      .trim();
  }
  const fraction = /^(?:(\d+)[\s-])?(\d+)\/(\d+)$/.exec(rest);
  if (fraction && inches && Number(fraction[3]) > 0) {
    rest = String(
      tidy(
        Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3]),
      ),
    );
  }
  const limits = readLimits(rest, feature, options, inches);
  if (!limits) return null;
  const toleranced =
    limits.tolerance === "stated" || limits.tolerance === "fit";
  return {
    ...result,
    feature,
    ...pick(limits),
    unit: inches ? "in" : "mm",
    confidence: limits.unclear
      ? 0.5
      : toleranced
        ? RANGE.test(rest) || ONE_SIDED.test(rest)
          ? marked
            ? 0.85
            : 0.6
          : trailing
            ? 0.85
            : 0.95
        : marked
          ? 0.85
          : // A bare number may be a size, a zone letter's neighbour or a date.
            0.5,
  };
}

const pick = (limits: Limits) => ({
  nominal: limits.nominal,
  lower: limits.lower,
  upper: limits.upper,
  tolerance: limits.tolerance,
});
