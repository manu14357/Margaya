import { supportedLocales } from "@i18n/resources";
import { describe, expect, it } from "vitest";
import {
  type CaptureRepeat,
  type CaptureResult,
  parseCapture,
} from "./capture-parser";
import { buildCaptureVocabulary } from "./capture-vocabulary";
import { CAPTURE_WORDS } from "./capture-words";

// Wednesday 7 October 2026, mid-afternoon local time.
const NOW = new Date(2026, 9, 7, 15, 30);

const members = [
  { id: "u-ana", name: "Ana Lima" },
  { id: "u-me", name: "Ravi Iyer" },
];

type Expected = {
  title?: string;
  due?: string | null;
  time?: string | null;
  repeat?: CaptureRepeat | null;
  priority?: CaptureResult["priority"];
  assignees?: string[];
};

type Row = [input: string, expected: Expected];

/** The app's own priority names, read from the locale file. */
async function priorityNames(locale: string) {
  const file = (await import(`../../../../../i18n/${locale}.json`)) as {
    default: { tasks: { priority: Record<string, string> } };
  };
  const { urgent, high, medium, low } = file.default.tasks.priority;
  return { urgent, high, medium, low };
}

async function parserFor(locale: string) {
  const vocabulary = buildCaptureVocabulary(
    locale,
    await priorityNames(locale),
  );
  return (input: string) =>
    parseCapture(input, {
      members,
      labels: [],
      allowNewLabels: false,
      today: NOW,
      vocabulary,
      times: true,
      repeats: true,
      me: "u-me",
    });
}

const weekly = (...weekdays: number[]): CaptureRepeat => ({
  frequency: "weekly",
  interval: 1,
  weekdays,
});
const monthlyOn = (monthDay: number): CaptureRepeat => ({
  frequency: "monthly",
  interval: 1,
  monthDay,
});
const nth = (
  monthWeek: CaptureRepeat["monthWeek"],
  monthWeekday: number,
): CaptureRepeat => ({
  frequency: "monthly",
  interval: 1,
  monthWeek,
  monthWeekday,
});
const daily: CaptureRepeat = { frequency: "daily", interval: 1 };
const fortnightly: CaptureRepeat = { frequency: "weekly", interval: 2 };
const NOTHING: Expected = { due: null, time: null, repeat: null };

const TABLES: Record<string, Row[]> = {
  "de-DE": [
    ["Miete zahlen morgen", { title: "Miete zahlen", due: "2026-10-08" }],
    ["Bericht am Freitag", { title: "Bericht", due: "2026-10-09" }],
    ["Bericht nächsten Freitag", { title: "Bericht", due: "2026-10-16" }],
    ["Bericht in 3 Tagen", { title: "Bericht", due: "2026-10-10" }],
    ["Bericht am 12. Oktober", { title: "Bericht", due: "2026-10-12" }],
    ["Bericht 12.10.2026", { title: "Bericht", due: "2026-10-12" }],
    ["Bericht bis 12.10.", { title: "Bericht", due: "2026-10-12" }],
    ["Bericht bis zum 15.", { title: "Bericht", due: "2026-10-15" }],
    ["Treffen um 17 Uhr", { title: "Treffen", time: "17:00" }],
    [
      "Treffen morgen um 9:30",
      { title: "Treffen", due: "2026-10-08", time: "09:30" },
    ],
    [
      "Miete jeden 1. @ich !hoch",
      {
        title: "Miete",
        repeat: monthlyOn(1),
        due: "2026-11-01",
        priority: "high",
        assignees: ["u-me"],
      },
    ],
    ["Müll jeden Montag", { title: "Müll", repeat: weekly(1) }],
    ["Backup alle 2 Wochen", { title: "Backup", repeat: fortnightly }],
    ["Bericht jeden Monat am 15.", { title: "Bericht", repeat: monthlyOn(15) }],
    ["Sport jeden Tag", { title: "Sport", repeat: daily }],
    ["Treffen jeden 2. Dienstag", { title: "Treffen", repeat: nth(2, 2) }],
    ["Bericht jeden letzten Freitag", { title: "Bericht", repeat: nth(-1, 5) }],
    ["Sport !dringend", { title: "Sport", priority: "urgent" }],
    // English still works.
    ["Bericht tomorrow", { title: "Bericht", due: "2026-10-08" }],
    ["Bericht every monday", { title: "Bericht", repeat: weekly(1) }],
    ["Version 2. testen", { title: "Version 2. testen", ...NOTHING }],
    ["So geht das", { title: "So geht das", ...NOTHING }],
  ],
  "fr-FR": [
    ["Payer le loyer demain", { title: "Payer le loyer", due: "2026-10-08" }],
    ["Rapport vendredi prochain", { title: "Rapport", due: "2026-10-16" }],
    ["Rapport dans 3 jours", { title: "Rapport", due: "2026-10-10" }],
    ["Rapport le 12 octobre", { title: "Rapport", due: "2026-10-12" }],
    ["Rapport 12/10/2026", { title: "Rapport", due: "2026-10-12" }],
    ["Réunion à 17h", { title: "Réunion", time: "17:00" }],
    ["Réunion 17h30", { title: "Réunion", time: "17:30" }],
    ["Loyer chaque 1er", { title: "Loyer", repeat: monthlyOn(1) }],
    ["Bilan chaque dernier vendredi", { title: "Bilan", repeat: nth(-1, 5) }],
    ["Sport tous les lundis", { title: "Sport", repeat: weekly(1) }],
    ["Sauvegarde toutes les 2 semaines", { repeat: fortnightly }],
    ["Sport tous les jours", { title: "Sport", repeat: daily }],
    ["Rapport chaque mois le 15", { title: "Rapport", repeat: monthlyOn(15) }],
    ["Rapport !haute @moi", { priority: "high", assignees: ["u-me"] }],
    // "mon" is French for "my", "2h" two hours.
    ["Appeler mon frère", { title: "Appeler mon frère", ...NOTHING }],
    ["Réunion de 2h", { title: "Réunion de 2h", ...NOTHING }],
  ],
  "es-ES": [
    ["Pagar el alquiler mañana", { due: "2026-10-08" }],
    ["Informe el próximo viernes", { title: "Informe", due: "2026-10-16" }],
    ["Informe el viernes que viene", { title: "Informe", due: "2026-10-16" }],
    ["Informe en 3 días", { title: "Informe", due: "2026-10-10" }],
    ["Informe el 12 de octubre", { title: "Informe", due: "2026-10-12" }],
    ["Reunión a las 17:00", { title: "Reunión", time: "17:00" }],
    ["Alquiler cada día 1", { title: "Alquiler", repeat: monthlyOn(1) }],
    ["Gimnasio cada lunes", { title: "Gimnasio", repeat: weekly(1) }],
    ["Gimnasio todos los lunes", { title: "Gimnasio", repeat: weekly(1) }],
    ["Copia cada 2 semanas", { title: "Copia", repeat: fortnightly }],
    ["Informe cada mes el día 15", { title: "Informe", repeat: monthlyOn(15) }],
    ["Gimnasio cada día", { title: "Gimnasio", repeat: daily }],
    ["Informe !alta @yo", { priority: "high", assignees: ["u-me"] }],
    ["Llamar a Mar", { title: "Llamar a Mar", ...NOTHING }],
  ],
  "pt-BR": [
    ["Pagar o aluguel amanhã", { title: "Pagar o aluguel", due: "2026-10-08" }],
    ["Relatório na sexta", { title: "Relatório", due: "2026-10-09" }],
    ["Relatório sexta que vem", { title: "Relatório", due: "2026-10-16" }],
    ["Relatório em 3 dias", { title: "Relatório", due: "2026-10-10" }],
    ["Relatório 12 de outubro", { title: "Relatório", due: "2026-10-12" }],
    ["Reunião às 17h", { title: "Reunião", time: "17:00" }],
    ["Aluguel todo dia 1", { title: "Aluguel", repeat: monthlyOn(1) }],
    ["Academia toda segunda", { title: "Academia", repeat: weekly(1) }],
    ["Backup cada 2 semanas", { title: "Backup", repeat: fortnightly }],
    ["Academia todo dia", { title: "Academia", repeat: daily }],
    ["Relatório !alta @eu", { priority: "high", assignees: ["u-me"] }],
  ],
  "ja-JP": [
    ["家賃を払う 明日", { title: "家賃を払う", due: "2026-10-08" }],
    // A full-width space and full-width sigils.
    ["家賃を払う　明日", { title: "家賃を払う", due: "2026-10-08" }],
    [
      "レポート ＠自分 ！高",
      { title: "レポート", priority: "high", assignees: ["u-me"] },
    ],
    ["レポート 来週金曜日", { title: "レポート", due: "2026-10-16" }],
    ["レポート 金曜日まで", { title: "レポート", due: "2026-10-09" }],
    ["レポート 3日後", { title: "レポート", due: "2026-10-10" }],
    ["レポート 10月12日", { title: "レポート", due: "2026-10-12" }],
    ["レポート 2027年3月4日", { title: "レポート", due: "2027-03-04" }],
    ["レポート 15日までに", { title: "レポート", due: "2026-10-15" }],
    ["会議 明日 午後3時", { title: "会議", due: "2026-10-08", time: "15:00" }],
    ["会議 17時30分", { title: "会議", time: "17:30" }],
    [
      "家賃 毎月1日",
      { title: "家賃", repeat: monthlyOn(1), due: "2026-11-01" },
    ],
    ["ゴミ出し 毎週月曜日", { title: "ゴミ出し", repeat: weekly(1) }],
    ["バックアップ 2週間ごと", { title: "バックアップ", repeat: fortnightly }],
    ["運動 毎日", { title: "運動", repeat: daily }],
    // A date word inside a longer word belongs to the title.
    ["明日の会議資料を作る", { title: "明日の会議資料を作る", ...NOTHING }],
    ["月曜日報を書く", { title: "月曜日報を書く", ...NOTHING }],
  ],
  "zh-CN": [
    ["交房租 明天", { title: "交房租", due: "2026-10-08" }],
    ["报告 周五", { title: "报告", due: "2026-10-09" }],
    ["报告 星期五", { title: "报告", due: "2026-10-09" }],
    ["报告 下周五", { title: "报告", due: "2026-10-16" }],
    ["报告 下周", { title: "报告", due: "2026-10-12" }],
    ["报告 3天后", { title: "报告", due: "2026-10-10" }],
    ["报告 10月12日", { title: "报告", due: "2026-10-12" }],
    ["开会 明天下午3点", { title: "开会", due: "2026-10-08", time: "15:00" }],
    ["房租 每月1号", { title: "房租", repeat: monthlyOn(1) }],
    ["倒垃圾 每周一", { title: "倒垃圾", repeat: weekly(1) }],
    ["备份 每两周", { title: "备份", repeat: fortnightly }],
    ["锻炼 每天", { title: "锻炼", repeat: daily }],
    ["报告 !高 @我", { title: "报告", priority: "high", assignees: ["u-me"] }],
    ["今天的任务", { title: "今天的任务", ...NOTHING }],
  ],
  "hi-IN": [
    ["किराया देना कल", { title: "किराया देना", due: "2026-10-08" }],
    ["रिपोर्ट शुक्रवार को", { title: "रिपोर्ट", due: "2026-10-09" }],
    ["रिपोर्ट अगले शुक्रवार", { title: "रिपोर्ट", due: "2026-10-16" }],
    ["रिपोर्ट 3 दिन बाद", { title: "रिपोर्ट", due: "2026-10-10" }],
    // Devanagari digits.
    ["रिपोर्ट ३ दिन बाद", { title: "रिपोर्ट", due: "2026-10-10" }],
    ["रिपोर्ट 12 अक्टूबर", { title: "रिपोर्ट", due: "2026-10-12" }],
    ["बैठक शाम 5 बजे", { title: "बैठक", time: "17:00" }],
    ["किराया हर महीने 1 तारीख को", { title: "किराया", repeat: monthlyOn(1) }],
    ["कसरत हर सोमवार", { title: "कसरत", repeat: weekly(1) }],
    ["बैकअप हर 2 हफ्ते", { title: "बैकअप", repeat: fortnightly }],
    ["कसरत हर दिन", { title: "कसरत", repeat: daily }],
    ["कसरत रोज़", { title: "कसरत", repeat: daily }],
    ["रिपोर्ट !उच्च @मैं", { priority: "high", assignees: ["u-me"] }],
  ],
  "ru-RU": [
    ["Оплатить аренду завтра", { title: "Оплатить аренду", due: "2026-10-08" }],
    ["Отчёт в пятницу", { title: "Отчёт", due: "2026-10-09" }],
    ["Отчёт в следующую пятницу", { title: "Отчёт", due: "2026-10-16" }],
    ["Отчёт через 3 дня", { title: "Отчёт", due: "2026-10-10" }],
    ["Отчёт 12 октября", { title: "Отчёт", due: "2026-10-12" }],
    ["Отчёт 12.10.2026", { title: "Отчёт", due: "2026-10-12" }],
    ["Встреча в 17:00", { title: "Встреча", time: "17:00" }],
    ["Аренда каждое 1-е", { title: "Аренда", repeat: monthlyOn(1) }],
    ["Спорт каждый понедельник", { title: "Спорт", repeat: weekly(1) }],
    ["Бэкап каждые 2 недели", { title: "Бэкап", repeat: fortnightly }],
    ["Спорт каждый день", { title: "Спорт", repeat: daily }],
    ["Спорт ежедневно", { title: "Спорт", repeat: daily }],
    ["Отчёт каждый месяц 15-го", { title: "Отчёт", repeat: monthlyOn(15) }],
    ["Отчёт !высокий @я", { priority: "high", assignees: ["u-me"] }],
  ],
  "ko-KR": [
    ["월세 내기 내일", { title: "월세 내기", due: "2026-10-08" }],
    ["보고서 금요일까지", { title: "보고서", due: "2026-10-09" }],
    ["보고서 다음 주 금요일", { title: "보고서", due: "2026-10-16" }],
    ["보고서 3일 후", { title: "보고서", due: "2026-10-10" }],
    ["보고서 10월 12일", { title: "보고서", due: "2026-10-12" }],
    ["회의 오후 5시", { title: "회의", time: "17:00" }],
    ["월세 매월 1일", { title: "월세", repeat: monthlyOn(1) }],
    ["분리수거 매주 월요일", { title: "분리수거", repeat: weekly(1) }],
    ["분리수거 월요일마다", { title: "분리수거", repeat: weekly(1) }],
    ["백업 2주마다", { title: "백업", repeat: fortnightly }],
    ["운동 매일", { title: "운동", repeat: daily }],
    ["내일모레 계획", { title: "내일모레 계획", ...NOTHING }],
  ],
  "it-IT": [
    ["Pagare l'affitto domani", { due: "2026-10-08" }],
    ["Report venerdì prossimo", { title: "Report", due: "2026-10-16" }],
    ["Report tra 3 giorni", { title: "Report", due: "2026-10-10" }],
    ["Riunione alle 17:00", { title: "Riunione", time: "17:00" }],
    ["Palestra ogni lunedì", { title: "Palestra", repeat: weekly(1) }],
    ["Affitto ogni mese il 1", { title: "Affitto", repeat: monthlyOn(1) }],
  ],
  "nl-NL": [
    ["Huur betalen morgen", { title: "Huur betalen", due: "2026-10-08" }],
    ["Rapport volgende vrijdag", { title: "Rapport", due: "2026-10-16" }],
    ["Rapport over 3 dagen", { title: "Rapport", due: "2026-10-10" }],
    ["Vergadering om 17:00", { title: "Vergadering", time: "17:00" }],
    ["Sport elke maandag", { title: "Sport", repeat: weekly(1) }],
    ["Huur elke maand op de 1e", { title: "Huur", repeat: monthlyOn(1) }],
  ],
  "pl-PL": [
    ["Zapłacić czynsz jutro", { title: "Zapłacić czynsz", due: "2026-10-08" }],
    ["Raport w przyszły piątek", { title: "Raport", due: "2026-10-16" }],
    ["Raport w środę", { title: "Raport", due: "2026-10-14" }],
    ["Raport za 3 dni", { title: "Raport", due: "2026-10-10" }],
    ["Spotkanie o 17:00", { title: "Spotkanie", time: "17:00" }],
    ["Trening co poniedziałek", { title: "Trening", repeat: weekly(1) }],
    ["Kopia co 2 tygodnie", { title: "Kopia", repeat: fortnightly }],
    ["Trening codziennie", { title: "Trening", repeat: daily }],
  ],
  "tr-TR": [
    ["Kirayı öde yarın", { title: "Kirayı öde", due: "2026-10-08" }],
    ["Rapor gelecek cuma", { title: "Rapor", due: "2026-10-16" }],
    ["Rapor pazar günü", { title: "Rapor", due: "2026-10-11" }],
    ["Rapor 3 gün sonra", { title: "Rapor", due: "2026-10-10" }],
    ["Spor her pazartesi", { title: "Spor", repeat: weekly(1) }],
    ["Yedek 2 haftada bir", { title: "Yedek", repeat: fortnightly }],
    ["Kira her ayın 1'i", { title: "Kira", repeat: monthlyOn(1) }],
    ["SPOR HER GÜN", { title: "SPOR", repeat: daily }],
    // "pazar" alone is also a market.
    ["Pazar araştırması", { title: "Pazar araştırması", ...NOTHING }],
  ],
  "uk-UA": [
    ["Сплатити оренду завтра", { due: "2026-10-08" }],
    ["Звіт у наступну п'ятницю", { title: "Звіт", due: "2026-10-16" }],
    ["Звіт через 3 дні", { title: "Звіт", due: "2026-10-10" }],
    ["Звіт 12 жовтня", { title: "Звіт", due: "2026-10-12" }],
    ["Спорт кожен понеділок", { title: "Спорт", repeat: weekly(1) }],
    ["Спорт щодня", { title: "Спорт", repeat: daily }],
  ],
  "vi-VN": [
    ["Trả tiền nhà ngày mai", { title: "Trả tiền nhà", due: "2026-10-08" }],
    ["Báo cáo thứ sáu tới", { title: "Báo cáo", due: "2026-10-16" }],
    ["Báo cáo thứ 6", { title: "Báo cáo", due: "2026-10-09" }],
    ["Báo cáo 3 ngày nữa", { title: "Báo cáo", due: "2026-10-10" }],
    ["Họp lúc 17:00", { title: "Họp", time: "17:00" }],
    ["Tập thể dục mỗi thứ hai", { title: "Tập thể dục", repeat: weekly(1) }],
    ["Tập thể dục hàng ngày", { title: "Tập thể dục", repeat: daily }],
    // A name, not "ngày mai"; and tones matter.
    ["Gọi Mai", { title: "Gọi Mai", ...NOTHING }],
    ["Thu hai khoản phí", { title: "Thu hai khoản phí", ...NOTHING }],
  ],
  "id-ID": [
    ["Bayar sewa besok", { title: "Bayar sewa", due: "2026-10-08" }],
    ["Laporan Jumat depan", { title: "Laporan", due: "2026-10-16" }],
    ["Laporan minggu depan", { title: "Laporan", due: "2026-10-12" }],
    ["Laporan 3 hari lagi", { title: "Laporan", due: "2026-10-10" }],
    ["Olahraga setiap Senin", { title: "Olahraga", repeat: weekly(1) }],
    ["Cadangan setiap 2 minggu", { title: "Cadangan", repeat: fortnightly }],
    ["Olahraga setiap hari", { title: "Olahraga", repeat: daily }],
  ],
  "el-GR": [
    ["Πληρωμή ενοικίου αύριο", { due: "2026-10-08" }],
    ["Αναφορά την επόμενη Παρασκευή", { title: "Αναφορά", due: "2026-10-16" }],
    ["Αναφορά σε 3 μέρες", { title: "Αναφορά", due: "2026-10-10" }],
    ["Αναφορά 12 Οκτωβρίου", { title: "Αναφορά", due: "2026-10-12" }],
    ["ΓΥΜΝΑΣΤΙΚΗ ΚΑΘΕ ΔΕΥΤΕΡΑ", { title: "ΓΥΜΝΑΣΤΙΚΗ", repeat: weekly(1) }],
  ],
  "mk-MK": [
    ["Плати кирија утре", { title: "Плати кирија", due: "2026-10-08" }],
    ["Извештај следниот петок", { title: "Извештај", due: "2026-10-16" }],
    ["Извештај за 3 дена", { title: "Извештај", due: "2026-10-10" }],
    ["Вежбање секој понеделник", { title: "Вежбање", repeat: weekly(1) }],
    ["Вежбање секој ден", { title: "Вежбање", repeat: daily }],
  ],
  "az-AZ": [
    ["Kirayəni ödə sabah", { title: "Kirayəni ödə", due: "2026-10-08" }],
    ["Hesabat gələn cümə", { title: "Hesabat", due: "2026-10-16" }],
    ["Hesabat 3 gün sonra", { title: "Hesabat", due: "2026-10-10" }],
    ["İdman hər bazar ertəsi", { title: "İdman", repeat: weekly(1) }],
    ["İdman hər gün", { title: "İdman", repeat: daily }],
    ["Bazar araşdırması", { title: "Bazar araşdırması", ...NOTHING }],
  ],
};

describe("quick add words", () => {
  it("has a table for every shipped language but English", () => {
    const expected = supportedLocales.filter((locale) => locale !== "en-US");
    expect(Object.keys(CAPTURE_WORDS).sort()).toEqual([...expected].sort());
    expect(Object.keys(TABLES).sort()).toEqual([...expected].sort());
    expect(buildCaptureVocabulary("en-US")).toBeUndefined();
    expect(buildCaptureVocabulary("xx-XX")).toBeUndefined();
  });

  it.each(supportedLocales.filter((locale) => locale !== "en-US"))(
    "%s has seven weekdays and twelve months",
    (locale) => {
      const vocabulary = buildCaptureVocabulary(locale);
      expect(vocabulary?.weekdays).toHaveLength(7);
      expect(vocabulary?.months).toHaveLength(12);
      for (const names of [
        ...(vocabulary?.weekdays ?? []),
        ...(vocabulary?.months ?? []),
      ]) {
        expect(names.length).toBeGreaterThan(0);
      }
    },
  );

  it("reads the order of an all-number date from the language", () => {
    expect(buildCaptureVocabulary("de-DE")?.dateOrder).toBe("dmy");
    expect(buildCaptureVocabulary("ja-JP")?.dateOrder).toBe("ymd");
  });

  for (const [locale, rows] of Object.entries(TABLES)) {
    describe(locale, () => {
      it.each(rows)("%s", async (input, expected) => {
        const parse = await parserFor(locale);
        const result = parse(input);
        if (expected.title !== undefined) {
          expect(result.title).toBe(expected.title);
        }
        if (expected.due !== undefined) {
          expect(result.dueDate).toBe(expected.due);
        }
        if (expected.time !== undefined) {
          expect(result.dueTime).toBe(expected.time);
        }
        if (expected.repeat !== undefined) {
          expect(result.repeat).toEqual(expected.repeat);
        }
        if (expected.priority !== undefined) {
          expect(result.priority).toBe(expected.priority);
        }
        if (expected.assignees !== undefined) {
          expect(result.assigneeIds).toEqual(expected.assignees);
        }
      });
    });
  }

  it("keeps English working in every language", async () => {
    for (const locale of Object.keys(TABLES)) {
      const parse = await parserFor(locale);
      const result = parse("Pay rent every monday at 5pm @me !high");
      expect(result.title).toBe("Pay rent");
      expect(result.repeat).toEqual(weekly(1));
      expect(result.dueTime).toBe("17:00");
      expect(result.priority).toBe("high");
      expect(result.assigneeIds).toEqual(["u-me"]);
    }
  });

  it("parses a long line within a frame", async () => {
    const parse = await parserFor("ja-JP");
    const line = `${"とても長いタスクのタイトル ".repeat(30)}明日 午後3時 毎週月曜日`;
    parse(line);
    const started = performance.now();
    for (let run = 0; run < 50; run += 1) parse(line);
    expect((performance.now() - started) / 50).toBeLessThan(16);
  });
});
