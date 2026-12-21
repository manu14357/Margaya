import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/people/attendance";

// Training: courses, their quiz and assignments for people with the rights,
// and "My training" for everybody.

const ws = () => client.training[":workspaceId"];
const courses = () => ws().courses;
const course = () => courses()[":courseId"];
const assignment = () => ws().assignments[":assignmentId"];
const mine = () => ws().my[":assignmentId"];

export type CourseList = InferResponseType<
  ReturnType<typeof courses>["$get"],
  200
>;
export type CourseSummary = CourseList["courses"][number];
export type CourseStatus = CourseSummary["status"];
export type CourseQuery = InferRequestType<
  ReturnType<typeof courses>["$get"]
>["query"];
export type CourseInput = InferRequestType<
  ReturnType<typeof courses>["$post"]
>["json"];
export type CourseUpdate = InferRequestType<
  ReturnType<typeof course>["$patch"]
>["json"];
export type CourseDetail = InferResponseType<
  ReturnType<typeof course>["$get"],
  200
>;
export type Question = CourseDetail["questions"][number];
export type QuestionKind = Question["kind"];
export type QuestionsInput = InferRequestType<
  ReturnType<typeof course>["questions"]["$put"]
>["json"];
export type AssignmentList = InferResponseType<
  ReturnType<typeof course>["assignments"]["$get"],
  200
>;
export type Assignment = AssignmentList["assignments"][number];
export type AssignInput = InferRequestType<
  ReturnType<typeof course>["assignments"]["$post"]
>["json"];
export type AssignResult = InferResponseType<
  ReturnType<typeof course>["assignments"]["$post"],
  201
>;
export type AssignmentUpdate = InferRequestType<
  ReturnType<typeof assignment>["$patch"]
>["json"];
export type Roster = InferResponseType<
  ReturnType<typeof assignment>["people"]["$get"],
  200
>;
export type RosterRow = Roster["people"][number];
export type TrainingState = RosterRow["state"];
export type CompletionInput = InferRequestType<
  ReturnType<typeof assignment>["completions"]["$post"]
>["json"];
export type MyTraining = InferResponseType<
  ReturnType<typeof ws>["my"]["$get"],
  200
>;
export type MyAssignment = MyTraining["assignments"][number];
export type MyCourse = InferResponseType<ReturnType<typeof mine>["$get"], 200>;
export type AttemptResult = InferResponseType<
  ReturnType<typeof mine>["attempts"]["$post"],
  200
>;
export type PersonTraining = InferResponseType<
  ReturnType<typeof ws>["people"][":userId"]["completions"]["$get"],
  200
>;

export async function listCourses(workspaceId: string, query: CourseQuery) {
  return json<CourseList>(
    await courses().$get({ param: { workspaceId }, query }),
  );
}

export async function createCourse(workspaceId: string, input: CourseInput) {
  return json<CourseDetail>(
    await courses().$post({ param: { workspaceId }, json: input }),
  );
}

type CourseRef = { workspaceId: string; courseId: string };

export async function getCourse(param: CourseRef) {
  return json<CourseDetail>(await course().$get({ param }));
}

export async function updateCourse(param: CourseRef, input: CourseUpdate) {
  return json<CourseDetail>(await course().$patch({ param, json: input }));
}

export async function setCourseStatus(param: CourseRef, status: CourseStatus) {
  return json<CourseDetail>(
    await course().status.$post({ param, json: { status } }),
  );
}

export async function deleteCourse(param: CourseRef) {
  return json(await course().$delete({ param }));
}

export async function saveQuestions(param: CourseRef, input: QuestionsInput) {
  return json(await course().questions.$put({ param, json: input }));
}

export async function listAssignments(param: CourseRef) {
  return json<AssignmentList>(await course().assignments.$get({ param }));
}

export async function assignCourse(param: CourseRef, input: AssignInput) {
  return json<AssignResult>(
    await course().assignments.$post({ param, json: input }),
  );
}

type AssignmentRef = { workspaceId: string; assignmentId: string };

export async function updateAssignment(
  param: AssignmentRef,
  input: AssignmentUpdate,
) {
  return json(await assignment().$patch({ param, json: input }));
}

export async function deleteAssignment(param: AssignmentRef) {
  return json(await assignment().$delete({ param }));
}

export async function getRoster(param: AssignmentRef) {
  return json<Roster>(await assignment().people.$get({ param }));
}

export async function recordCompletion(
  param: AssignmentRef,
  input: CompletionInput,
) {
  return json(await assignment().completions.$post({ param, json: input }));
}

export async function removeCompletion(param: {
  workspaceId: string;
  completionId: string;
}) {
  return json<{ deleted: true; skillRemoved: boolean }>(
    await ws().completions[":completionId"].$delete({ param }),
  );
}

export async function getPersonTraining(param: {
  workspaceId: string;
  userId: string;
}) {
  return json<PersonTraining>(
    await ws().people[":userId"].completions.$get({ param }),
  );
}

export async function getMyTraining(workspaceId: string) {
  return json<MyTraining>(await ws().my.$get({ param: { workspaceId } }));
}

export async function getMyCourse(param: AssignmentRef) {
  return json<MyCourse>(await mine().$get({ param }));
}

export async function submitAttempt(
  param: AssignmentRef,
  answers: Record<string, string[]>,
) {
  return json<AttemptResult>(
    await mine().attempts.$post({ param, json: { answers } }),
  );
}

export async function markRead(param: AssignmentRef) {
  return json<{ completedOn: string }>(await mine().read.$post({ param }));
}
