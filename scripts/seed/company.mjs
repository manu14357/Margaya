// The fictional company of the demo. Nobody and nothing here is real; the
// addresses end in .example, which never reaches anyone.

export const PASSWORD = "Fernhollow-Demo-2026!";
export const DOMAIN = "fernhollow.example";

export const WORKSPACE = {
  name: "Fernhollow Pumps",
  slug: "fernhollow-pumps",
};

/**
 * Who works there. `role` is a built-in role or the name of a role template
 * (packages/permissions), which becomes a custom role of the workspace.
 */
export const PEOPLE = {
  elena: { name: "Elena Marsh", role: "owner", title: "Managing director" },
  daniel: { name: "Daniel Okoro", role: "admin", title: "IT and operations" },
  maya: {
    name: "Maya Lindqvist",
    role: "plant manager",
    title: "Plant manager",
  },
  tomas: { name: "Tomas Reyl", role: "planner", title: "Production planner" },
  ines: { name: "Ines Carvalho", role: "buyer", title: "Buyer" },
  marcus: { name: "Marcus Bellamy", role: "sales", title: "Account manager" },
  hana: {
    name: "Hana Sato",
    role: "quality inspector",
    title: "Quality engineer",
  },
  viktor: {
    name: "Viktor Nemec",
    role: "technician",
    title: "Service and maintenance technician",
  },
  amara: { name: "Amara Diallo", role: "operator", title: "Machinist" },
  grace: { name: "Grace Whitlow", role: "warehouse", title: "Warehouse lead" },
  omar: { name: "Omar Haddadi", role: "finance", title: "Finance controller" },
  nina: { name: "Nina Kowalik", role: "member", title: "Product designer" },
  ruth: { name: "Ruth Adlerby", role: "viewer", title: "Board adviser" },
  sam: { name: "Sam Ortegal", role: "guest", title: "Design agency contact" },
};

for (const [key, person] of Object.entries(PEOPLE)) {
  person.key = key;
  person.email = `${key}@${DOMAIN}`;
}

export const SITES = {
  office: { code: "HQ", name: "Harbour Office" },
  plant: { code: "PL1", name: "Mill Road Plant" },
  depot: { code: "WH2", name: "North Depot" },
};
