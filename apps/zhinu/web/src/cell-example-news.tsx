/** On the schematic of an older copy of an example: Qixi has a newer one (batch 49 item 4). */
import { ExampleNews } from "@qixi/workbench";
import { useZhinu } from "./context.tsx";
import { addExample } from "./examples.ts";
import { can } from "./role.ts";

export function CellExampleNews() {
  const z = useZhinu(), client = z.src.client;
  if (!client || !z.project || !can(client, "edit_design")) return null;
  return <ExampleNews client={client} now={z.src.designId} add={(of) => addExample(z, of.id, of.title, true)} />;
}
