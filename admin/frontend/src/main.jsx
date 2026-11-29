// Entry point of the super-admin panel (/admin).
// How it works: loads the shared theme styles, tells the shared code which paths this app owns, and renders App.

import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { config } from "@sheetal/shared/core/config";
import "@sheetal/shared/styles/theme.css";

// Public pages render inside this panel's own layout.
config.embedPublic = true;
// Paths outside /admin belong to the website or the other app: links there do a full page load
config.owns = (p) => /^\/admin(\/|$)/.test(p);
// Two doors to this one app, each with only its own menu: /web/admin (the public website) and /business/admin (the business software).
// The old /admin address opens the business admin.
const here = window.location.pathname;
const door = here.startsWith("/web/admin") ? "web" : here.startsWith("/business/admin") ? "business" : null;
if (!door) window.location.replace("/business/admin" + here.replace(/^\/admin/, "") + window.location.search + window.location.hash);
config.adminPanel = door || "business";
config.prefix = door === "web" ? "/web/admin" : "/business/admin";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
