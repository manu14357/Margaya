import { INSPECTION_ITEM_KINDS } from "../inspection/types";
import { responseTimestamp, z } from "../openapi";
import { ACTION_KINDS, ISSUE_SEVERITIES } from "../quality/types";
import { CASE_REASONS, REPORT_SECTIONS } from "./ncr";
import { CONFIDENCE, FACT_KEYS, FACT_RECORD_TYPES } from "./types";

// Response schemas of the production, quality and maintenance helpers.

const confidence = z.enum(CONFIDENCE).openapi({
  description:
    "How sure the proposal is. low: nothing it was given backs it, or a value was left out. Check it first.",
});
const basis = z.array(z.string()).openapi({
  description:
    "What it rests on, among what was read: operation:2, ncr:NCR-00012, case:NCR-00012, order:MO-00004, drawing:DR-00001 …",
});

export const instructionDraftSchema = z
  .object({
    name: z.string(),
    description: z.string(),
    itemId: z.string().nullable(),
    steps: z.array(
      z.object({
        title: z.string(),
        content: z.string().openapi({ description: "Markdown." }),
        checkKind: z
          .enum(["pass_fail", "number", "text", "photo", "list"])
          .nullable(),
        checkLabel: z.string().nullable(),
        min: z.string().nullable(),
        max: z.string().nullable(),
        unit: z.string().nullable(),
        options: z.array(z.string()),
        source: z.string().nullable().openapi({
          description:
            "Where the step comes from: item:…, operation:2, materials, text or photo:1.",
        }),
        photo: z.number().int().nullable().openapi({
          description: "The photo that shows it, counted from 1.",
        }),
        unknownNumbers: z.array(z.string()).openapi({
          description:
            "Numbers in the step that no text source holds. Check them before you use the step.",
        }),
        confidence,
      }),
    ),
    gaps: z.array(z.string()).openapi({
      description: "What a good instruction needs and the sources don't say.",
    }),
    sources: z.array(z.object({ id: z.string(), label: z.string() })),
  })
  .openapi("AiInstructionDraft");

export const plainStepsSchema = z
  .object({
    steps: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        content: z.string(),
        before: z.object({ title: z.string(), content: z.string() }),
        numbersChanged: z.boolean().openapi({
          description:
            "The rewrite does not hold the same numbers. Compare before you use it.",
        }),
      }),
    ),
    checked: z.number().int().openapi({
      description: "How many steps were read, from the first.",
    }),
    total: z.number().int(),
  })
  .openapi("AiPlainSteps");

export const instructionTranslationSchema = z
  .object({
    status: z.enum(["translated", "same_language"]),
    targetLocale: z.string(),
    sourceLanguage: z.string().nullable(),
    steps: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        content: z.string(),
        checkLabel: z.string().nullable(),
        numbersChanged: z.boolean().openapi({
          description:
            "The translation does not hold the original's numbers. Show the original.",
        }),
      }),
    ),
    cached: z.boolean(),
  })
  .openapi("AiInstructionTranslation");

const point = z.object({
  text: z.string(),
  facts: z.array(z.string()).openapi({
    description: "Ids of the facts it rests on; never empty.",
  }),
  unsure: z.boolean().openapi({
    description: "It holds a number that no fact holds.",
  }),
});

const explanation = z
  .object({
    summary: z.object({ text: z.string(), unsure: z.boolean() }),
    points: z.array(point),
    next: z.array(point),
  })
  .nullable()
  .openapi({
    description: "The wording; null when there is nothing to explain.",
  });

const facts = z.array(
  z
    .object({
      id: z.string(),
      key: z.enum(FACT_KEYS),
      values: z.record(
        z.string(),
        z.union([z.string(), z.number()]).nullable(),
      ),
      record: z
        .object({
          type: z.enum(FACT_RECORD_TYPES),
          id: z.string(),
          label: z.string(),
        })
        .nullable(),
    })
    .openapi("AiPlantFact", {
      description:
        "A figure or record worked out by the server, not by the model.",
    }),
);

export const handoverSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    shift: z.string().nullable(),
    explanation,
    facts,
  })
  .openapi("AiShiftHandover");

export const handoverShiftsSchema = z
  .object({
    shifts: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        start: z.string(),
        end: z.string(),
        site: z.string().nullable(),
      }),
    ),
  })
  .openapi("AiHandoverShifts");

export const spcExplanationSchema = z
  .object({ since: z.string().nullable(), explanation, facts })
  .openapi("AiSpcExplanation");

export const periodExplanationSchema = z
  .object({ from: z.string(), to: z.string(), explanation, facts })
  .openapi("AiPeriodExplanation");

export const similarCasesSchema = z
  .object({
    cases: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        severity: z.enum(ISSUE_SEVERITIES),
        closed: z.boolean(),
        createdAt: responseTimestamp,
        reasons: z.array(z.enum(CASE_REASONS)),
        actions: z.array(
          z.object({
            kind: z.enum(ACTION_KINDS),
            title: z.string(),
            done: z.boolean(),
          }),
        ),
      }),
    ),
  })
  .openapi("AiSimilarCases");

export const investigationSchema = z
  .object({
    questions: z.array(z.object({ text: z.string(), basis })),
    actions: z.array(
      z.object({
        kind: z.enum(ACTION_KINDS),
        title: z.string(),
        why: z.string().nullable(),
        basis,
        confidence,
      }),
    ),
  })
  .openapi("AiNcrInvestigation");

export const reportDraftSchema = z
  .object({
    sections: z.array(
      z.object({
        key: z.enum(REPORT_SECTIONS),
        text: z.string().openapi({
          description: "Markdown; empty when the record says nothing about it.",
        }),
        unknownNumbers: z.array(z.string()),
      }),
    ),
  })
  .openapi("AiReportDraft");

export const fmeaProposalSchema = z
  .object({
    rows: z.array(
      z.object({
        failureMode: z.string(),
        effect: z.string().nullable(),
        cause: z.string().nullable(),
        currentControls: z.string().nullable(),
        recommendedAction: z.string().nullable(),
        basis,
        confidence,
      }),
    ),
  })
  .openapi("AiFmeaProposal");

const limit = z.number().nullable();
const valueLeftOut = z.boolean().openapi({
  description: "A value was given that no source holds, and was left out.",
});

export const characteristicProposalSchema = z
  .object({
    characteristics: z.array(
      z.object({
        name: z.string(),
        kind: z.enum(["number", "pass_fail", "choice"]),
        nominal: limit,
        lowerLimit: limit,
        upperLimit: limit,
        unit: z.string().nullable(),
        choices: z.array(z.string()),
        acceptedChoices: z.array(z.string()),
        method: z.string().nullable(),
        gaugeKind: z.string().nullable(),
        critical: z.boolean(),
        why: z.string().nullable(),
        basis,
        valueLeftOut,
        confidence,
      }),
    ),
  })
  .openapi("AiCharacteristicProposal");

export const causesSchema = z
  .object({
    causes: z.array(
      z.object({
        cause: z.string(),
        check: z.string().nullable(),
        orders: z.array(
          z.object({
            id: z.string(),
            number: z.string(),
            title: z.string(),
            status: z.string(),
            raisedAt: z.string(),
          }),
        ),
        confidence,
      }),
    ),
    failures: z
      .array(z.object({ name: z.string(), count: z.number().int() }))
      .openapi({
        description: "Failures found on the machine before, counted.",
      }),
    checked: z.number().int().openapi({
      description: "How many past orders were read.",
    }),
  })
  .openapi("AiLikelyCauses");

export const checklistDraftSchema = z
  .object({
    name: z.string(),
    sections: z.array(
      z.object({
        title: z.string(),
        items: z.array(
          z.object({
            label: z.string(),
            help: z.string().nullable(),
            kind: z.enum(INSPECTION_ITEM_KINDS),
            min: limit,
            max: limit,
            unit: z.string().nullable(),
            critical: z.boolean(),
            basis,
            valueLeftOut,
            confidence,
          }),
        ),
      }),
    ),
    gaps: z.array(z.string()),
  })
  .openapi("AiChecklistDraft");
