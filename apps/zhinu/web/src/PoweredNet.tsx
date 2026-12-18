/**
 * "Powered from outside" in a net's card (batch 14 item 20, D0332). Ben, 2026-11-27: "i dont like those
 * flags, makes schematic look too busy / i'd prefer if can click on a net and in there you can see the flag".
 * A property of the net instead of PWR_FLAG symbols on the sheet: shown with who set it and why (D0016),
 * set and cleared by one command (`net.setPowered`, hard rule 3). ERC counts a powered net as driven, and
 * the KiCad export writes the PWR_FLAG.
 */
import { actorLabel, type Project } from "@zhinu/core";
import { useZhinu } from "./context.tsx";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function PoweredNet({ project, net }: { project: Project; net: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const p = project.nets?.[net]?.powered;
  const set = (powered: boolean) => {
    if (!client) return;
    const why = powered ? `${net} is powered from outside (set in its card)` : `${net} isn't powered from outside (set in its card)`;
    client.call("dispatch", { commands: { type: "net.setPowered", args: { net, powered } } as never, why }).then(() => toast(powered ? `${net}: powered from outside. ERC counts it as driven; the KiCad export writes its PWR_FLAG.` : `${net}: no longer marked powered.`), (e: Error) => toast(e.message));
  };
  const me = z.src.me ? actorLabel(z.src.me) : undefined;
  return (
    <div className="info-line info-powered" role="group" aria-label="Powered from outside">
      <button type="button" className={`chip${p ? " on" : ""}`} aria-pressed={!!p} disabled={!client} onClick={() => set(!p)}
        title="Its supply comes from outside this cell (a connector, a bench supply, another board): ERC's &quot;power input not driven&quot; doesn't apply. Replaces KiCad's PWR_FLAG symbol, which the export writes.">
        Powered from outside{p ? " ✓" : ""}
      </button>
      {p && (
        <span className="muted">
          {p.source ? ` ${p.source} brings it in` : ""}
          {p.inferred ? " · from a KiCad PWR_FLAG" : ` · ${p.by === me ? "you" : p.by}`}
          {p.why && !p.inferred ? ` · ${p.why}` : ""}
        </span>
      )}
    </div>
  );
}
