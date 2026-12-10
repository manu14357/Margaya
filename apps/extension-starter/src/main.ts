import { createClient } from "./client.ts";
import { readConfig } from "./config.ts";
import { loadOperations } from "./openapi.ts";

// The starter's walk-through: who the key belongs to, their workspaces and
// projects, and (with MARGAYA_PROJECT_ID) one new task.

type Session = { user?: { name?: string; email?: string } } | null;
type Workspace = { id: string; name: string };
type Project = { id: string; name: string; slug?: string };
type Task = { id: string; number?: number | null; title: string };

const config = readConfig();
const margaya = createClient({
  baseUrl: config.baseUrl,
  apiKey: config.apiKey,
  operations: await loadOperations(config.openapi),
});

const session = await margaya.call<Session>("getSession");
console.log(`Signed in as ${session?.user?.name ?? "the key's owner"}`);

const workspaces = await margaya.call<Workspace[]>("listOrganization");
if (workspaces.length === 0) {
  console.log("This key's owner is in no workspace yet.");
  process.exit(0);
}
for (const workspace of workspaces) {
  console.log(`Workspace ${workspace.name} (${workspace.id})`);
}

// MARGAYA_WORKSPACE_ID picks one; it must be a workspace the key can see.
const chosenId = process.env.MARGAYA_WORKSPACE_ID?.trim();
const workspace = chosenId
  ? workspaces.find((candidate) => candidate.id === chosenId)
  : workspaces[0];
if (!workspace) {
  throw new Error(
    `MARGAYA_WORKSPACE_ID ${chosenId} is not one of this key's workspaces.`,
  );
}

const projects = await margaya.call<Project[]>("listProjects", {
  query: { workspaceId: workspace.id },
});
for (const project of projects) {
  console.log(`  Project ${project.name} (${project.id})`);
}

const projectId = process.env.MARGAYA_PROJECT_ID?.trim();
if (projectId) {
  if (!projects.some((project) => project.id === projectId)) {
    throw new Error(
      `MARGAYA_PROJECT_ID ${projectId} is not in ${workspace.name}.`,
    );
  }
  const task = await margaya.call<Task>("createTask", {
    path: { projectId },
    body: { title: "Hello from the extension starter", priority: "low" },
  });
  console.log(`Created task ${task.number ?? ""} ${task.title} (${task.id})`);
} else {
  console.log("Set MARGAYA_PROJECT_ID to create a task.");
}
