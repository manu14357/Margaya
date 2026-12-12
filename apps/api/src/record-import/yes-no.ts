// Yes and no in the importing person's own language. Every import already
// takes the English words (each column's own check reads them); a column
// marked `yesNo` also takes these, which the import turns into "true" and
// "false" before the check. Only whole cells count, and only in yes/no
// columns, so a name like "Oui" in a text column stays as it is.
//
// These are words to read, not text to show, so they live here rather than
// in the locale files. No single letters: they mean different things in
// different languages.

export type YesNoWords = { yes: readonly string[]; no: readonly string[] };
type Words = YesNoWords;

const WORDS: Record<string, Words> = {
  az: { yes: ["bəli", "hə", "doğru"], no: ["xeyr", "yox", "yanlış"] },
  de: { yes: ["ja", "wahr"], no: ["nein", "falsch"] },
  el: {
    yes: ["ναι", "αληθές", "αληθής"],
    no: ["όχι", "οχι", "ψευδές", "ψευδής"],
  },
  es: { yes: ["sí", "si", "verdadero"], no: ["no", "falso"] },
  fr: { yes: ["oui", "vrai"], no: ["non", "faux"] },
  hi: { yes: ["हाँ", "हां", "सही", "सत्य"], no: ["नहीं", "गलत", "ग़लत", "असत्य"] },
  id: { yes: ["ya", "benar"], no: ["tidak", "salah"] },
  it: { yes: ["sì", "si", "vero"], no: ["no", "falso"] },
  ja: { yes: ["はい", "真"], no: ["いいえ", "偽"] },
  ko: { yes: ["예", "네", "참"], no: ["아니요", "아니오", "거짓"] },
  mk: { yes: ["да", "точно", "вистина"], no: ["не", "неточно", "лажно"] },
  nl: { yes: ["ja", "waar"], no: ["nee", "onwaar"] },
  pl: { yes: ["tak", "prawda"], no: ["nie", "fałsz"] },
  pt: { yes: ["sim", "verdadeiro"], no: ["não", "nao", "falso"] },
  ru: { yes: ["да", "истина", "правда"], no: ["нет", "ложь"] },
  tr: { yes: ["evet", "doğru"], no: ["hayır", "yanlış"] },
  uk: { yes: ["так", "істина", "правда"], no: ["ні", "хибність", "неправда"] },
  vi: { yes: ["có", "đúng"], no: ["không", "sai"] },
  zh: { yes: ["是", "真", "对"], no: ["否", "假", "错"] },
};

const word = (raw: string) => raw.trim().normalize("NFC").toLocaleLowerCase();

/** The words of a locale ("de-DE", "pt-BR"); none for English or unknown. */
export function yesNoWordsOf(locale: string | null | undefined): Words | null {
  const language = locale?.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return WORDS[language] ?? null;
}

/** "true" or "false" for one of the language's words, else null. */
export function localYesNo(raw: string, words: Words | null): string | null {
  if (!words || !raw) return null;
  const value = word(raw);
  if (words.yes.includes(value)) return "true";
  if (words.no.includes(value)) return "false";
  return null;
}
