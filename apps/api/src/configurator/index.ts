import { apiRouter } from "../openapi";
import type { Variables } from "./route-kit";
import complianceRoutes from "./routes-compliance";
import configureRoutes from "./routes-configure";
import engineeringRoutes from "./routes-engineering";
import processRoutes from "./routes-process";
import "./subscribers";

// Mounted at /configurator in src/index.ts. Chain the routes
// on this router, or mount sub-routers on it with .route(), so the typed
// client sees them.
const configurator = apiRouter<Variables>()
  .route("/", configureRoutes)
  .route("/", engineeringRoutes)
  .route("/", complianceRoutes)
  .route("/", processRoutes);

export default configurator;
