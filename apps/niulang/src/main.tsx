import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@qixi/ui/palettes/niulang.css";
import "@qixi/ui/style.css";
import "./niulang.css";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
