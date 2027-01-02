/**
 * Starts the parts page on qixi.app (Qixi Q0574) in `#parts-app`, which says where to read (`data-from`), where the
 * library is (`data-library`) and, on a page built with them, the footprints' drawings (`data-footprints`). If the list
 * can't be read, the plain list under it stays.
 */
import "virtual:parts-page.css";
import { createRoot } from "react-dom/client";
import { type Footprints, readList } from "./data.ts";
import { PartsPage } from "./PartsPage.tsx";

const host = document.getElementById("parts-app");
if (host) {
  const { from = "", library = "", footprints } = host.dataset;
  const drawings: Promise<Footprints> = footprints ? fetch(footprints).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : Promise.resolve({});
  Promise.all([readList(from), drawings]).then(([parts, fps]) => {
    host.hidden = false;
    document.body.classList.add("parts-open");
    createRoot(host).render(<PartsPage parts={parts} from={from} library={library} footprints={fps} />);
  }, () => undefined);
}
