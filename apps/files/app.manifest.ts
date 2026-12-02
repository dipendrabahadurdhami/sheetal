// Files: a business's own file storage: folders, upload, preview and sharing with staff.
// Where it fits: read as data by scripts/gen-permissions.mjs (permission lists, role templates) and scripts/check-manifests.mjs.
// How it works: a plain object, declaration only. The server code is in backend/ (files.service.ts); the storage limit comes from the apps and packs billing
// (platform/src/billing/storage.ts): the edition's storage_mb, what the business's pack gives, and extra storage bought.
// Rules: no functions or logic, only "import type" lines; every permission starts with "files."; models match the "/// @app files" tags in schema.prisma.

import type { AppManifest } from "@sheetal/platform/core/manifest";

const manifest = {
  manifestVersion: 1,
  id: "files",
  kind: "app",
  name: { en: "Files", ne: "फाइलहरू" },
  tagline: { en: "Keep business files in folders and share them with your team." },
  icon: "archive",
  category: "settings",
  businessTypes: "all",
  trialDays: 14,
  limits: [
    { key: "storage_mb", label: { en: "File storage" }, unit: "mb" },
  ],
  editions: [
    { id: "free", name: { en: "Free" }, free: true, limits: { storage_mb: 100 }, features: [], price: null },
    { id: "full", name: { en: "Full" }, free: false, limits: { storage_mb: 2048 }, features: ["files.share"], price: null },
  ],
  permissions: [
    { id: "files.files.upload", label: { en: "Upload files, make folders, and share your own" }, scopes: ["all"], default: "all", group: "Files" },
    { id: "files.files.manage", label: { en: "See and manage everyone's files and sharing" }, scopes: ["all"], default: "all", group: "Files" },
  ],
  roles: [
    { key: "accountant", types: ["hotel", "developer", "agency", "sponsor"], add: ["files.files.upload:all"] },
    { key: "manager", types: ["hotel"], add: ["files.files.upload:all"] },
    { key: "branch_manager", types: ["agency"], add: ["files.files.upload:all"] },
    { key: "sales_manager", types: ["developer"], add: ["files.files.upload:all"] },
  ],
  approvals: [],
  menu: [],
  events: { publishes: [], consumes: [] },
  ai: [],
  dependencies: { requires: [], optional: [], reads: [] },
  models: ["FileFolder", "StoredFile", "FileShare"],
  branchOwned: [],
  settings: [],
  jobs: [],
} satisfies AppManifest;

export default manifest;
