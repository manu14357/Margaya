// "Website relaunch": the everyday project of the office. Cycles with a real
// past, modules, sub-tasks, relations, comments, time and approvals.

import { at, mondayOffset, workOffset } from "../lib/dates.mjs";
import {
  makeComments,
  makeCycle,
  makeHistory,
  makeModule,
  makeProject,
  makeTasks,
} from "../lib/work.mjs";

export const title = "Website project";

// This sprint started last Monday; the two before it are over.
const now = mondayOffset(0) - (mondayOffset(0) === 0 ? 7 : 0);

export async function run(ctx) {
  await makeProject(ctx, "web", {
    name: "Website relaunch",
    slug: "WEB",
    icon: "Globe",
    description:
      "The new website: products customers can compare, a pump finder and a service area.",
    lead: "nina",
    backlog: true,
    features: {
      cyclesEnabled: true,
      modulesEnabled: true,
      viewsEnabled: true,
      pagesEnabled: true,
      whiteboardsEnabled: true,
      intakeEnabled: true,
      estimatesEnabled: true,
      timeTrackingEnabled: true,
      updatesEnabled: true,
      inspectionsEnabled: false,
    },
    estimate: {
      name: "Story points",
      type: "points",
      values: ["1", "2", "3", "5", "8", "13"],
    },
  });

  // Guests see only the projects they are added to.
  await ctx.scene("web.guest", async (s) => {
    const { id } = ctx.need("project.web");
    await s.post("daniel", `/project/${id}/access/members`, {
      userId: ctx.uid("sam"),
    });
  });

  const old = await makeHistory(ctx, "web", [
    [
      "Collect the old page list",
      "nina",
      now - 32,
      now - 28,
      now - 27,
      "Medium",
      "Research",
    ],
    [
      "Interview five customers about the old site",
      "marcus",
      now - 32,
      now - 28,
      now - 25,
      "High",
      "Research,Customer",
    ],
    [
      "Pick the content system",
      "daniel",
      now - 31,
      now - 28,
      now - 24,
      "High",
      "Website",
    ],
    [
      "Write the site map",
      "nina",
      now - 30,
      now - 26,
      now - 23,
      "High",
      "Design",
    ],
    [
      "Colour and type styles",
      "sam",
      now - 30,
      now - 25,
      now - 20,
      "Medium",
      "Design",
    ],
    [
      "Set up the test server",
      "daniel",
      now - 29,
      now - 24,
      now - 21,
      "Medium",
      "Website",
    ],
    [
      "Photo day at the plant",
      "nina",
      now - 28,
      now - 21,
      now - 19,
      "Low",
      "Design",
    ],
    [
      "Header and footer",
      "daniel",
      now - 20,
      now - 14,
      now - 12,
      "High",
      "Website",
    ],
    [
      "Product page layout",
      "nina",
      now - 20,
      now - 14,
      now - 10,
      "High",
      "Design",
    ],
    [
      "Import the product data",
      "daniel",
      now - 19,
      now - 13,
      now - 9,
      "Medium",
      "Website",
    ],
    [
      "Contact page with a map of our sites",
      "sam",
      now - 18,
      now - 12,
      now - 7,
      "Low",
      "Website",
    ],
    [
      "Data sheet downloads",
      "nina",
      now - 17,
      now - 11,
      now - 6,
      "Medium",
      "Documentation",
    ],
    [
      "Fix slow image loading",
      "daniel",
      now - 16,
      now - 10,
      now - 5,
      "High",
      "Bug,Website",
    ],
    [
      "Cookie notice without a banner",
      "omar",
      now - 15,
      now - 9,
      now - 4,
      "Low",
      "Website",
    ],
  ]);

  const t = await makeTasks(ctx, "web", [
    [
      "finder",
      "Pump finder: choose by flow and pressure",
      "in-progress",
      "high",
      ["nina", "daniel"],
      ["website", "customer"],
      now,
      workOffset(3),
      {
        points: "8",
        text: [
          "Visitors type the flow and pressure they need and see the pumps that fit.",
          "",
          "## Done when",
          "",
          "- [x] The product data has flow and pressure for every pump",
          "- [x] The form works with a keyboard",
          "- [ ] No result shows how to reach sales",
          "- [ ] Works on a phone in the plant hall",
        ].join("\n"),
        sub: [
          [
            "finder-data",
            "Check flow and pressure of all 42 pumps",
            "done",
            "medium",
            ["marcus"],
            [],
            now,
            now + 1,
            { points: "2" },
          ],
          [
            "finder-form",
            "Form with sensible limits",
            "in-review",
            "high",
            ["nina"],
            ["design"],
            now + 1,
            workOffset(1),
            { points: "3" },
          ],
          [
            "finder-empty",
            "Empty result with a contact offer",
            "to-do",
            "medium",
            ["nina"],
            ["design"],
            null,
            workOffset(2),
            { points: "1" },
          ],
        ],
      },
    ],
    [
      "compare",
      "Compare up to three products",
      "in-review",
      "medium",
      ["daniel"],
      ["website"],
      now,
      0,
      { points: "5" },
    ],
    [
      "service",
      "Service area: ask for a visit",
      "in-progress",
      "high",
      ["viktor", "nina"],
      ["website", "customer"],
      now + 1,
      workOffset(4),
      { points: "5" },
    ],
    [
      "checkout",
      "Spare parts request goes to the wrong mailbox",
      "in-progress",
      "urgent",
      ["daniel"],
      ["bug"],
      Math.min(now + 2, -3),
      workOffset(-1),
      {
        points: "2",
        text: "Requests from the spare parts page arrive in the old sales mailbox. Two customers waited three days.",
        by: "marcus",
      },
    ],
    [
      "a11y",
      "Keyboard and screen reader check",
      "to-do",
      "high",
      ["nina"],
      ["website", "research"],
      workOffset(1),
      workOffset(5),
      { points: "3" },
    ],
    [
      "redirects",
      "Redirect the 180 old addresses",
      "to-do",
      "medium",
      ["daniel"],
      ["website"],
      workOffset(2),
      workOffset(6),
      { points: "3" },
    ],
    [
      "stories",
      "Three customer stories with photos",
      "in-progress",
      "medium",
      ["marcus", "sam"],
      ["customer", "design"],
      now,
      workOffset(2),
      { points: "5" },
    ],
    [
      "legal",
      "Update terms and privacy pages",
      "done",
      "medium",
      ["omar"],
      ["docs"],
      now,
      now + 2,
      { points: "1" },
    ],
    [
      "hero",
      "New picture for the front page",
      "done",
      "low",
      ["sam"],
      ["design"],
      now,
      now + 1,
      { points: "1" },
    ],
    [
      "search",
      "Search that understands part numbers",
      "to-do",
      "high",
      ["daniel"],
      ["website"],
      workOffset(6),
      workOffset(14),
      { points: "8" },
    ],
    [
      "german",
      "German version of the product pages",
      "to-do",
      "medium",
      ["nina"],
      ["docs"],
      workOffset(8),
      workOffset(20),
      { points: "8" },
    ],
    [
      "stats",
      "Visitor numbers without cookies",
      "to-do",
      "low",
      ["daniel"],
      ["website"],
      workOffset(9),
      workOffset(16),
      { points: "2" },
    ],
    [
      "golive",
      "Go live",
      "to-do",
      "urgent",
      ["nina"],
      [],
      workOffset(21),
      workOffset(21),
      { milestone: true },
    ],
    [
      "video",
      "Short film of the assembly line",
      "backlog",
      "low",
      [],
      ["design"],
      null,
      null,
      { points: "5" },
    ],
    [
      "shop",
      "Online shop for spare parts",
      "backlog",
      "no-priority",
      [],
      ["customer"],
      null,
      null,
      { points: "13" },
    ],
    [
      "careers",
      "Careers page",
      "backlog",
      "low",
      [],
      ["website"],
      null,
      null,
      { points: "2" },
    ],
    [
      "dark",
      "Dark colours for the service area",
      "backlog",
      "no-priority",
      [],
      ["design"],
      null,
      null,
      {},
    ],
  ]);
  const id = (key) => t[key]?.id;
  const oldId = (name) => old?.[name];

  await ctx.scene("web.relations", async (s) => {
    for (const [source, target, relationType] of [
      ["redirects", "golive", "blocks"],
      ["a11y", "golive", "blocks"],
      ["finder", "compare", "related"],
      ["search", "stats", "start_before"],
      ["german", "golive", "finish_after"],
    ]) {
      await s.post("daniel", "/task-relation", {
        sourceTaskId: id(source),
        targetTaskId: id(target),
        relationType,
      });
    }
  });

  await makeCycle(ctx, "web", {
    name: "Sprint 21",
    description: "Know what we have and what customers miss.",
    owner: "nina",
    start: now - 28,
    end: now - 15,
    tasks: [
      "Collect the old page list",
      "Interview five customers about the old site",
      "Pick the content system",
      "Write the site map",
      "Colour and type styles",
      "Set up the test server",
      "Photo day at the plant",
    ].map(oldId),
  });
  await makeCycle(ctx, "web", {
    name: "Sprint 22",
    description: "The first pages people can click.",
    owner: "nina",
    start: now - 14,
    end: now - 1,
    tasks: [
      "Header and footer",
      "Product page layout",
      "Import the product data",
      "Contact page with a map of our sites",
      "Data sheet downloads",
      "Fix slow image loading",
      "Cookie notice without a banner",
    ].map(oldId),
  });
  const current = await makeCycle(ctx, "web", {
    name: "Sprint 23",
    description: "The pump finder and the service area.",
    owner: "nina",
    start: now,
    end: now + 13,
    tasks: [
      "finder",
      "finder-data",
      "finder-form",
      "finder-empty",
      "compare",
      "service",
      "checkout",
      "a11y",
      "redirects",
      "stories",
      "legal",
      "hero",
    ].map(id),
  });
  await makeCycle(ctx, "web", {
    name: "Sprint 24",
    description: "Search, languages and the last checks.",
    owner: "daniel",
    start: now + 14,
    end: now + 27,
    tasks: ["search", "german", "stats"].map(id),
  });

  const module = await makeModule(ctx, "web", {
    name: "Products and finder",
    description: "Everything that helps a visitor find the right pump.",
    status: "in-progress",
    lead: "nina",
    members: ["nina", "daniel", "marcus"],
    start: now - 14,
    target: 12,
    tasks: ["finder", "compare", "search"]
      .map(id)
      .concat(oldId("Product page layout"), oldId("Import the product data")),
    links: [["https://design.fernhollow.example/finder", "Finder designs"]],
  });
  await makeModule(ctx, "web", {
    name: "Service area",
    description: "Customers ask for help and follow their request.",
    status: "in-progress",
    lead: "viktor",
    members: ["viktor", "nina"],
    start: now,
    target: 25,
    tasks: ["service", "checkout"].map(id),
  });
  await makeModule(ctx, "web", {
    name: "Languages",
    description: "German first, then French.",
    status: "planned",
    lead: "nina",
    members: ["nina", "sam"],
    start: 14,
    target: 45,
    tasks: ["german"].map(id),
  });
  await makeModule(ctx, "web", {
    name: "Online shop",
    description: "On hold until the spare parts prices are clean.",
    status: "paused",
    lead: "marcus",
    members: ["marcus", "omar"],
    start: 30,
    target: 120,
    tasks: ["shop"].map(id),
  });

  await makeComments(ctx, "web", [
    [
      id("finder"),
      "marcus",
      "Flow and pressure are checked for all pumps. Two old models had wrong numbers, fixed.",
      { thumbs_up: ["nina", "daniel"] },
    ],
    [
      id("finder"),
      "nina",
      "The form is ready to try on the test server. {daniel} can you look at the limits? 900 l/min seems too high.",
    ],
    [
      id("finder"),
      "daniel",
      "Our largest set does 640 l/min, so I set the limit to 700.",
      { thumbs_up: ["nina"] },
    ],
    [
      id("compare"),
      "daniel",
      "Ready for review, {nina}. Three products side by side, differences marked.",
    ],
    [
      id("checkout"),
      "marcus",
      "One of the two customers is Alder Valley Water. {elena} I called them already.",
      { heart: ["elena"] },
    ],
    [
      id("checkout"),
      "daniel",
      "Found it: the form used the old address list. Fix goes live today.",
    ],
    [
      id("service"),
      "viktor",
      "Please ask for the serial number first. It saves us a call every time.",
      { thumbs_up: ["nina", "maya"] },
    ],
    [
      id("stories"),
      "sam",
      "Two of three photo shoots are done. The dairy asked for next Tuesday.",
    ],
    [
      oldId("Product page layout"),
      "elena",
      "This looks great. Much easier to read than before.",
      { heart: ["nina"], thumbs_up: ["daniel", "sam"] },
    ],
  ]);

  await ctx.scene("web.time", async (s) => {
    for (const [who, key, offset, from, to, description] of [
      ["nina", "finder", now, 9, 12, "Form sketches"],
      ["nina", "finder", now + 1, 13, 17, "Form and limits"],
      ["daniel", "compare", now, 10, 15, "Table layout"],
      ["daniel", "checkout", now + 2, 9, 11, "Search for the wrong address"],
      ["marcus", "finder-data", now, 14, 16, "Checked the data sheets"],
      ["sam", "stories", now + 1, 9, 14, "Photos at the dairy"],
      ["daniel", "compare", now + 1, 9, 12, "Mark the differences"],
    ]) {
      if (new Date(at(offset, to)) > new Date()) continue;
      await s.try("time entry", () =>
        s.post(who, "/time-entry", {
          taskId: id(key),
          startTime: at(offset, from),
          endTime: at(offset, to),
          description,
        }),
      );
    }
  });

  await ctx.scene("web.watch", async (s) => {
    await s.put("elena", `/subscription/task/${id("golive")}`);
    await s.put("nina", `/reaction/task/${id("compare")}/eyes`);
    await s.put("elena", `/reaction/task/${id("finder")}/thumbs_up`);
    await s.post("nina", `/task-link/${id("finder")}`, {
      url: "https://design.fernhollow.example/finder",
      title: "Finder designs",
    });
    for (const [type, entityId] of [
      ["project", ctx.need("project.web").id],
      ["cycle", current?.id],
      ["module", module?.id],
    ]) {
      if (entityId) {
        await s.post("elena", "/favorite", {
          workspaceId: ctx.id,
          entityType: type,
          entityId,
        });
      }
    }
  });
}
