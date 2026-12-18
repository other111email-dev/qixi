// occt-import-js ships no types; step.ts describes the parts it uses.
declare module "occt-import-js" {
  const init: (options?: { locateFile?(file: string): string }) => Promise<unknown>;
  export default init;
}

// Vite turns `…?url` imports into the asset's URL (the browser build of loadOcct).
declare module "*?url" {
  const url: string;
  export default url;
}
