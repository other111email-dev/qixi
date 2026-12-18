// Qixi Setup's preload (Qixi Q0049): the page's only way to the core is `setup:call` with a method name main.ts lists.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("qixiSetup", {
  call: (method, args) => ipcRenderer.invoke("setup:call", String(method), args ?? {}),
  onOutput: (cb) => ipcRenderer.on("setup:output", (_e, chunk) => cb(String(chunk))),
  onRecommend: (cb) => ipcRenderer.on("setup:recommend", (_e, r) => cb(r)),
});
