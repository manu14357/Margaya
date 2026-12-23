import bills from "./bills/routes";
import pricing from "./pricing-routes";
import settings from "./settings-routes";
import valuation from "./valuation-routes";

// Mounted at /finance in src/index.ts: bills, valuation
// and pricing, with no general ledger. Each part keeps its routes in its
// own sub-router, mounted here, so the typed client sees them all.
//
// - settings-routes.ts: finance settings and tax codes;
// - bills/routes.ts: supplier bills, the three-way match, the tie-out;
// - valuation-routes.ts: FIFO layers, stock valuation, project costing;
// - pricing-routes.ts: pricing rules and the quote cost roll-up.
const finance = settings
  .route("/", bills)
  .route("/", valuation)
  .route("/", pricing);

export default finance;
