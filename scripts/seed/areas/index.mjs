import * as company from "./company.mjs";
import * as costing from "./costing.mjs";
import * as documents from "./documents.mjs";
import * as engineering from "./engineering.mjs";
import * as finish from "./finish.mjs";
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

/** In this order: later areas use what earlier ones made. */
export const AREAS = [
  { key: "company", ...company },
  { key: "website", ...website },
  { key: "projects", ...projects },
  { key: "documents", ...documents },
  { key: "items", ...items },
  { key: "partners", ...partners },
  { key: "stock", ...stock },
  { key: "purchasing", ...purchasing },
  { key: "maintenance", ...maintenance },
  { key: "people", ...people },
  { key: "costing", ...costing },
  { key: "sales", ...sales },
  { key: "production", ...production },
  { key: "quality", ...quality },
  { key: "shipping", ...shipping },
  { key: "service", ...service },
  { key: "engineering", ...engineering },
  { key: "planning", ...planning },
  { key: "finish", ...finish },
];
