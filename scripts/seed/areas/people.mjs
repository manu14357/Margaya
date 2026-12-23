// Who works where and when: teams, shifts, absences, the time clock,
// signed-off weeks, skills with dates, contractors, ideas and courses.

import { at, day, mondayOffset, workOffset } from "../lib/dates.mjs";

export const title = "People and training";

const DEPARTMENTS = {
  office: [
    "Office",
    "elena",
    ["elena", "daniel", "omar", "marcus", "ines", "nina"],
  ],
  machining: ["Machining", "maya", ["maya", "tomas", "amara"]],
  quality: ["Quality", "hana", ["hana"]],
  service: ["Service and maintenance", "viktor", ["viktor"]],
  store: ["Warehouse", "grace", ["grace"]],
};

const PROFILES = {
  elena: ["1001", "+44 1632 960101", -3650, "40"],
  daniel: ["1002", "+44 1632 960102", -2100, "40"],
  maya: ["1004", "+44 1632 960104", -2900, "40"],
  tomas: ["1011", "+44 1632 960111", -1400, "40"],
  ines: ["1012", "+44 1632 960112", -900, "32"],
  marcus: ["1015", "+44 1632 960115", -1700, "40"],
  hana: ["1018", "+44 1632 960118", -760, "40"],
  viktor: ["1020", "+44 1632 960120", -2500, "40"],
  amara: ["1031", "+44 1632 960131", -520, "38"],
  grace: ["1025", "+44 1632 960125", -1100, "38"],
  omar: ["1008", "+44 1632 960108", -1300, "36"],
  nina: ["1033", "+44 1632 960133", -300, "30"],
};

const OPERATORS = {
  leo: "Leo Brandt",
  priti: "Priti Menon",
  oskar: "Oskar Lind",
};

export async function run(ctx) {
  const root = `/people/${ctx.id}`;
  const week = mondayOffset(0);

  await ctx.scene("operators", async (s) => {
    const made = {};
    for (const [key, name] of Object.entries(OPERATORS)) {
      const operator = await s.post(
        "elena",
        `/floor-operator/workspace/${ctx.id}`,
        {
          name,
          role: "operator",
          badgeCode: `FH-${name.split(" ")[0].toUpperCase()}`,
        },
      );
      const row = operator.operator ?? operator;
      made[key] = row.userId ?? row.id;
      made[`${key}Pin`] = operator.pin ?? null;
    }
    return made;
  });

  await ctx.scene("people.settings", async (s) => {
    await s.patch("elena", `${root}/settings`, {
      weeklyHours: "40",
      attendance: true,
      forgotClockOutHours: 12,
      weekSignOff: true,
      skillNoticeDays: 45,
    });
  });
  await ctx.scene("departments", async (s) => {
    const made = {};
    for (const [key, [name, lead]] of Object.entries(DEPARTMENTS)) {
      made[key] = (
        await s.post("elena", `${root}/departments`, {
          name,
          leadId: ctx.uid(lead),
        })
      ).id;
    }
    return made;
  });
  await ctx.scene("shifts", async (s) => {
    const siteId = ctx.need("sites").plant;
    const made = {};
    for (const [key, name, startTime, endTime, days] of [
      ["early", "Early shift", "06:00", "14:00", [1, 2, 3, 4, 5]],
      ["late", "Late shift", "14:00", "22:00", [1, 2, 3, 4, 5]],
      ["day", "Office hours", "08:00", "16:30", [1, 2, 3, 4, 5]],
    ]) {
      made[key] = (
        await s.post("elena", `${root}/shifts`, {
          name,
          siteId: key === "day" ? null : siteId,
          startTime,
          endTime,
          breakMinutes: 30,
          days,
        })
      ).id;
    }
    const centers = ctx.need("workcenters");
    for (const center of Object.keys(centers)) {
      await s.put("elena", `${root}/work-center-shifts/${centers[center]}`, {
        shiftIds:
          center === "mill1" || center === "mill2" || center === "line"
            ? [made.early, made.late]
            : [made.early],
      });
    }
    return made;
  });
  await ctx.scene("people.profiles", async (s) => {
    const departments = ctx.need("departments");
    const shifts = ctx.need("shifts");
    const centers = ctx.need("workcenters");
    const sites = ctx.need("sites");
    const departmentOf = Object.fromEntries(
      Object.entries(DEPARTMENTS).flatMap(([key, [, , members]]) =>
        members.map((who) => [who, key]),
      ),
    );
    const size = await s.post("elena", `${root}/fields`, {
      label: "Shoe size",
      type: "number",
      isPrivate: false,
      selfEditable: true,
    });
    await s.post("elena", `${root}/fields`, {
      label: "First aid course",
      type: "date",
      isPrivate: false,
    });
    await s.post("elena", `${root}/fields`, {
      label: "Languages",
      type: "text",
      selfEditable: true,
    });
    for (const [
      who,
      [employeeNumber, phone, since, weeklyHours],
    ] of Object.entries(PROFILES)) {
      const plant = [
        "maya",
        "tomas",
        "hana",
        "viktor",
        "amara",
        "grace",
      ].includes(who);
      await s.patch("elena", `${root}/people/${ctx.uid(who)}`, {
        title: ctx.as(who).person.title,
        phone,
        employeeNumber,
        startedOn: day(since),
        weeklyHours,
        departmentId: departments[departmentOf[who]],
        siteId: plant ? sites.plant : sites.office,
        shiftId: ["amara", "grace"].includes(who) ? shifts.early : shifts.day,
        workCenterId: who === "amara" ? centers.mill1 : null,
        managerId:
          who === "elena"
            ? null
            : ctx.uid(
                ["amara", "tomas", "hana", "viktor", "grace"].includes(who)
                  ? "maya"
                  : "elena",
              ),
        ...(plant ? { fields: { [size.id]: 38 + (employeeNumber % 7) } } : {}),
      });
    }
    const operators = ctx.find("operators") ?? {};
    for (const [key, center, shift] of [
      ["leo", "line", "early"],
      ["priti", "mill2", "late"],
      ["oskar", "line", "late"],
    ]) {
      if (!operators[key]) continue;
      await s.try("an operator's profile", () =>
        s.patch("elena", `${root}/people/${operators[key]}`, {
          title: "Machine operator",
          departmentId: departments.machining,
          siteId: sites.plant,
          shiftId: shifts[shift],
          workCenterId: centers[center],
          managerId: ctx.uid("maya"),
        }),
      );
    }
  });

  await ctx.scene("absences", async (s) => {
    for (const [who, from, to, kind, note] of [
      ["ines", -1, 2, "vacation", "Long weekend"],
      ["viktor", 12, 19, "vacation", null],
      ["hana", 6, 7, "training", "Gauge course"],
      ["amara", -16, -15, "sick", null],
      ["nina", 20, 27, "vacation", null],
      ["grace", 0, 0, "other", "Dentist, back at noon"],
      ["omar", 33, 37, "vacation", null],
    ]) {
      await s.post("elena", `${root}/absences`, {
        userId: ctx.uid(who),
        startsOn: day(from),
        endsOn: day(to),
        kind,
        note,
      });
    }
  });

  // The clock: two weeks of the plant team, then who is here right now.
  await ctx.scene("attendance", async (s) => {
    for (const [index, who] of ["amara", "grace", "viktor", "hana"].entries()) {
      for (let offset = week - 7; offset < 0; offset += 1) {
        const weekday = new Date(at(offset, 12)).getDay();
        if (weekday === 0 || weekday === 6) continue;
        if (who === "grace" && offset === -2) continue;
        await s.post("elena", `${root}/attendance`, {
          userId: ctx.uid(who),
          clockIn: at(offset, 5, 52 + index * 2),
          clockOut: at(offset, 14, 3 + ((offset * -7 + index * 5) % 40)),
          reason: "Taken over from the paper list",
        });
      }
    }
  });
  await ctx.scene("attendance.now", async (s) => {
    for (const who of ["amara", "viktor", "hana", "maya"]) {
      await s.post(who, `${root}/clock/in`, {});
    }
  });
  await ctx.scene("weeks", async (s) => {
    const last = day(week - 7);
    for (const [who, note] of [
      ["amara", null],
      ["viktor", "Two hours longer on Tuesday, pump at the dairy."],
      ["hana", null],
      ["nina", "Worked from home on Friday."],
    ]) {
      await s.try(`the week of ${who}`, () =>
        s.post(who, `${root}/weeks/submit`, { weekStart: last, note }),
      );
    }
    const { people } = await s.get("maya", `${root}/weeks`, {
      weekStart: last,
    });
    const weekOf = (who) =>
      people.find((row) => row.person.id === ctx.uid(who))?.week?.id;
    if (weekOf("amara"))
      await s.post("elena", `${root}/weeks/${weekOf("amara")}/approve`);
    if (weekOf("viktor")) {
      await s.post("elena", `${root}/weeks/${weekOf("viktor")}/return`, {
        reason: "Please add the job number for Tuesday.",
      });
    }
  });

  await ctx.scene("skills", async (s) => {
    const processes = ctx.need("processes");
    const made = {};
    for (const [key, name, description, process, validDays] of [
      [
        "milling",
        "Milling, 5 axis",
        "Sets up and runs both milling centres alone.",
        "milling",
        null,
      ],
      [
        "turning",
        "Turning",
        "Runs the lathe and measures the first piece.",
        "turning",
        null,
      ],
      [
        "coating",
        "Coating",
        "Mixes and sprays, knows the mask and the oven.",
        "coating",
        730,
      ],
      [
        "electric",
        "Electrical work",
        "Wires control boxes up to 400 V.",
        null,
        1095,
      ],
      ["lift", "Fork lift licence", null, null, 1825],
      ["firstaid", "First aid", null, null, 730],
      ["testing", "Leak testing", "Reads the bench and decides.", "test", 365],
    ]) {
      made[key] = (
        await s.post("elena", `${root}/skills`, {
          name,
          description,
          processId: process ? processes[process] : null,
          validDays,
        })
      ).id;
    }
    const operators = ctx.find("operators") ?? {};
    const people = {
      ...Object.fromEntries(
        Object.keys(PROFILES).map((who) => [who, ctx.uid(who)]),
      ),
      ...operators,
    };
    // Some dates are over, some are close: that is what the matrix is for.
    for (const [skill, who, level, trained, expires] of [
      ["milling", "amara", 3, -480, null],
      ["milling", "priti", 2, -90, null],
      ["turning", "amara", 3, -400, null],
      ["turning", "leo", 2, -200, null],
      ["coating", "oskar", 3, -700, 30],
      ["coating", "priti", 1, -40, 690],
      ["electric", "viktor", 3, -1200, -105],
      ["electric", "leo", 2, -300, 795],
      ["lift", "grace", 3, -900, 925],
      ["lift", "leo", 3, -1810, 15],
      ["firstaid", "maya", 2, -720, 10],
      ["firstaid", "hana", 2, -200, 530],
      ["firstaid", "grace", 2, -760, -30],
      ["testing", "hana", 3, -330, 35],
      ["testing", "leo", 2, -60, 305],
    ]) {
      if (!people[who]) continue;
      await s.post("elena", `${root}/skills/${made[skill]}/people`, {
        userIds: [people[who]],
        level,
        trainedOn: day(trained),
        expiresOn: expires === null ? null : day(expires),
      });
    }
    await s.put("elena", `${root}/skills/${made.coating}/requirements`, {
      workCenterId: ctx.need("workcenters").booth,
      minLevel: 1,
      policy: "warn",
    });
    await s.put("elena", `${root}/skills/${made.electric}/requirements`, {
      itemId: ctx.need("item.bs400").id,
      minLevel: 2,
      policy: "warn",
    });
    return made;
  });

  await ctx.scene("contractors", async (s) => {
    const skills = ctx.need("skills");
    const ids = [];
    for (const [name, company, kind, from, until, skill, expires] of [
      [
        "Rosa Delano",
        "Delano Electric",
        "contractor",
        -40,
        60,
        "electric",
        200,
      ],
      [
        "Ben Harrow",
        "Harrow Crane Service",
        "contractor",
        -200,
        -4,
        "lift",
        -4,
      ],
      [
        "Yusuf Karim",
        "Mill Care Partners",
        "partner",
        -300,
        400,
        "milling",
        null,
      ],
    ]) {
      const row = await s.post("elena", `${root}/contractors`, {
        name,
        company,
        kind,
        email: `${name.split(" ")[0].toLowerCase()}@${company.split(" ")[0].toLowerCase()}.example`,
        siteId: ctx.need("sites").plant,
        accessFrom: day(from),
        accessUntil: day(until),
      });
      await s.put("elena", `${root}/contractors/${row.id}/skills`, {
        skillId: skills[skill],
        expiresOn: expires === null ? null : day(expires),
      });
      ids.push(row.id);
    }
    return ids;
  });

  await ctx.scene("suggestions", async (s) => {
    const send = (who, name, body, anonymous = false) =>
      s.post(who, `${root}/suggestions`, { title: name, body, anonymous });
    const mirror = await send(
      "amara",
      "A mirror behind the lathe",
      "Then we see the coolant without walking around.",
    );
    await send(
      "grace",
      "Bigger numbers on the shelves",
      "Hard to read from the fork lift.",
    );
    await send("hana", "Shorter shift talk on Mondays", null, true);
    const coffee = await send(
      "viktor",
      "A second coffee machine",
      "The queue at 09:00 is long.",
    );
    await s.post("elena", `${root}/suggestions/${mirror.id}/answer`, {
      answer: "Good idea. Viktor hangs one up this week.",
      close: false,
    });
    await s.post("elena", `${root}/suggestions/${mirror.id}/task`, {
      projectId: ctx.need("project.mnt").id,
    });
    await s.post("elena", `${root}/suggestions/${coffee.id}/answer`, {
      answer: "It is ordered.",
      close: true,
    });
  });

  await ctx.scene("devices", async (s) => {
    await s.put("elena", `/shared-device/workspace/${ctx.id}/settings`, {
      enabled: true,
      pinRequired: true,
      idleMinutes: 5,
    });
    for (const [name, location] of [
      ["Tablet hall 1", "Next to milling centre 1"],
      ["Tablet assembly", "Assembly line"],
      ["Goods in desk", "Gate 2"],
    ]) {
      await s.post("elena", `/shared-device/workspace/${ctx.id}/devices`, {
        name,
        location,
      });
    }
  });

  await training(ctx);
}

async function training(ctx) {
  const root = `/training/${ctx.id}`;
  await ctx.scene("training", async (s) => {
    const pages = {};
    const plant = ctx.need("project.plant").id;
    for (const [key, name, content] of [
      [
        "safety",
        "Safety in the halls",
        "Wear shoes, glasses and ear protection past the yellow line.\n\n## If something happens\n\n1. Stop the machine with the red button\n2. Call Maya\n3. Stay with the person",
      ],
      [
        "leak",
        "How to test for leaks",
        "Fill, close, 12 bar, five minutes.\n\n- Under 11.8 bar: not good\n- Bubbles at the seal: rework\n- Write the number down before you open the valve",
      ],
      [
        "paint",
        "Coating without surprises",
        "Mix 4 to 1. Use it within 40 minutes. The mask is not optional.",
      ],
    ]) {
      pages[key] = (
        await s.post("elena", `/page/project/${plant}`, {
          title: name,
          logoKind: "emoji",
          logoValue: "🎓",
          content,
        })
      ).id;
    }
    const skills = ctx.need("skills");
    const course = async (body, questions, status = "active") => {
      const row = await s.post("elena", `${root}/courses`, {
        ownerId: ctx.uid("hana"),
        ...body,
      });
      if (questions)
        await s.put("elena", `${root}/courses/${row.id}/questions`, {
          questions,
        });
      if (status !== "draft")
        await s.post("elena", `${root}/courses/${row.id}/status`, { status });
      return row.id;
    };
    const choice = (prompt, options, correct, kind = "single") => ({
      kind,
      prompt,
      options: options.map((text, index) => ({ id: `o${index + 1}`, text })),
      correct: correct.map((index) => `o${index + 1}`),
    });
    const safety = await course(
      {
        title: "Safety in the halls",
        description: "For everybody who walks past the yellow line.",
        pageIds: [pages.safety],
        passMark: 80,
        estimatedMinutes: 15,
      },
      [
        choice(
          "What do you do first when something happens?",
          ["Call Maya", "Stop the machine", "Take a photo"],
          [1],
        ),
        choice(
          "What do you wear past the yellow line?",
          ["Safety shoes", "Glasses", "A tie", "Ear protection"],
          [0, 1, 3],
          "multiple",
        ),
        {
          kind: "true_false",
          prompt: "You may clean a running machine.",
          options: [],
          correct: ["false"],
        },
      ],
    );
    const leak = await course(
      {
        title: "Leak testing",
        description: "Gives the skill for the test bench.",
        pageIds: [pages.leak],
        passMark: 100,
        maxAttempts: 3,
        grantSkillId: skills.testing,
        skillValidDays: 365,
        estimatedMinutes: 25,
      },
      [
        choice(
          "How long do you test?",
          ["One minute", "Five minutes", "An hour"],
          [1],
        ),
        {
          kind: "true_false",
          prompt: "11.6 bar after five minutes is good.",
          options: [],
          correct: ["false"],
        },
      ],
    );
    const paint = await course(
      {
        title: "Coating",
        description: "Mixing, spraying, oven.",
        pageIds: [pages.paint],
        passMark: 80,
        estimatedMinutes: 30,
      },
      [
        choice(
          "How long can you use a mixed pot?",
          ["40 minutes", "A day"],
          [0],
        ),
      ],
    );
    await course(
      {
        title: "Welcome week",
        description: "Still being written.",
        estimatedMinutes: 45,
      },
      null,
      "draft",
    );
    await course(
      {
        title: "Old press line",
        description: "The line is gone.",
        pageIds: [pages.safety],
      },
      null,
      "archived",
    ).catch(() => null);
    const assign = (id, targets, dueOn, note) =>
      s.post("elena", `${root}/courses/${id}/assignments`, {
        targets,
        dueOn: day(dueOn),
        note,
      });
    const departments = ctx.need("departments");
    const first = await assign(
      safety,
      ["machining", "quality", "service", "store"].map((key) => ({
        kind: "department",
        id: departments[key],
      })),
      workOffset(8),
      "Once a year",
    );
    const second = await assign(
      leak,
      [
        { kind: "person", id: ctx.uid("amara") },
        { kind: "person", id: ctx.uid("hana") },
      ],
      workOffset(1),
      null,
    );
    await assign(
      paint,
      [{ kind: "person", id: ctx.uid("nina") }],
      workOffset(20),
      "Before you paint the show pump.",
    );
    return {
      safety,
      leak,
      paint,
      first: first.id ?? null,
      second: second.id ?? null,
    };
  });
  // The owner has courses too: one done, one still to do.
  await ctx.scene("training.owner", async (s) => {
    const courses = ctx.need("training");
    for (const [course, due] of [
      ["safety", 8],
      ["paint", 20],
    ]) {
      await s.post("daniel", `${root}/courses/${courses[course]}/assignments`, {
        targets: [{ kind: "person", id: ctx.uid("elena") }],
        dueOn: day(workOffset(due)),
      });
    }
  });
  await ctx.scene("training.taken", async (s) => {
    const courses = ctx.need("training");
    const answersFor = {
      safety: [["o2"], ["o1", "o2", "o4"], ["false"]],
      leak: [["o2"], ["false"]],
    };
    const take = async (who, course, wrong = false) => {
      const mine = await s.get(who, `${root}/my`);
      const rows = Object.values(mine).find(Array.isArray);
      const row = rows.find(
        (entry) => (entry.course?.id ?? entry.courseId) === courses[course],
      );
      const assignmentId = row.assignmentId ?? row.assignment?.id ?? row.id;
      const detail = await s.get(who, `${root}/my/${assignmentId}`);
      const questions = detail.questions ?? detail.course?.questions;
      const answers = Object.fromEntries(
        questions.map((question, index) => [
          question.id,
          wrong && index === 0 ? ["o1"] : answersFor[course][index],
        ]),
      );
      await s.post(who, `${root}/my/${assignmentId}/attempts`, { answers });
    };
    await take("hana", "safety");
    await take("viktor", "safety");
    await take("grace", "safety", true);
    await take("hana", "leak");
    await take("elena", "safety");
  });
}
