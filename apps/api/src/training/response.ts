import {
  TRAINING_COMPLETION_METHODS,
  TRAINING_COURSE_STATUSES,
  TRAINING_QUESTION_KINDS,
  TRAINING_TARGET_KINDS,
} from "../database/schema";
import { responseTimestamp, z } from "../openapi";

// Scores appear only in a person's own results and in rosters, which need
// training:assign.

const day = z.string().nullable().openapi({ format: "date" });
const state = z.enum(["done", "overdue", "due_soon", "to_do"]);
const status = z.enum(TRAINING_COURSE_STATUSES);
const method = z.enum(TRAINING_COMPLETION_METHODS);

export const deletedSchema = z
  .object({ deleted: z.literal(true) })
  .openapi("TrainingDeleted");

export const courseSummarySchema = z
  .object({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    status,
    pages: z.number().int(),
    questions: z.number().int(),
    assignments: z.number().int(),
    passMark: z.number().int(),
    estimatedMinutes: z.number().int().nullable(),
    grantSkillId: z.string().nullable(),
    grantSkillName: z.string().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("TrainingCourseSummary");

export const courseListSchema = z
  .object({ courses: z.array(courseSummarySchema) })
  .openapi("TrainingCourseList");

const questionSchema = z
  .object({
    id: z.string(),
    kind: z.enum(TRAINING_QUESTION_KINDS),
    prompt: z.string(),
    options: z.array(z.object({ id: z.string(), text: z.string() })),
    correct: z.array(z.string()).nullable().openapi({
      description:
        "The right answers; null unless the caller may change the quiz.",
    }),
  })
  .openapi("TrainingQuestion");

export const questionListSchema = z
  .object({ questions: z.array(questionSchema) })
  .openapi("TrainingQuestionList");

const coursePageSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  missing: z.boolean().openapi({
    description:
      "Deleted, made private or in a project the caller can't see; title is null and there is no text.",
  }),
  restricted: z.boolean().openapi({
    description:
      "In a restricted project: only people who can see that project can read the page in the course.",
  }),
  controlled: z
    .object({
      documentId: z.string(),
      number: z.string(),
      revision: z.number().int(),
    })
    .nullable()
    .openapi({
      description:
        "The page is the text of a controlled document: the course shows its approved revision in force, not the live page.",
    }),
});

export const courseDetailSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    status,
    passMark: z.number().int(),
    maxAttempts: z.number().int().nullable(),
    grantSkillId: z.string().nullable(),
    grantSkillName: z.string().nullable(),
    skillValidDays: z.number().int().nullable(),
    skillOwnValidDays: z.number().int().nullable(),
    estimatedMinutes: z.number().int().nullable(),
    retrainOnRevision: z.boolean().openapi({
      description:
        "A new revision of a controlled document the course reads assigns it again to everyone who completed it.",
    }),
    ownerId: z.string().nullable(),
    ownerName: z.string().nullable(),
    assignments: z.number().int(),
    pages: z.array(coursePageSchema),
    questions: z.array(questionSchema),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("TrainingCourse");

export const assignmentSchema = z
  .object({
    id: z.string(),
    courseId: z.string(),
    targetKind: z.enum(TRAINING_TARGET_KINDS),
    targetId: z.string(),
    targetName: z.string().nullable(),
    dueOn: day,
    note: z.string().nullable(),
    people: z.number().int(),
    done: z.number().int(),
    overdue: z.number().int(),
    createdAt: responseTimestamp,
  })
  .openapi("TrainingAssignment");

export const assignmentListSchema = z
  .object({ assignments: z.array(assignmentSchema) })
  .openapi("TrainingAssignmentList");

export const assignmentUpdatedSchema = z
  .object({ id: z.string(), dueOn: day, note: z.string().nullable() })
  .openapi("TrainingAssignmentUpdated");

export const assignResultSchema = z
  .object({
    created: z.number().int(),
    skipped: z.number().int(),
    assignmentIds: z.array(z.string()),
  })
  .openapi("TrainingAssignResult");

export const rosterSchema = z
  .object({
    people: z.array(
      z.object({
        person: z.object({
          id: z.string(),
          name: z.string(),
          image: z.string().nullable(),
        }),
        inTarget: z.boolean(),
        state,
        completionId: z.string().nullable(),
        completedOn: day,
        method: method.nullable(),
        score: z.number().int().nullable(),
        attempts: z.number().int(),
      }),
    ),
  })
  .openapi("TrainingRoster");

export const myTrainingSchema = z
  .object({
    assignments: z.array(
      z.object({
        assignmentId: z.string(),
        courseId: z.string(),
        title: z.string(),
        description: z.string().nullable(),
        status,
        pages: z.number().int(),
        questions: z.number().int(),
        estimatedMinutes: z.number().int().nullable(),
        maxAttempts: z.number().int().nullable(),
        attempts: z.number().int(),
        attemptsLeft: z.number().int().nullable(),
        dueOn: day,
        note: z.string().nullable(),
        state,
        completionId: z.string().nullable(),
        completedOn: day,
        score: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("MyTraining");

export const myCourseSchema = z
  .object({
    assignmentId: z.string(),
    courseId: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    estimatedMinutes: z.number().int().nullable(),
    passMark: z.number().int(),
    maxAttempts: z.number().int().nullable(),
    attempts: z.number().int(),
    attemptsLeft: z.number().int().nullable(),
    dueOn: day,
    note: z.string().nullable(),
    state,
    completedOn: day,
    score: z.number().int().nullable(),
    pages: z.array(
      coursePageSchema.extend({ markdown: z.string().optional() }),
    ),
    questions: z.array(questionSchema),
  })
  .openapi("MyTrainingCourse");

export const attemptResultSchema = z
  .object({
    passed: z.boolean(),
    score: z.number().int(),
    right: z.number().int(),
    total: z.number().int(),
    passMark: z.number().int(),
    attemptsLeft: z.number().int().nullable(),
  })
  .openapi("TrainingAttemptResult");

export const completionCreatedSchema = z
  .object({ id: z.string() })
  .openapi("TrainingCompletionCreated");

export const markReadSchema = z
  .object({ completedOn: z.string().openapi({ format: "date" }) })
  .openapi("TrainingMarkedRead");

export const completionRemovedSchema = z
  .object({ deleted: z.literal(true), skillRemoved: z.boolean() })
  .openapi("TrainingCompletionRemoved");

export const personTrainingSchema = z
  .object({
    completions: z.array(
      z.object({
        id: z.string(),
        courseId: z.string(),
        courseTitle: z.string(),
        completedOn: z.string().openapi({ format: "date" }),
        method,
        score: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("PersonTraining");
