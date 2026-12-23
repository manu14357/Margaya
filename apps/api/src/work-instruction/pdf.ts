import { jsonToPlainText, markdownToJson } from "@margaya/editor-schema";
import { HTTPException } from "hono/http-exception";
import type { RecordViewer } from "../app-record/registry";
import db from "../database";
import { loadRecordImage } from "../pdf/documents/images";
import type { PdfBlock, PdfKeyValue, PdfLabel, PdfSpec } from "../pdf/spec";
import { memberRole } from "../record-file/service";
import {
  listVersions,
  loadInstruction,
  loadSteps,
  stepViews,
} from "./versions";

// A work instruction on paper: every step with its text, pictures and check.
// Videos print as their address and other files by name.

/** A long instruction full of photos must not fill the server's memory. */
const MAX_IMAGES = 60;
const MAX_IMAGE_BYTES = 48 * 1024 * 1024;

const CHECKS: Record<string, PdfLabel> = {
  pass_fail: { t: "production:instructions.checks.pass_fail" },
  number: { t: "production:instructions.checks.number" },
  text: { t: "production:instructions.checks.text" },
  photo: { t: "production:instructions.checks.photo" },
  list: { t: "production:instructions.checks.list" },
};

type Node = {
  type?: string;
  attrs?: Record<string, unknown> | null;
  content?: Node[];
};

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

/** The text with its list marks; other formatting is left out. */
export function printableText(markdown: string): string {
  const lines: string[] = [];
  const walk = (nodes: readonly Node[], indent: string) => {
    for (const node of nodes) {
      if (!node.type || !LISTS.has(node.type)) {
        const text = jsonToPlainText({ type: "doc", content: [node] } as never);
        for (const line of text.split("\n")) {
          if (line.trim()) lines.push(`${indent}${line}`);
        }
        continue;
      }
      const start = Number(node.attrs?.start ?? 1) || 1;
      (node.content ?? []).forEach((item, index) => {
        const mark = node.type === "orderedList" ? `${start + index}.` : "•";
        const at = lines.length;
        walk(item.content ?? [], `${indent}   `);
        const first = lines[at];
        if (first !== undefined) lines[at] = `${indent}${mark} ${first.trim()}`;
      });
    }
  };
  walk((markdownToJson(markdown) as Node).content ?? [], "");
  return lines.join("\n");
}

type StepView = Awaited<ReturnType<typeof stepViews>>[number];

function checkRows(step: StepView): PdfKeyValue[] {
  if (!step.checkKind) return [];
  const unit = step.unit ? ` ${step.unit}` : "";
  const kind = CHECKS[step.checkKind] ?? step.checkKind;
  const rows: PdfKeyValue[] = [
    {
      label: { t: "production:instructions.fields.check" },
      value: step.checkLabel ?? kind,
    },
  ];
  if (step.checkLabel) {
    rows.push({
      label: { t: "production:instructions.fields.answer" },
      value: kind,
    });
  }
  if (step.min !== null) {
    rows.push({
      label: { t: "production:instructions.fields.min" },
      value: `${step.min}${unit}`,
    });
  }
  if (step.max !== null) {
    rows.push({
      label: { t: "production:instructions.fields.max" },
      value: `${step.max}${unit}`,
    });
  }
  if (step.options.length > 0) {
    rows.push({
      label: { t: "production:instructions.fields.options" },
      value: step.options.join(", "),
    });
  }
  return rows;
}

export const buildInstructionPdf =
  (status: "published" | "draft") =>
  async (viewer: RecordViewer, instructionId: string): Promise<PdfSpec> => {
    const instruction = await loadInstruction(
      db,
      viewer.workspaceId,
      instructionId,
    );
    const version = (await listVersions(db, instruction.id)).find(
      (entry) => entry.status === status,
    );
    if (!version) {
      throw new HTTPException(409, {
        message:
          status === "published"
            ? "This work instruction has no published version"
            : "This work instruction has no draft",
      });
    }
    const steps = await stepViews(
      db,
      instruction,
      await loadSteps(db, version.id),
      {
        role: viewer.userId
          ? await memberRole(viewer.userId, viewer.workspaceId)
          : null,
        apiBaseUrl: "",
      },
    );

    const blocks: PdfBlock[] = [];
    if (status === "draft") {
      blocks.push({
        type: "text",
        text: { t: "production:instructions.pdf.draft" },
      });
    }
    if (instruction.description) {
      blocks.push({ type: "text", text: instruction.description });
    }
    let images = 0;
    let bytes = 0;
    for (const step of steps) {
      blocks.push({
        type: "heading",
        text: {
          t: "production:instructions.pdf.step",
          values: { number: step.position + 1, title: step.title },
        },
      });
      const text = printableText(step.content);
      if (text) blocks.push({ type: "text", text });
      for (const { kind, caption, file } of step.media) {
        const image =
          kind === "image" && images < MAX_IMAGES && bytes < MAX_IMAGE_BYTES
            ? await loadRecordImage(viewer.workspaceId, file.id)
            : null;
        if (image) {
          images += 1;
          bytes += image.byteLength;
          blocks.push({ type: "image", data: image, width: 320 });
        }
        const line = image ? caption : caption || file.fileName;
        if (line) blocks.push({ type: "text", text: line, tone: "muted" });
      }
      if (step.videoUrl) {
        blocks.push({ type: "text", text: step.videoUrl, tone: "muted" });
      }
      const rows = checkRows(step);
      if (rows.length > 0) blocks.push({ type: "keyValue", rows });
      if (step.required) {
        blocks.push({
          type: "text",
          text: {
            t: step.checkKind
              ? "production:instructions.steps.required"
              : "production:instructions.steps.readRequired",
          },
          tone: "muted",
        });
      }
      blocks.push({ type: "spacer" });
    }

    return {
      title: { t: "production:instructions.pdf.title" },
      subtitle: `${instruction.number} · ${instruction.name}`,
      meta: [
        {
          label: { t: "production:instructions.fields.version" },
          value: String(version.version),
        },
        ...(version.publishedAt
          ? [
              {
                label: {
                  t: "production:instructions.fields.publishedAt",
                } as const,
                value: { date: version.publishedAt },
              },
            ]
          : []),
      ],
      headerQr: instruction.number,
      blocks,
      fileName: `${instruction.number}-v${version.version}`,
    };
  };
