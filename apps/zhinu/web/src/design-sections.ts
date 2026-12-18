/**
 * What Zhinü's Design dropdown lists (batch 16 item 12, D0361; batch 17 items 3 and 4, D0372): pure, so it is
 * unit-tested without a browser. Each app's dropdown lists its own things: no Niulang rows here (D0372 supersedes
 * D0361's point 4). All is grouped by project like Niulang's (Niulang D0116).
 */
import { groupRows, pickerSections, type PickerItem, recentRows } from "@qixi/workbench/picker";
import type { DesignInfo } from "@zhinu/core";

/** All's groups for designs without a project, by the design id's first part; anything else is "No project", last. */
const DESIGN_GROUPS: [string, string][] = [["my", "My cells"], ["demo", "KiCad demos"], ["fixture", "Test cells"]];

const row = (d: DesignInfo): Omit<PickerItem, "group"> => ({ id: d.id, label: d.label });

/**
 * All, grouped (D0372): first the projects (D0364, D0365), by title, each with its designs by name; then the designs
 * with no project, grouped by where they live (My designs, KiCad demos, Test designs), the rest under "No project".
 */
export function allRows(designs: readonly DesignInfo[]): { rows: PickerItem[]; projects: number } {
  const projects = [...new Map(designs.flatMap((d) => (d.project ? [[d.project.folder, d.project.title] as const] : []))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const byLabel = (a: PickerItem, b: PickerItem) => a.label.localeCompare(b.label);
  const inProjects = projects.flatMap(([folder, title]) => designs.filter((d) => d.project?.folder === folder).map((d) => ({ ...row(d), group: title })).sort(byLabel));
  const rest = groupRows(designs.filter((d) => !d.project), (d) => d.id.split("/")[0] ?? "", row, DESIGN_GROUPS, "No project");
  return { rows: [...inProjects, ...rest], projects: projects.length };
}

/** The dropdown's sections (pure, for the unit tests). */
export function designSections(designs: readonly DesignInfo[], open: string | undefined, recent: { id: string; at: string }[], now = Date.now()) {
  const { rows: all, projects } = allRows(designs);
  const cur = designs.find((d) => d.id === open);
  // The project's other Zhinü designs (D0365), by name.
  const siblings = cur?.project ? designs.filter((d) => d.id !== cur.id && d.project?.folder === cur.project!.folder).sort((a, b) => a.label.localeCompare(b.label)) : [];
  return pickerSections({
    project: cur ? [row(cur), ...siblings.map((d) => ({ ...row(d), hint: "cell" }))] : [],
    ...(cur?.project ? { projectNote: cur.project.title } : {}),
    recent: recentRows(recent, all, now, open),
    all,
    allNote: `${designs.length} cell${designs.length === 1 ? "" : "s"}${projects ? ` in ${projects} project${projects === 1 ? "" : "s"}` : ""}`,
  });
}
