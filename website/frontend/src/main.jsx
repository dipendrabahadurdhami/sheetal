// Entry point of the public website (sheetalproperty.com).
// How it works: loads the shared styles, sets up SEO and analytics, and renders App.

import "./utils/focusScroll";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AppProvider } from "./context/AppContext";
import "@sheetal/shared/styles/theme.css";
import { startAppMode } from "@sheetal/shared/core/appMode";

// Installed-app mode and the offline service worker (shared/src/core/appMode.js).
startAppMode({ production: import.meta.env.PROD });

// After an update the old page may ask for a file that no longer exists (a blank white page). Reload once to get the new version.
const reloadOnce = () => {
  try { if (Date.now() - Number(sessionStorage.getItem("chunk-reload") || 0) < 15000) return; sessionStorage.setItem("chunk-reload", String(Date.now())); } catch { /* private mode */ }
  window.location.reload();
};
window.addEventListener("vite:preloadError", (e) => { e.preventDefault(); reloadOnce(); });
window.addEventListener("unhandledrejection", (e) => { if (/dynamically imported module|Importing a module script failed|Loading chunk/i.test(String(e.reason?.message || e.reason))) reloadOnce(); });

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </BrowserRouter>
  </React.StrictMode>
);
