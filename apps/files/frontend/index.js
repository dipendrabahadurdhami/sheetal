// Files screens, for the Business app: `import { FilesPage } from "@sheetal/app-files/frontend"`.
// Where it fits: apps/files/package.json maps "./frontend" here; BusinessApp.jsx shows the page at /business/files.
// How it works: one export, the page (folders, upload, preview, sharing, the storage bar).
// Rules: an app never imports another app (scripts/check-boundaries.mjs); this folder imports only the kit packages and shared.
export { FilesPage } from "./pages/FilesPage.jsx";
