/** On an older copy of an example, in 3D or on its breadboard: Qixi has a newer one (batch 49 item 4). */
import { ExampleNews } from "@qixi/workbench";
import { roleAllows } from "@zhinu/core";
import { useExamples } from "./examples.ts";
import { useNiulang } from "./state.tsx";

export function CellExampleNews({ cell }: { cell: string }) {
  const { client } = useNiulang(), { add } = useExamples();
  if (!roleAllows(client.hello.role ?? "engineer", "edit_design")) return null;
  return <ExampleNews client={client} cell={cell} add={(of) => add(of.id, true)} />;
}
