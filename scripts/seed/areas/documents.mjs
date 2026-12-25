// Pages, whiteboards, saved views, reports, notes, links and drafts.

import { at, day, workOffset } from "../lib/dates.mjs";
import { withMentions } from "../lib/work.mjs";

export const title = "Pages, boards and views";

const YELLOW = "#fff3bf";
const ORANGE = "#fed7aa";
const PINK = "#fecdd3";
const GREEN = "#d9f99d";
const BLUE = "#bae6fd";
const PURPLE = "#ddd6fe";

export async function run(ctx) {
  await pages(ctx);
  await whiteboards(ctx);
  await views(ctx);
  await desk(ctx);
}

async function pages(ctx) {
  const page = (key, project, who, spec) =>
    ctx.scene(`page.${key}`, async (s) => {
      const { id } = ctx.need(`project.${project}`);
      const made = await s.post(who, `/page/project/${id}`, {
        title: spec.title,
        logoKind: "emoji",
        logoValue: spec.emoji,
        content: withMentions(ctx, spec.text),
        access: spec.access ?? "public",
        parentId: spec.parent ?? null,
      });
      return { id: made.id };
    });

  const plan = await page("plan", "web", "nina", {
    title: "Relaunch plan",
    emoji: "🚀",
    text: `The new website helps customers find the right pump without a phone call. This page says what we do, who does it and what is left.

> [!NOTE]
> The scope is fixed until we go live. New ideas go to the backlog.

## What must be true on the first day

- A visitor finds a fitting pump in under a minute
- Every product has a data sheet
- A request for help reaches the right person

## Check list

- [x] Products imported
- [x] Contact page with our three sites
- [ ] Pump finder tested by five customers
- [ ] 180 old addresses lead to the new pages
- [ ] Keyboard and screen reader check

## Who does what

| Part | Person | State |
| --- | --- | --- |
| Pump finder | Nina Kowalik | Testing |
| Service area | Viktor Nemec | In work |
| Customer stories | Marcus Bellamy | Two of three |
| Technology | Daniel Okoro | On time |

## Open questions

1. Do we show prices for spare parts?
2. Which language comes after German?
`,
  });
  await page("launch-day", "web", "daniel", {
    title: "The day we go live",
    emoji: "📋",
    parent: plan?.id,
    text: `One person leads the day: {nina}. Everybody else is on call.

## Before

- [ ] No changes to texts after 09:00
- [ ] Copy of the old site is saved

## During

1. Switch the address at 10:00
2. Try the finder, the contact form and one download
3. Watch the error list for an hour

## If something is wrong

Switch back. It takes five minutes and nobody is angry about it.
`,
  });
  await page("tone", "web", "nina", {
    title: "How we write",
    emoji: "✍️",
    parent: plan?.id,
    text: `Short sentences. Simple words. Numbers with units.

| Instead of | Write |
| --- | --- |
| Utilise | Use |
| Prior to | Before |
| Up to 640 | 640 l/min |

> A customer in a wet pump room reads this on a phone.
`,
  });
  const spec = await page("spec", "npd", "nina", {
    title: "CP-300: what it must do",
    emoji: "📐",
    text: `| Value | Target | Prototype 2 |
| --- | --- | --- |
| Flow | 300 l/min | 306 l/min |
| Pressure | 12 bar | 12.4 bar |
| Noise | under 72 dB | 70 dB |
| Seal temperature | under 80 °C | 61 °C |

## Why customers want it

New machines need more coolant at a higher pressure. The CP-200 is at its limit.

## Decisions

- Housing in cast aluminium, not steel: 3 kg lighter
- Same motor plate as the CP-200, so old mounts still fit
- Seal kit is the same as for the CP-200
`,
  });
  await page("test-log", "npd", "nina", {
    title: "Bench test log",
    emoji: "🧪",
    parent: spec?.id,
    text: `Every shift writes one line.

| Day | Hours | Seal °C | Note |
| --- | --- | --- | --- |
| 1 | 24 | 58 | Quiet |
| 4 | 96 | 60 | Oil changed |
| 8 | 200 | 61 | No wear |
`,
  });
  await page("salary", "hr", "elena", {
    title: "Pay ranges (only for me)",
    emoji: "🔒",
    access: "private",
    text: "A private page: only its owner can open it.",
  });
  await page("first-day", "fac", "daniel", {
    title: "Your first day",
    emoji: "👋",
    text: `Welcome to Fernhollow!

- [ ] Get your badge at the front desk
- [ ] Safety walk with Maya
- [ ] Clock in on the tablet next to hall 1
- [ ] Lunch is at 12:15 in the canteen
`,
  });

  await ctx.scene("page.extras", async (s) => {
    const tags = {};
    for (const [key, name, color] of [
      ["guide", "Guide", "teal"],
      ["decision", "Decision", "purple"],
      ["test", "Test", "orange"],
    ]) {
      tags[key] = (
        await s.post("daniel", `/page-tag/workspace/${ctx.id}`, { name, color })
      ).id;
    }
    const pageId = (key) => ctx.need(`page.${key}`).id;
    for (const [key, tag] of [
      ["launch-day", "guide"],
      ["tone", "guide"],
      ["first-day", "guide"],
      ["spec", "decision"],
      ["test-log", "test"],
    ]) {
      await s.put("daniel", `/page-tag/page/${pageId(key)}/${tags[tag]}`);
    }
    await s.post("elena", `/page-collection/workspace/${ctx.id}`, {
      name: "Guides for everyone",
      rules: { tagIds: [tags.guide], tagMode: "any" },
    });
    await s.post("daniel", `/page/${pageId("plan")}/comments`, {
      content: "The list of old addresses is ready. I add it here tomorrow.",
    });
    const thread = await s.post("elena", `/page/${pageId("plan")}/threads`, {
      content: "Can we show prices for the seal kits at least?",
      anchor: { kind: "page" },
    });
    await s.post(
      "nina",
      `/page/${pageId("plan")}/threads/${thread.id}/comments`,
      {
        content: "Yes, those are the same for everybody.",
      },
    );
    await s.put("elena", `/page/${pageId("plan")}/subscription`);
    await s.post("daniel", `/page/${pageId("first-day")}/template`, {
      name: "First day check list",
      scope: "workspace",
    });
    await s.post("daniel", `/page/${pageId("launch-day")}/lock`);
    await s.try("a public page", () =>
      s.post("elena", `/page/${pageId("tone")}/publish`),
    );
    await s.post("elena", "/favorite", {
      workspaceId: ctx.id,
      entityType: "page",
      entityId: pageId("plan"),
    });
  });
  await ctx.scene("page.journal", async (s) => {
    const { id } = ctx.need("project.npd");
    for (const [offset, text] of [
      [
        workOffset(-2),
        "- Prototype 2 passed 180 hours\n- Called the foundry about the tool",
      ],
      [workOffset(-1), "- 200 hours, seal at 61 °C\n- Cost table sent to Omar"],
    ]) {
      const note = await s.post("nina", `/page-journal/project/${id}`, {
        date: day(offset),
      });
      await s.put("nina", `/page/${(note.page ?? note).id}/content`, {
        markdown: text,
      });
    }
  });
}

async function whiteboards(ctx) {
  const bind = (elementId, fx, fy) => ({ elementId, focus: [fx, fy], gap: 8 });
  const arrow = (id, from, to, x, y, width, height, extra = {}) => ({
    id,
    type: "arrow",
    x,
    y,
    width: Math.abs(width),
    height: Math.abs(height),
    points: [
      [0, 0],
      [width, height],
    ],
    startBinding: from,
    endBinding: to,
    endHead: "arrow",
    ...extra,
  });
  const note = (id, x, y, text, fillColor) => ({
    id,
    type: "sticky",
    x,
    y,
    width: 170,
    height: 170,
    text,
    fillColor,
  });

  await ctx.scene("board.line", async (s) => {
    const board = await s.post("daniel", "/whiteboard", {
      projectId: ctx.need("project.npd").id,
      title: "Assembly line for the CP-300",
      icon: "🏭",
      elements: [
        {
          id: "l-frame",
          type: "frame",
          x: -40,
          y: -80,
          width: 1240,
          height: 360,
          name: "How the pump is built",
        },
        {
          id: "l-1",
          type: "ellipse",
          x: 0,
          y: 40,
          width: 160,
          height: 90,
          text: "Parts from stock",
          fillColor: GREEN,
          fillStyle: "solid",
        },
        {
          id: "l-2",
          type: "rectangle",
          x: 250,
          y: 40,
          width: 170,
          height: 90,
          text: "Mill the housing",
          cornerRadius: 12,
        },
        {
          id: "l-3",
          type: "rectangle",
          x: 510,
          y: 40,
          width: 170,
          height: 90,
          text: "Fit shaft and seal",
          cornerRadius: 12,
        },
        {
          id: "l-4",
          type: "diamond",
          x: 770,
          y: 15,
          width: 180,
          height: 140,
          text: "Leak test ok?",
          fillColor: YELLOW,
          fillStyle: "solid",
        },
        {
          id: "l-5",
          type: "ellipse",
          x: 1020,
          y: 40,
          width: 150,
          height: 90,
          text: "Pack",
          fillColor: GREEN,
          fillStyle: "solid",
        },
        arrow("l-a", bind("l-1", 1, 0.5), bind("l-2", 0, 0.5), 168, 85, 74, 0),
        arrow("l-b", bind("l-2", 1, 0.5), bind("l-3", 0, 0.5), 428, 85, 74, 0),
        arrow("l-c", bind("l-3", 1, 0.5), bind("l-4", 0, 0.5), 688, 85, 74, 0),
        arrow("l-d", bind("l-4", 1, 0.5), bind("l-5", 0, 0.5), 958, 85, 54, 0, {
          text: "Yes",
        }),
        {
          id: "l-t",
          type: "text",
          x: 0,
          y: 200,
          width: 700,
          height: 30,
          text: "Goal: 12 pumps per shift with three people.",
        },
        note("l-n1", 0, 330, "Where do we store the seal kits?", ORANGE),
        note(
          "l-n2",
          200,
          330,
          "Second leak tester costs 4 weeks of waiting",
          PINK,
        ),
        note("l-n3", 400, 330, "Use the CP-200 crates", GREEN),
      ],
    });
    await s.post("nina", `/whiteboard/${board.id}/threads`, {
      content: "The leak test needs its own table, please.",
      anchor: { kind: "element", elementId: "l-4", x: 860, y: 85 },
    });
    await s.post("daniel", `/whiteboard/${board.id}/versions`, {
      name: "After the first walk",
    });
    return { id: board.id };
  });
  await ctx.scene("board.retro", async (s) => {
    const columns = [
      [
        "Went well",
        0,
        GREEN,
        ["Finder works on the first try", "Customers answered fast"],
      ],
      [
        "Was hard",
        460,
        PINK,
        ["Old address list everywhere", "Photos took too long"],
      ],
      [
        "We try next",
        920,
        BLUE,
        ["One list of mailboxes", "Photo day once a month"],
      ],
    ];
    const board = await s.post("nina", "/whiteboard", {
      projectId: ctx.need("project.web").id,
      title: "Sprint 22 look back",
      icon: "💬",
      elements: columns.flatMap(([name, x, color, notes], c) => [
        {
          id: `r-f${c}`,
          type: "frame",
          x,
          y: 0,
          width: 430,
          height: 300,
          name,
        },
        ...notes.map((text, n) =>
          note(`r-${c}-${n}`, x + 30 + n * 195, 70, text, color),
        ),
      ]),
    });
    return { id: board.id };
  });
  await ctx.scene("board.ideas", async (s) => {
    const card = (key) => ctx.find(`task.web.${key}`)?.id;
    const board = await s.post("nina", "/whiteboard", {
      projectId: ctx.need("project.web").id,
      title: "What comes after the launch",
      icon: "💡",
      elements: [
        note("i-1", 0, 0, "Online shop for seal kits", PURPLE),
        note("i-2", 200, 0, "Finder inside the customer app", BLUE),
        note("i-3", 400, 0, "Film of the line", YELLOW),
        {
          id: "i-card",
          type: "task",
          x: 640,
          y: 20,
          width: 260,
          height: 120,
          taskId: card("shop"),
        },
        {
          id: "i-text",
          type: "text",
          x: 0,
          y: 220,
          width: 500,
          height: 30,
          text: "Vote with a dot until Friday.",
        },
      ],
    });
    return { id: board.id };
  });
}

async function views(ctx) {
  await ctx.scene("views", async (s) => {
    const made = {};
    const web = ctx.need("project.web").id;
    const filter = (...children) => ({
      version: 1,
      root: { op: "and", children },
    });
    for (const [key, who, view] of [
      [
        "mine",
        "elena",
        {
          name: "Urgent everywhere",
          description: "Urgent work of all projects",
          filters: filter({
            key: "priority",
            operator: "in",
            values: ["urgent"],
          }),
          display: { layout: "list", groupBy: "project" },
          access: "workspace",
        },
      ],
      [
        "due",
        "elena",
        {
          name: "Due in two weeks",
          filters: filter({
            key: "dueDate",
            operator: "withinNext",
            amount: 14,
            unit: "days",
          }),
          display: { layout: "list", groupBy: "assignee" },
          access: "workspace",
        },
      ],
      [
        "bugs",
        "daniel",
        {
          projectId: ctx.need("project.app").id,
          name: "Open bugs",
          filters: filter({
            key: "label",
            operator: "in",
            values: [ctx.need("labels").bug],
          }),
          display: { layout: "board", groupBy: "status" },
          access: "workspace",
        },
      ],
      [
        "plan",
        "nina",
        {
          projectId: web,
          name: "Plan until go-live",
          display: { layout: "gantt", groupBy: "module" },
          access: "workspace",
        },
      ],
      [
        "table",
        "nina",
        {
          projectId: web,
          name: "Everything in a table",
          display: { layout: "spreadsheet", groupBy: "status" },
          access: "private",
        },
      ],
    ]) {
      const row = await s.try(`the view ${view.name}`, () =>
        s.post(who, "/view", { workspaceId: ctx.id, ...view }),
      );
      if (row) made[key] = row.id;
    }
    if (made.mine) {
      await s.post("elena", "/favorite", {
        workspaceId: ctx.id,
        entityType: "view",
        entityId: made.mine,
      });
    }
    return made;
  });
  await ctx.scene("reports", async (s) => {
    const ids = [];
    for (const [name, config] of [
      [
        "Finished work per month",
        { xAxis: "completedAt", dateBucket: "month", segment: "project" },
      ],
      ["Open work per person", { xAxis: "assignee", segment: "priority" }],
      ["Where are we busy?", { xAxis: "project", segment: "group" }],
    ]) {
      const report = await s.post("elena", "/analytics-report", {
        workspaceId: ctx.id,
        name,
        visibility: "workspace",
        config,
      });
      ids.push(report.id);
    }
    const { widgets } = await s.get("elena", "/home/preferences", {
      workspaceId: ctx.id,
    });
    await s.put("elena", "/home/preferences", {
      workspaceId: ctx.id,
      widgets: widgets.map((widget) =>
        widget.key === "pinned-reports"
          ? { key: widget.key, enabled: true, reportIds: ids.slice(0, 2) }
          : { key: widget.key, enabled: widget.enabled },
      ),
    });
    return ids;
  });
  await ctx.scene("templates", async (s) => {
    const { id, columns } = ctx.need("project.web");
    await s.post("daniel", "/task-template", {
      projectId: id,
      name: "New product page",
      titlePattern: "Product page: ",
      description:
        "- [ ] Texts\n- [ ] Two photos\n- [ ] Data sheet\n- [ ] Checked by sales",
      columnId: columns["to-do"],
      priority: "medium",
      labelIds: [ctx.need("labels").website],
      subtasks: ["Write the texts", "Take the photos", "Ask sales to check"],
    });
    const news = await s.post("daniel", "/task-template", {
      projectId: id,
      name: "Monthly newsletter",
      titlePattern: "Newsletter",
      description: "One product, one customer, one person of the team.",
      columnId: columns["to-do"],
      priority: "low",
      recurrence: { frequency: "monthly", interval: 1, monthDay: 1 },
    });
    await s.try("a repeating task", async () => {
      const task = await s.post("daniel", `/task-template/${news.id}/apply`, {
        title: "Newsletter: new pump finder",
      });
      const taskId = (task.task ?? task).id;
      await s.put("daniel", `/task/dates/${taskId}`, {
        dueDate: at(workOffset(9), 12),
      });
      await s.put("daniel", `/task-recurrence/${taskId}`, {
        frequency: "monthly",
        interval: 1,
        monthDay: 1,
      });
    });
  });
  await ctx.scene("feeds", async (s) => {
    await s.post("elena", `/calendar-feed/workspace/${ctx.id}`, {
      kind: "my_tasks",
      name: "My phone",
    });
    await s.post(
      "nina",
      `/calendar-feed/project/${ctx.need("project.web").id}`,
      { name: "Team calendar" },
    );
  });
}

async function desk(ctx) {
  await ctx.scene("desk", async (s) => {
    for (const [who, links, notes] of [
      [
        "elena",
        [
          ["https://www.fernhollow.example", "Our website"],
          ["https://design.fernhollow.example", "Drawings and photos"],
          [
            "https://weather.example/fernhollow",
            "Weather for the delivery van",
          ],
        ],
        [
          [
            "**Monday round**\n\n- [x] Cost of the CP-300\n- [ ] Casting tool date\n- [ ] Holiday plan",
            "yellow",
          ],
          ["Call Alder Valley Water about the late pump.", "pink"],
          ["Ideas for the summer party: river, grill, live band.", "teal"],
        ],
      ],
      [
        "maya",
        [["https://www.fernhollow.example/safety", "Safety rules"]],
        [
          ["Second leak tester: ask Ines for a quote.", "orange"],
          ["Shift talk at 06:05, two minutes, standing.", "green"],
        ],
      ],
      [
        "nina",
        [["https://design.fernhollow.example/finder", "Finder designs"]],
        [["Finder: test with a wet finger!", "purple"]],
      ],
    ]) {
      for (const [url, name] of links) {
        await s.post(who, "/quick-link", {
          workspaceId: ctx.id,
          url,
          title: name,
        });
      }
      for (const [content, color] of notes) {
        await s.post(who, "/sticky", { workspaceId: ctx.id, content, color });
      }
    }
    const web = ctx.need("project.web").id;
    for (const [who, draft] of [
      [
        "elena",
        {
          projectId: web,
          title: "Film for the front page?",
          description: "Thirty seconds, no text.",
          priority: "low",
        },
      ],
      [
        "elena",
        {
          title: "Prepare the board meeting",
          priority: "high",
          dueDate: at(workOffset(11), 9),
        },
      ],
      [
        "nina",
        {
          projectId: web,
          title: "Better words for the empty finder",
          priority: "medium",
        },
      ],
    ]) {
      await s.post(who, "/task-draft", { workspaceId: ctx.id, ...draft });
    }
    for (const [type, entityId] of [
      ["project", web],
      ["task", ctx.need("task.web.finder").id],
      ["page", ctx.need("page.plan").id],
      ["task", ctx.need("task.npd.tool").id],
      ["whiteboard", ctx.need("board.line").id],
      ["project", ctx.need("project.npd").id],
    ]) {
      await s.post("elena", "/recent-visit", {
        workspaceId: ctx.id,
        entityType: type,
        entityId,
      });
    }
  });

  // Something in the archives and in the trash of every kind.
  await ctx.scene("archives", async (s) => {
    const web = ctx.need("project.web").id;
    const history = ctx.need("history.web");
    await s.post(
      "daniel",
      `/task/archive/${history["Collect the old page list"]}`,
    );
    await s.post(
      "daniel",
      `/task/archive/${history["Set up the test server"]}`,
    );
    for (const [title, path] of [
      ["Old press texts", "archive"],
      ["First sketch, not used", "trash"],
    ]) {
      const page = await s.post("nina", `/page/project/${web}`, {
        title,
        content: "Kept for later.",
      });
      await s.post("nina", `/page/${page.id}/archive`);
      if (path === "trash") await s.del("nina", `/page/${page.id}`);
      const board = await s.post("nina", "/whiteboard", {
        projectId: web,
        title,
        elements: [],
      });
      await s.post("nina", `/whiteboard/${board.id}/archive`);
      if (path === "trash") await s.del("nina", `/whiteboard/${board.id}`);
    }
    const wrong = await s.post("daniel", `/task/${web}`, {
      title: "Made twice by mistake",
      description: "",
      priority: "low",
      status: "to-do",
    });
    await s.del("daniel", `/task/${wrong.id}`);
  });
}
