import {
  TRAINING_COURSE_STATUSES,
  TRAINING_QUESTION_KINDS,
  TRAINING_TARGET_KINDS,
} from "../database/schema";
import { z } from "../openapi";
import { isDay } from "../people/fields";
import {
  MAX_DESCRIPTION,
  MAX_NOTE,
  MAX_OPTION_TEXT,
  MAX_OPTIONS,
  MAX_PAGES,
  MAX_PROMPT,
  MAX_QUESTIONS,
  MAX_TARGETS,
  MAX_TITLE,
} from "./types";

const id = z.string().min(1).max(64);
const day = z
  .string()
  .refine(isDay, { message: "Enter a date as YYYY-MM-DD" })
  .openapi({ format: "date" });

export const workspaceParam = z.object({ workspaceId: z.string() });
export const courseParam = workspaceParam.extend({ courseId: id });
export const assignmentParam = workspaceParam.extend({ assignmentId: id });
export const completionParam = workspaceParam.extend({ completionId: id });
export const personParam = workspaceParam.extend({ userId: id });

export const listCoursesQuery = z.object({
  status: z.enum(TRAINING_COURSE_STATUSES).optional(),
  q: z.string().max(200).optional(),
});

const courseFields = {
  description: z.string().max(MAX_DESCRIPTION).nullable().optional(),
  pageIds: z.array(id).max(MAX_PAGES).optional(),
  passMark: z.number().int().min(1).max(100).optional(),
  maxAttempts: z.number().int().min(1).max(100).nullable().optional(),
  grantSkillId: id.nullable().optional(),
  skillValidDays: z.number().int().min(1).max(36500).nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(10000).nullable().optional(),
  retrainOnRevision: z.boolean().optional().openapi({
    description:
      "Assign the course again to people who completed it when a controlled document it reads gets a new revision. Default true.",
  }),
  ownerId: id.nullable().optional(),
};

export const createCourseBody = z
  .object({ title: z.string().trim().min(1).max(MAX_TITLE), ...courseFields })
  .openapi("CreateTrainingCourse");

export const updateCourseBody = z
  .object({
    title: z.string().trim().min(1).max(MAX_TITLE).optional(),
    ...courseFields,
  })
  .openapi("UpdateTrainingCourse");

export const courseStatusBody = z
  .object({ status: z.enum(TRAINING_COURSE_STATUSES) })
  .openapi("TrainingCourseStatusChange");

export const questionsBody = z
  .object({
    questions: z
      .array(
        z.object({
          id: id.optional(),
          kind: z.enum(TRAINING_QUESTION_KINDS),
          prompt: z.string().max(MAX_PROMPT),
          options: z
            .array(
              z.object({
                id: z.string().max(40),
                text: z.string().max(MAX_OPTION_TEXT),
              }),
            )
            .max(MAX_OPTIONS),
          correct: z.array(z.string().max(40)).max(MAX_OPTIONS),
        }),
      )
      .max(MAX_QUESTIONS),
  })
  .openapi("TrainingQuestions");

export const createAssignmentsBody = z
  .object({
    targets: z
      .array(z.object({ kind: z.enum(TRAINING_TARGET_KINDS), id }))
      .min(1)
      .max(MAX_TARGETS),
    dueOn: day.nullable().optional(),
    note: z.string().max(MAX_NOTE).nullable().optional(),
  })
  .openapi("CreateTrainingAssignments");

export const updateAssignmentBody = z
  .object({
    dueOn: day.nullable().optional(),
    note: z.string().max(MAX_NOTE).nullable().optional(),
  })
  .openapi("UpdateTrainingAssignment");

export const recordCompletionBody = z
  .object({
    userId: id,
    completedOn: day.optional(),
    note: z.string().max(MAX_NOTE).nullable().optional(),
  })
  .openapi("RecordTrainingCompletion");

export const attemptBody = z
  .object({
    answers: z
      .record(z.string().max(64), z.array(z.string().max(40)).max(MAX_OPTIONS))
      .refine((value) => Object.keys(value).length <= MAX_QUESTIONS, {
        message: `At most ${MAX_QUESTIONS} answers`,
      }),
  })
  .openapi("TrainingAttempt");
