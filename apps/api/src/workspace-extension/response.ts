import { responseTimestamp, z } from "../openapi";
import { EXTENSION_PLACEMENTS } from "./schema";

export const workspaceExtensionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    placement: z.enum(EXTENSION_PLACEMENTS),
    permission: z.string().nullable(),
    enabled: z.boolean(),
    secretLast4: z.string().openapi({
      description: "The signing secret's last four characters.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("WorkspaceExtension");

export const workspaceExtensionListSchema = z
  .object({ extensions: z.array(workspaceExtensionSchema) })
  .openapi("WorkspaceExtensionList");

export const workspaceExtensionWithSecretSchema = z
  .object({
    extension: workspaceExtensionSchema,
    secret: z.string().openapi({
      description:
        "The signing secret, shown only now: the extension checks the context token's HS256 signature with it.",
    }),
  })
  .openapi("WorkspaceExtensionWithSecret");

export const availableExtensionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    placement: z.enum(EXTENSION_PLACEMENTS),
  })
  .openapi("AvailableWorkspaceExtension");

export const availableExtensionListSchema = z
  .object({ extensions: z.array(availableExtensionSchema) })
  .openapi("AvailableWorkspaceExtensionList");

export const extensionLaunchSchema = z
  .object({
    url: z.string(),
    origin: z.string().openapi({
      description: "The frame's origin: the token is posted only to it.",
    }),
    token: z.string().openapi({
      description:
        "A signed context token (HS256 JWT) for the frame: who is looking (sub), which workspace, project and task, which placement; it expires in five minutes and holds no name, email or secret.",
    }),
    expiresAt: responseTimestamp,
  })
  .openapi("WorkspaceExtensionLaunch");

export const deletedWorkspaceExtensionSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedWorkspaceExtension");
