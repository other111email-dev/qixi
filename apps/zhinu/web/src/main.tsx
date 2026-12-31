import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { watchErrors } from "@qixi/workbench";
import { App } from "./App.tsx";
import { noteShare } from "./share-word.ts";
import "@qixi/ui/palettes/shared.css";
import "@qixi/ui/palettes/niulang.css";
import "@qixi/ui/palettes/zhinu.css";
import "@qixi/ui/style.css";

// The last error, for "Report a problem" (batch 43 a4); it stays on this computer.
watchErrors();
noteShare();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
