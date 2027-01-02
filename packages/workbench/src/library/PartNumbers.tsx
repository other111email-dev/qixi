/**
 * Tags in the Library window (Qixi Q0580): any library can have its own, on a cell or on a part number in a family, by hand or from a field it has (`fields`). The
 * filter offers those the picked library has, and isn't there when it has none; the picked cell's card shows its tags.
 */
import { categoryName, cellCategories, type CellSummary, type LibraryCell, type LibraryTagField, type CellPartNumber, partNumbers, tagCounts } from "@zhinu/core";

/** One chip for each tag, with how many part numbers have it; the picked one again: all. */
export function TagFilter({ cells, value, onPick }: { cells: readonly CellSummary[]; value: string | undefined; onPick(tag: string | undefined): void }) {
  const n = new Map<string, number>();
  for (const c of cells) for (const [t, x] of Object.entries(c.tags ?? {})) n.set(t, (n.get(t) ?? 0) + x);
  if (!n.size) return null;
  return (
    <div className="libview-chips" role="group" aria-label="Tags">
      {[...n].sort(([a], [b]) => a.localeCompare(b)).map(([t, x]) => (
        <button key={t} type="button" className={`chip${value === t ? " on" : ""}`} aria-pressed={value === t} onClick={() => onPick(value === t ? undefined : t)} title="Shows only what has this tag, also part numbers inside a family">{t} {x}</button>
      ))}
    </div>
  );
}

/** The categories a cell is under, each opening it, and its tags. */
export function CellTags({ cell, fields, onPick }: { cell: LibraryCell; fields?: LibraryTagField[] | undefined; onPick(category: string): void }) {
  const tags = Object.keys(tagCounts(cell, fields) ?? {});
  return <div className="muted" aria-label="Categories and tags">Categories: {cellCategories(cell).map((k, i) => <span key={k}>{i ? ", " : ""}<button type="button" className="link" onClick={() => onPick(k)}>{categoryName(k)}</button></span>)}{tags.length > 0 && <>. Tags: {tags.join(", ")}</>}</div>;
}

/** Its part numbers; a click sets the inputs to that one. `only`: a tag. */
export function PartNumbers({ cell, fields, only, values, onPick }: { cell: LibraryCell; fields?: LibraryTagField[] | undefined; only?: string | undefined; values: Readonly<Record<string, string>>; onPick(p: CellPartNumber): void }) {
  const all = partNumbers(cell, fields), shown = only ? all.filter((p) => p.tags.includes(only)) : all;
  if (all.length < 2) return null;
  const tagged = all.some((p) => p.tags.length), cols = [...new Set(all.flatMap((p) => Object.keys(p.values)))];
  return (
    <details className="libview-more" key={only ?? ""} open={!!only}>
      <summary>{shown.length === all.length ? `${all.length} part numbers` : `${shown.length} of ${all.length} part numbers`}</summary>
      <div className="libview-table-wrap">
        <table className="libview-table" aria-label="Part numbers">
          <thead><tr><th>Part number</th><th>{cols.map((c) => cell.parameters[c]?.description?.split(/[,(:;.]/)[0]?.trim() || c).join(", ") || "Value"}</th><th>LCSC</th>{tagged && <th>Tags</th>}</tr></thead>
          <tbody>
            {shown.slice(0, 500).map((p) => (
              <tr key={`${p.row}:${p.mpn ?? p.lcsc}`} data-mpn={p.mpn}>
                <td><button type="button" className="link" aria-pressed={cols.length > 0 && cols.every((c) => !cell.parameters[c] || values[c] === p.values[c])} onClick={() => onPick(p)}>{p.mpn ?? p.lcsc}</button></td>
                <td>{cols.map((c) => p.values[c]).filter(Boolean).join(", ")}</td><td>{p.lcsc ?? ""}</td>{tagged && <td>{p.tags.join(", ")}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > 500 && <div className="muted">The first 500. The inputs reach every one.</div>}
    </details>
  );
}
