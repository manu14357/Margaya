import type { ChecklistDraft, DraftedStep } from "@/fetchers/ai/plant";
import {
  addStep,
  deleteStep,
  type InstructionStepInput,
  type VersionRef,
} from "@/fetchers/production/instructions";
import { uploadRecordFile } from "@/fetchers/record-file/record-files";
import type { CaptureImage } from "./capture-media";

// What a person accepted, turned into the ordinary requests of the app: the
// same ones its own forms send, one after the other so that the order stays.

/** A proposed step as the step editor would save it. */
export function draftedStepInput(
  step: DraftedStep,
  fileId?: string,
): InstructionStepInput {
  return {
    title: step.title,
    content: step.content,
    checkKind: step.checkKind,
    checkLabel: step.checkLabel,
    min: step.min,
    max: step.max,
    unit: step.unit,
    options: step.options,
    ...(fileId ? { media: [{ fileId }] } : {}),
  };
}

/**
 * Adds the steps to a draft and answers their ids. A photo is stored with the
 * instruction only when an added step shows it. What was added before a
 * failure stays: `added` tells how much that is.
 */
export async function addDraftedSteps(
  ref: VersionRef,
  existing: readonly string[],
  steps: readonly DraftedStep[],
  images: readonly CaptureImage[],
  added: string[] = [],
): Promise<string[]> {
  const known = new Set(existing);
  const files = new Map<number, string>();
  for (const step of steps) {
    const image = step.photo === null ? undefined : images[step.photo - 1];
    if (image && step.photo !== null && !files.has(step.photo)) {
      const file = await uploadRecordFile(
        {
          workspaceId: ref.workspaceId,
          recordType: "work_instruction",
          recordId: ref.instructionId,
        },
        image.file,
        { name: image.name },
      );
      files.set(step.photo, file.id);
    }
    const saved = await addStep(
      ref,
      draftedStepInput(
        step,
        step.photo === null ? undefined : files.get(step.photo),
      ),
    );
    for (const { id } of saved.steps) {
      if (known.has(id)) continue;
      known.add(id);
      added.push(id);
    }
  }
  return added;
}

export async function removeSteps(ref: VersionRef, stepIds: readonly string[]) {
  for (const id of stepIds) await deleteStep(ref, id);
}

/** The accepted items as a checklist template; empty sections are left out. */
export function checklistInput(
  name: string,
  sections: ChecklistDraft["sections"],
  isKept: (section: number, item: number) => boolean,
) {
  return {
    name: name.trim(),
    sections: sections.flatMap((section, at) => {
      const items = section.items.flatMap((item, index) =>
        isKept(at, index)
          ? [
              {
                label: item.label,
                help: item.help,
                kind: item.kind,
                min: item.min,
                max: item.max,
                unit: item.unit,
                critical: item.critical,
              },
            ]
          : [],
      );
      return items.length > 0 ? [{ title: section.title, items }] : [];
    }),
  };
}
