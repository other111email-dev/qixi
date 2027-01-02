/** What the library calls each kind of part, in the editor and on qixi.app's parts page: core's list of categories has the names. */
import { categoryName, type PartKind, PartKind as Kinds } from "@zhinu/core";

export const KIND_NAME = Object.fromEntries(Kinds.options.map((k) => [k, categoryName(k)])) as Record<PartKind, string>;
