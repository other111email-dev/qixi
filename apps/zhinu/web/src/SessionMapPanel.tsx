/**
 * ⚙ Session panel (D0078): the shared session map (@qixi/workbench, D0234) over Zhinü's session. The design's
 * part library stack used to sit beside it (D0214 point 6); since D0239 it is edited in the Library view only.
 */
import { SessionMapView } from "@qixi/workbench";
import { useZhinu } from "./context.tsx";

export function SessionMapPanel() {
  const z = useZhinu();
  const { src } = z;
  return <SessionMapView client={src.client} mode={src.mode} me={src.me} dark={z.dark} positionsKey={src.designId} />;
}
