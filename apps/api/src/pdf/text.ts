import azAZ from "../../../../i18n/az-AZ.json";
import deDE from "../../../../i18n/de-DE.json";
import elGR from "../../../../i18n/el-GR.json";
import enUS from "../../../../i18n/en-US.json";
import esES from "../../../../i18n/es-ES.json";
import frFR from "../../../../i18n/fr-FR.json";
import hiIN from "../../../../i18n/hi-IN.json";
import idID from "../../../../i18n/id-ID.json";
import itIT from "../../../../i18n/it-IT.json";
import jaJP from "../../../../i18n/ja-JP.json";
import koKR from "../../../../i18n/ko-KR.json";
import mkMK from "../../../../i18n/mk-MK.json";
import nlNL from "../../../../i18n/nl-NL.json";
import plPL from "../../../../i18n/pl-PL.json";
import ptBR from "../../../../i18n/pt-BR.json";
import ruRU from "../../../../i18n/ru-RU.json";
import trTR from "../../../../i18n/tr-TR.json";
import ukUA from "../../../../i18n/uk-UA.json";
import viVN from "../../../../i18n/vi-VN.json";
import zhCN from "../../../../i18n/zh-CN.json";
import {
  type AppLocale,
  DEFAULT_LOCALE,
  matchLocale,
} from "../project-template/text";

// Printed words come from the same locale files as the web app. A key is
// "namespace:dotted.path" (PDF layouts use the `pdf` namespace; a module may
// print its own namespace's keys). Missing text falls back to en-US, then to
// the key itself, so a missing translation never fails a print.

/** A static i18n key, "namespace:dotted.path". */
export type PdfTextKey = `${string}:${string}`;
export type PdfTextValues = Record<string, string | number>;
export type PdfTranslate = (key: PdfTextKey, values?: PdfTextValues) => string;

type Tree = { [key: string]: string | Tree };

const LOCALE_FILES: Record<AppLocale, unknown> = {
  "en-US": enUS,
  "az-AZ": azAZ,
  "de-DE": deDE,
  "el-GR": elGR,
  "es-ES": esES,
  "fr-FR": frFR,
  "hi-IN": hiIN,
  "id-ID": idID,
  "it-IT": itIT,
  "ja-JP": jaJP,
  "ko-KR": koKR,
  "mk-MK": mkMK,
  "nl-NL": nlNL,
  "pl-PL": plPL,
  "pt-BR": ptBR,
  "ru-RU": ruRU,
  "tr-TR": trTR,
  "uk-UA": ukUA,
  "vi-VN": viVN,
  "zh-CN": zhCN,
};

function lookup(locale: AppLocale, key: string): string | undefined {
  const colon = key.indexOf(":");
  if (colon < 1) return undefined;
  let node: unknown = (LOCALE_FILES[locale] as Tree | undefined)?.[
    key.slice(0, colon)
  ];
  for (const part of key.slice(colon + 1).split(".")) {
    if (!node || typeof node !== "object") return undefined;
    node = (node as Tree)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** `{{name}}` placeholders filled from `values`; unknown ones stay. */
export function interpolate(text: string, values?: PdfTextValues): string {
  if (!values) return text;
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : String(value);
  });
}

/** The locale's text for `key`, with i18next plural suffixes when counted. */
function resolve(
  locale: AppLocale,
  key: string,
  values?: PdfTextValues,
): string | undefined {
  const count = values?.count;
  if (typeof count === "number") {
    const category = new Intl.PluralRules(locale).select(count);
    const plural =
      lookup(locale, `${key}_${category}`) ?? lookup(locale, `${key}_other`);
    if (plural !== undefined) return plural;
  }
  return lookup(locale, key);
}

/** A translator for one locale: the locale's text, else en-US, else the key. */
export function pdfTranslator(locale: string): PdfTranslate {
  const chosen = matchLocale(locale) ?? DEFAULT_LOCALE;
  return (key, values) =>
    interpolate(
      resolve(chosen, key, values) ??
        resolve(DEFAULT_LOCALE, key, values) ??
        key,
      values,
    );
}

/** The supported locale for a tag, else en-US. */
export function pdfLocale(tag: string | null | undefined): AppLocale {
  return matchLocale(tag) ?? DEFAULT_LOCALE;
}
