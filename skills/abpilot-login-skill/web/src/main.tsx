import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";

import App from "./App";
import "./index.css";

// Keep old /iframe/login links working. New sidebar entries use /iframe/#/login
// so routing never changes the base used by assets and APIs.
if (/\/iframe\/login\/?$/.test(location.pathname) && !location.hash) {
  history.replaceState(null, "", `${location.pathname}${location.search}#/login`);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>
);
