/**
 * Screenshots for the People, Attendance and Weeks, and Scheduling guides,
 * and the Machines part of Maintenance: the directory, a person, skills,
 * absences, the clock, attendance, weeks waiting for approval, the People
 * settings, the plan with its timeline, board, staffing and capacity, the
 * floor's schedule, and machines with their history
 * (apps/docs/core/manufacturing/people.mdx, attendance-and-weeks.mdx,
 * scheduling.mdx and maintenance.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. Every person, skill and machine is fictional.
 * It builds on the work orders of specs/production.mjs, which it seeds first.
 * ensurePeople() looks each thing up before it creates it, so a run that
 * stopped half way can simply be repeated.
 */

import {
  API_URL,
  DEMO_USERS,
  DEMO_WORKSPACE,
  signIn,
} from "../../press/seed-demo.mjs";
// The orders, work centers and floor work the plan needs.
import "./production.mjs";

const demo = await ensurePeople();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 1180 };
const PHONE = { width: 390, height: 844 };

export default [
  {
    name: "people/directory",
    url: (seed) => `${ws(seed)}/people`,
    ready: "Priya Raman",
    viewport: VIEWPORT,
  },
  {
    name: "people/person",
    url: (seed) => `${ws(seed)}/people/person/${demo.theo}`,
    ready: "Coating line operator",
    viewport: VIEWPORT,
  },
  {
    name: "people/skills-matrix",
    url: (seed) => `${ws(seed)}/people?tab=skills&view=matrix`,
    ready: "Forklift",
    viewport: VIEWPORT,
  },
  {
    name: "people/skill-page",
    url: (seed) => `${ws(seed)}/people/skills/${demo.coatingSkill}`,
    ready: "Priya Raman",
    viewport: VIEWPORT,
  },
  {
    name: "people/absences",
    url: (seed) => `${ws(seed)}/people?tab=absences`,
    ready: "Sofia Duarte",
    viewport: VIEWPORT,
  },
  {
    name: "people/clock",
    url: (seed) => `${ws(seed)}/people/clock`,
    ready: "Clock out",
    viewport: PHONE,
  },
  {
    name: "people/attendance-week",
    url: (seed) => `${ws(seed)}/people?tab=attendance&view=week`,
    ready: /^Overtime$/,
    viewport: VIEWPORT,
  },
  {
    name: "people/weeks-approve",
    url: (seed) => `${ws(seed)}/people?tab=weeks&view=waiting`,
    ready: "Priya Raman",
    viewport: VIEWPORT,
  },
  {
    name: "people/settings",
    url: (seed) => `${ws(seed)}/people?tab=settings`,
    ready: "Night",
    prepare: async (page) => {
      await page
        .getByRole("heading", { name: "Shifts", exact: true })
        .first()
        .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
    },
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/timeline",
    url: (seed) => `${ws(seed)}/scheduling`,
    ready: "Coating line 1",
    // The seed's changes make a new plan a moment later: wait for that one.
    prepare: async (page) => {
      await page.waitForTimeout(10_000);
      await page
        .getByText(/^Planned /)
        .first()
        .waitFor({ timeout: 60_000 });
    },
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/why",
    url: (seed) => `${ws(seed)}/scheduling?view=orders`,
    ready: demo.runningNumber,
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /^Coat the roller, / })
        .first()
        .click();
      await page.getByText("Has to finish first").waitFor();
      await page.waitForTimeout(600);
    },
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/board",
    url: (seed) => `${ws(seed)}/scheduling?tab=board`,
    ready: demo.runningNumber,
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/staffing",
    url: (seed) => `${ws(seed)}/scheduling?tab=staffing`,
    ready: "Theo Okafor",
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/capacity",
    url: (seed) => `${ws(seed)}/scheduling?tab=capacity`,
    ready: "Coating line 1",
    // The usual corner lies on the chart, which would show its tooltip.
    pointer: { x: 600, y: 4 },
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/settings",
    url: (seed) => `${ws(seed)}/scheduling?tab=settings`,
    ready: "Plant shutdown",
    viewport: VIEWPORT,
  },
  {
    name: "scheduling/floor",
    url: (seed) => `${ws(seed)}/production/floor?view=schedule`,
    ready: "Coating line 1",
    viewport: TABLET,
  },
  {
    name: "maintenance/machines",
    url: (seed) => `${ws(seed)}/maintenance?tab=machines`,
    ready: "Coating line controller",
    viewport: VIEWPORT,
  },
  {
    name: "maintenance/machine-history",
    url: (seed) => `${ws(seed)}/maintenance/work-centers/${demo.coating}`,
    ready: "Longest fault",
    viewport: VIEWPORT,
  },
];

async function ensurePeople() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of ["maintenance", "production", "people", "scheduling"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const hoursAgo = (hours) =>
    new Date(Date.now() - hours * 3_600_000).toISOString();
  /** Runs it, and once more with the warnings it answers with. */
  const go = async (client, method, path, body = {}) => {
    try {
      return await client.call(method, path, body);
    } catch (error) {
      const codes = [...String(error.message).matchAll(/"code":"([a-z_]+)"/g)]
        .map((match) => match[1])
        .filter((code) => code !== "warnings");
      if (codes.length === 0) throw error;
      return client.call(method, path, {
        ...body,
        acknowledgedWarnings: [...new Set(codes)],
      });
    }
  };
  /** A second run finds it there already: 409 means done. */
  const once = async (promise) => {
    try {
      return await promise;
    } catch (error) {
      if (/-> 409/.test(String(error.message))) return null;
      throw error;
    }
  };

  const root = `/people/${id}`;
  await press.call("PATCH", `${root}/settings`, {
    attendance: true,
    weekSignOff: true,
    weeklyHours: "40",
  });

  // ------------------------------------------------------------- people
  const { people } = await press.get(`${root}/people`, { limit: 100 });
  const person = (user) => {
    const found = people.find((entry) => entry.email === user.email);
    if (!found)
      throw new Error(`${user.name} is not in ${DEMO_WORKSPACE.name}`);
    return found.id;
  };
  const ids = {
    press: person(DEMO_USERS.press),
    priya: person(DEMO_USERS.priya),
    jonas: person(DEMO_USERS.jonas),
    theo: person(DEMO_USERS.theo),
    sofia: person(DEMO_USERS.sofia),
  };

  // ----------------------------------------------- work centers and sites
  const answer = await press.get(`/maintenance/workspace/${id}/work-centers`);
  const workCenters = Object.values(answer).find(Array.isArray) ?? answer;
  const center = (name) => {
    const found = workCenters.find((entry) => entry.name === name);
    if (!found) throw new Error(`Run specs/production.mjs first: ${name}`);
    return found;
  };
  const saw = center("Tube saw");
  const coating = center("Coating line 1");
  const bench = center("Finishing bench");
  const [site] = await press.get(`/workspace/${id}/sites`);

  // --------------------------------------------------- departments, shifts
  const { departments } = await press.get(`${root}/departments`);
  const department = async (name, leadId) =>
    departments.find((entry) => entry.name === name) ??
    (await press.call("POST", `${root}/departments`, { name, leadId }));
  const production = await department("Production", ids.press);
  const coatingDept = await department("Coating", ids.priya);
  if (!coatingDept.parentId) {
    await press.call("PATCH", `${root}/departments/${coatingDept.id}`, {
      parentId: production.id,
    });
  }
  const assembly = await department("Assembly", ids.priya);

  const { shifts } = await press.get(`${root}/shifts`);
  const shift = async (name, startTime, endTime) =>
    shifts.find((entry) => entry.name === name) ??
    (await press.call("POST", `${root}/shifts`, {
      name,
      siteId: site?.id ?? null,
      startTime,
      endTime,
      breakMinutes: 30,
      days: [1, 2, 3, 4, 5],
    }));
  const early = await shift("Early", "06:00", "14:00");
  const late = await shift("Late", "14:00", "22:00");
  await shift("Night", "22:00", "06:00");

  const { fields } = await press.get(`${root}/fields`);
  const locker =
    fields.find((entry) => entry.label === "Locker") ??
    (await press.call("POST", `${root}/fields`, {
      label: "Locker",
      type: "text",
      selfEditable: true,
    }));

  const profiles = [
    [ids.press, { title: "Plant manager", departmentId: production.id }],
    [
      ids.priya,
      {
        title: "Coating supervisor",
        departmentId: coatingDept.id,
        managerId: ids.press,
        shiftId: early.id,
        workCenterId: coating.id,
        employeeNumber: "E-1042",
      },
    ],
    [
      ids.jonas,
      {
        title: "Saw operator",
        departmentId: assembly.id,
        managerId: ids.priya,
        shiftId: early.id,
        workCenterId: saw.id,
        employeeNumber: "E-1077",
      },
    ],
    [
      ids.theo,
      {
        title: "Coating line operator",
        departmentId: coatingDept.id,
        managerId: ids.priya,
        shiftId: early.id,
        workCenterId: coating.id,
        employeeNumber: "E-1103",
        startedOn: day(-640),
        phone: "+44 113 496 0712",
        fields: { [locker.id]: "B-14" },
      },
    ],
    [
      ids.sofia,
      {
        title: "Finishing operator",
        departmentId: assembly.id,
        managerId: ids.priya,
        shiftId: late.id,
        workCenterId: bench.id,
        employeeNumber: "E-1121",
      },
    ],
  ];
  for (const [userId, patch] of profiles) {
    await once(press.call("PATCH", `${root}/people/${userId}`, patch));
  }
  await press.call("PUT", `${root}/work-center-shifts/${coating.id}`, {
    shiftIds: [early.id, late.id],
  });

  // -------------------------------------------------------------- skills
  // The API compares names without looking at case, and another spec may have
  // made the skill since the list was read, so a refused one is looked up.
  const findSkill = async (name) =>
    (await press.get(`${root}/skills`)).skills.find(
      (entry) => entry.name.toLowerCase() === name.toLowerCase(),
    );
  const skill = async (name, validDays) =>
    (await findSkill(name)) ??
    (await once(
      press.call("POST", `${root}/skills`, {
        name,
        validDays,
        description: `Trained and signed off for ${name.toLowerCase()}.`,
      }),
    )) ??
    (await findSkill(name));
  const coatingSkill = await skill("Coating line operation", 365);
  const forklift = await skill("Forklift", 730);
  const saws = await skill("Tube saw setup", null);
  const give = (target, userIds, body) =>
    press.call("POST", `${root}/skills/${target.id}/people`, {
      userIds,
      ...body,
    });
  await give(coatingSkill, [ids.priya], { level: 3, trainedOn: day(-300) });
  await give(coatingSkill, [ids.theo], { level: 2, trainedOn: day(-120) });
  // The press account runs the coating step in the floor pictures.
  await give(coatingSkill, [ids.press], { level: 2, trainedOn: day(-210) });
  await give(coatingSkill, [ids.sofia], { level: 1, trainedOn: day(-20) });
  await give(forklift, [ids.jonas], {
    level: 2,
    trainedOn: day(-718),
    expiresOn: day(12),
  });
  await give(forklift, [ids.theo], {
    level: 2,
    trainedOn: day(-735),
    expiresOn: day(-5),
  });
  await give(saws, [ids.jonas], { level: 3, trainedOn: day(-400) });
  await give(saws, [ids.priya], { level: 2, trainedOn: day(-200) });
  await press.call("PUT", `${root}/skills/${coatingSkill.id}/requirements`, {
    workCenterId: coating.id,
    minLevel: 2,
    policy: "block",
  });
  await press.call("PUT", `${root}/skills/${saws.id}/requirements`, {
    workCenterId: saw.id,
    minLevel: 2,
    policy: "warn",
  });

  // ------------------------------------------------------------ absences
  const absences = await press.get(`${root}/absences`, {
    from: day(-7),
    to: day(30),
  });
  const away = (userId, startsOn) =>
    absences.absences.some(
      (entry) => entry.person.id === userId && entry.startsOn === startsOn,
    );
  for (const [userId, startsOn, endsOn, kind] of [
    [ids.sofia, day(3), day(7), "vacation"],
    [ids.jonas, day(1), day(1), "training"],
  ]) {
    if (!away(userId, startsOn)) {
      await once(
        press.call("POST", `${root}/absences`, {
          userId,
          startsOn,
          endsOn,
          kind,
        }),
      );
    }
  }

  // ---------------------------------------------------------- attendance
  // Days before today, written by their manager; today, the clock itself.
  for (const [userId, back] of [
    [ids.theo, 1],
    [ids.theo, 2],
    [ids.jonas, 1],
    [ids.sofia, 2],
  ]) {
    const start = 24 * back + 4;
    await once(
      priya.call("POST", `${root}/attendance`, {
        userId,
        clockIn: hoursAgo(start),
        clockOut: hoursAgo(start - 8.75 - (userId === ids.theo ? 1 : 0)),
        reason: "Badge reader at gate 2 was out",
      }),
    );
  }
  const theo = await signIn(DEMO_USERS.theo);
  await theo.call("POST", `${root}/clock/in`, {});
  await press.call("POST", `${root}/clock/in`, {});

  // Priya's week, handed in for approval.
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  await once(
    priya.call("POST", `${root}/weeks/submit`, {
      weekStart: monday.toISOString().slice(0, 10),
      note: "Two hours on the coating trial are on Job 4412.",
    }),
  );

  // ---------------------------------------------------------- scheduling
  const plan = `/scheduling/${id}`;
  await once(
    press.call("PUT", `${plan}/holidays/${day(40)}`, {
      name: "Plant shutdown",
    }),
  );
  const board = await press.get(`${plan}/staffing`, {
    from: day(0),
    to: day(6),
  });
  const placed = (userId, on) =>
    (board.assignments ?? []).some(
      (entry) => entry.userId === userId && entry.day === on,
    );
  for (const [userId, workCenterId, offset] of [
    [ids.theo, coating.id, 0],
    [ids.theo, coating.id, 1],
    [ids.priya, coating.id, 0],
    [ids.jonas, saw.id, 0],
    [ids.sofia, bench.id, 1],
    // Away that day: the board warns.
    [ids.sofia, bench.id, 3],
  ]) {
    if (!placed(userId, day(offset))) {
      await once(
        go(press, "POST", `${plan}/staffing`, {
          userId,
          workCenterId,
          day: day(offset),
        }),
      );
    }
  }

  // Work for the days ahead, on lines that stay up: the saw is down below.
  const SHAFT = "Drive shaft, coated";
  const { items: shafts } = await press.get(`/items/workspace/${id}`, {
    q: SHAFT,
    limit: 50,
  });
  let shaft = shafts.find((entry) => entry.name === SHAFT);
  if (!shaft) {
    shaft = await press.call("POST", `/items/workspace/${id}`, {
      name: SHAFT,
      kind: "part",
      supply: "make",
      tracking: "quantity",
    });
    const created = await press.call(
      "POST",
      `/items/item/${shaft.id}/methods`,
      {},
    );
    const method = created.id ?? created.method.id;
    for (const operation of [
      {
        name: "Coat the shaft",
        workCenterId: coating.id,
        setupMinutes: "30",
        runMinutes: "6",
      },
      {
        name: "Fit the bearings",
        type: "assembly",
        workCenterId: bench.id,
        runMinutes: "5",
      },
    ]) {
      await press.call("POST", `/items/method/${method}/operations`, operation);
    }
    await press.call("POST", `/items/method/${method}/activate`, {});
  }
  const work = `/production/${id}/orders`;
  for (const [reference, quantity, due, customerName] of [
    ["Job 4424", "80", 2, "Harrow Valley Foods"],
    ["Job 4427", "110", 5, "Northline Conveyors"],
    ["Job 4428", "60", 6, "Fenwick Tools"],
  ]) {
    const { orders: found } = await press.get(work, { q: reference });
    const order =
      found.find((entry) => entry.reference === reference) ??
      (await press.call("POST", work, {
        itemId: shaft.id,
        siteId: site.id,
        reference,
        quantity,
        dueDate: day(due),
        customerName,
        idempotencyKey: `docs-shots-${reference.replaceAll(" ", "-")}`,
      }));
    const { status } = await press.get(`${work}/${order.id}`);
    if (status === "draft") {
      await go(press, "POST", `${work}/${order.id}/release`);
    }
  }
  await once(press.call("POST", `${plan}/plan/run`, {}));

  const { orders } = await press.get(`/production/${id}/orders`, {
    q: "Job 4412",
  });
  const running = orders.find((entry) => entry.reference === "Job 4412");

  // ------------------------------------------------------------ machines
  const signals = `/machine-signals/${id}`;
  const { items } = await press.get(`${signals}/machines`);
  const machine = async (workCenter, name) => {
    const there = items.find((entry) => entry.workCenter?.id === workCenter.id);
    // A key is shown once, so a later run makes a new one to keep sending.
    if (there) {
      return press.call("POST", `${signals}/sources/${there.id}/key`, {});
    }
    return press.call("POST", `${signals}/sources`, {
      workCenterId: workCenter.id,
      name,
      offlineAfterMinutes: 15,
    });
  };
  const send = async ({ key }, body) => {
    const response = await fetch(`${API_URL}/api/machine-push`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`machine-push -> ${response.status}`);
    }
  };
  // Signals count from when the machine was added, so the history starts now.
  const now = Date.now();
  await send(await machine(coating, "Coating line controller"), {
    id: `coating-${now}`,
    state: "running",
  });
  await send(await machine(saw, "Saw controller"), {
    signals: [
      { id: `saw-${now}-1`, state: "running" },
      { id: `saw-${now}-2`, state: "down", note: "E-217 Coolant low" },
    ],
  });

  return {
    theo: ids.theo,
    coatingSkill: coatingSkill.id,
    coating: coating.id,
    runningNumber: running?.number ?? "Job 4412",
  };
}
