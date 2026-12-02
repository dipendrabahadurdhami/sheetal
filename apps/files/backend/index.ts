// @sheetal/app-files/backend: what the rest of the repo imports from the Files app's server code.
// Where it fits: business/backend/src/app.ts registers fileRoutes with { prefix: "/v1", contextOf: businessContextOf }.
// How it works: re-exports only. Nothing here runs on import.
// Rules: an app exports its routes; the service stays inside the app (tests import it by path).

export { fileRoutes, type FileRoutesOptions } from "./files.routes.js";
