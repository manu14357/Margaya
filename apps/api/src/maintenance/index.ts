import { apiRouter } from "../openapi";
import failureModeImportRoutes from "./failure-mode-import-routes";
import orderRoutes from "./order-routes";
import planRoutes from "./plan-routes";
import workCenterRoutes from "./work-center-routes";
import "./records";
import "./subscribers";

// The Maintenance app, mounted at /api/maintenance.
const maintenance = apiRouter()
  .route("/", failureModeImportRoutes)
  .route("/", workCenterRoutes)
  .route("/", orderRoutes)
  .route("/", planRoutes);

export default maintenance;
