import { apiRouter } from "../openapi";
import toolRoutes from "../tool";
import failureModeImportRoutes from "./failure-mode-import-routes";
import oeeRoutes from "./oee-routes";
import orderRoutes from "./order-routes";
import partRoutes from "./part-routes";
import planRoutes from "./plan-routes";
import workCenterRoutes from "./work-center-routes";
import "./records";
import "./subscribers";

// The Maintenance app, mounted at /api/maintenance.
const maintenance = apiRouter()
  .route("/", failureModeImportRoutes)
  .route("/", workCenterRoutes)
  .route("/", orderRoutes)
  .route("/", planRoutes)
  .route("/", partRoutes)
  .route("/", oeeRoutes)
  .route("/", toolRoutes);

export default maintenance;
