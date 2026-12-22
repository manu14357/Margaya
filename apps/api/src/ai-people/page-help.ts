import { aiCompleteJson, aiStream } from "../ai/gateway";
import { buildSystemPrompt, wrapUntrusted } from "../ai/prompt";
import { docsIntro, searchDocs } from "../ai-ask/docs";
import { baseLanguage, userLocale } from "../ai-translate/locale";
import { z } from "../openapi";
import { docsUrl } from "../utils/docs-url";
import { answerJsonSchema, readAnswer } from "./answer";
import { guideOf } from "./guides";

// "Ask about this page": how a page or a setting works, answered from the
// published guides and nothing else. The question and the page's name go to
// the model, never what the page shows, and the answer changes no setting.

const MAX_SECTIONS = 4;
const SECTION_CHARS = 2_500;

const INSTRUCTIONS = `You answer questions about how to use Margaya for someone who has one of its pages open. The user message holds parts of its guides, numbered [1], [2], ….
- Answer from the guides only, in at most six short sentences or a few numbered steps. Name menus, buttons and settings as the guides write them, in bold.
- Put the number of the guide a statement comes from after it, like [1].
- When the guides do not answer the question, say so in one sentence. Never guess how something works.
- You can't see the page's contents and can't change anything: explain what the person can do, never say that you did or will do it.
- Answer in plain words, in the language of the question.`;

const wordsSchema = z.object({ words: z.array(z.string()) });
const WORDS_JSON = answerJsonSchema(wordsSchema);

/** The guides are in English; a question in another language needs words. */
async function englishWords(
  caller: { workspaceId: string; userId: string },
  question: string,
): Promise<string> {
  const { value } = await aiCompleteJson<unknown>({
    ...caller,
    feature: "page_help",
    tier: "fast",
    dataTier: "private",
    system: buildSystemPrompt({
      instructions:
        "Turn the question in the user message into three to eight English search words for the guides of a project-management and manufacturing app. Answer with the words only; do not answer the question.",
      locale: "en-US",
    }),
    messages: [
      {
        role: "user",
        content: wrapUntrusted({ source: "question", text: question }),
      },
    ],
    jsonSchema: WORDS_JSON,
    maxTokens: 200,
    effort: "low",
  });
  return readAnswer(wordsSchema, value).words.slice(0, 12).join(" ");
}

type Section = NonNullable<ReturnType<typeof docsIntro>>;

/** The page's own guide first, then what the other guides say about it. */
export function findSections(words: string, page: string | undefined) {
  const guide = guideOf(page);
  const own = guide ? searchDocs(words, 2, guide) : [];
  const intro = guide && own.length === 0 ? docsIntro(guide) : null;
  const near = searchDocs(words, MAX_SECTIONS);
  const out: Section[] = [];
  for (const section of [...own, ...(intro ? [intro] : []), ...near]) {
    if (out.length >= MAX_SECTIONS) break;
    if (!out.includes(section)) out.push(section);
  }
  return out;
}

/** The docs site's own heading anchors: lower case, words with dashes. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");

export async function askAboutPage(
  caller: { workspaceId: string; userId: string },
  input: { question: string; page?: string; locale?: string },
) {
  const locale = input.locale ?? (await userLocale(caller.userId));
  const words =
    baseLanguage(locale) === "en" &&
    /^[\p{ASCII}’‘“”–—…]*$/u.test(input.question)
      ? input.question
      : `${input.question} ${await englishWords(caller, input.question)}`;
  const sections = findSections(words, input.page);
  if (sections.length === 0) return null;
  const sources = sections.map((section) => ({
    title: section.heading
      ? `${section.pageTitle}: ${section.heading}`
      : section.pageTitle,
    url: `${docsUrl()}/${section.page}${section.heading ? `#${anchor(section.heading)}` : ""}`,
  }));
  const stream = await aiStream({
    ...caller,
    feature: "page_help",
    tier: "fast",
    dataTier: "private",
    system: buildSystemPrompt({ instructions: INSTRUCTIONS, locale }),
    messages: [
      {
        role: "user",
        content: [
          ...sections.map((section, index) =>
            wrapUntrusted({
              source: `[${index + 1}] ${sources[index]?.title ?? ""}`,
              text: section.text,
              maxChars: SECTION_CHARS,
            }),
          ),
          input.page ? `The person is on the page "${input.page}".` : "",
          `Question: ${input.question}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    maxTokens: 700,
    effort: "low",
  });
  return { stream, sources };
}
