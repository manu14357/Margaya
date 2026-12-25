import * as company from "./company.mjs";
import * as costing from "./costing.mjs";
import * as documents from "./documents.mjs";
import * as engineering from "./engineering.mjs";
import * as finish from "./finish.mjs";
import * as history from "./history.mjs";
import * as items from "./items.mjs";
import * as maintenance from "./maintenance.mjs";
import * as partners from "./partners.mjs";
import * as people from "./people.mjs";
import * as planning from "./planning.mjs";
import * as production from "./production.mjs";
import * as projects from "./projects.mjs";
import * as purchasing from "./purchasing.mjs";
import * as quality from "./quality.mjs";
import * as sales from "./sales.mjs";
import * as service from "./service.mjs";
import * as shipping from "./shipping.mjs";
import * as stock from "./stock.mjs";
import * as website from "./website.mjs";

/**
 * `needs` names the areas an area builds on. What does not depend on each
 * other is made side by side.
 */
export const AREAS = [
  { key: "company", needs: [], ...company },
  { key: "website", needs: ["company"], ...website },
  { key: "projects", needs: ["company"], ...projects },
  { key: "documents", needs: ["website", "projects"], ...documents },
  { key: "items", needs: ["company"], ...items },
  { key: "partners", needs: ["items"], ...partners },
  { key: "stock", needs: ["partners"], ...stock },
  { key: "purchasing", needs: ["stock"], ...purchasing },
  { key: "maintenance", needs: ["stock"], ...maintenance },
  // Before the people area, which hands in and approves the weeks.
  {
    key: "history",
    needs: ["projects", "partners", "stock", "maintenance"],
    ...history,
  },
  { key: "people", needs: ["partners", "history"], ...people },
  { key: "costing", needs: ["website", "projects", "partners"], ...costing },
  { key: "sales", needs: ["partners"], ...sales },
  {
    key: "production",
    needs: ["projects", "sales", "purchasing", "maintenance", "people"],
    ...production,
  },
  { key: "quality", needs: ["production"], ...quality },
  { key: "shipping", needs: ["production"], ...shipping },
  { key: "service", needs: ["shipping"], ...service },
  {
    key: "engineering",
    needs: ["website", "projects", "purchasing"],
    ...engineering,
  },
  { key: "planning", needs: ["production", "shipping"], ...planning },
  {
    key: "finish",
    needs: [
      "documents",
      "costing",
      "quality",
      "service",
      "engineering",
      "planning",
    ],
    ...finish,
  },
];
