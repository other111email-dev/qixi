/** A technology file's sources and cites, shared by sheet metal (Niulang 0225) and making (0250): apart, so the page can know them without the shipped files. */
import { z } from "zod";

/** Where a value comes from: a source id (in the file's `sources`), the page's section, and a quote or note. */
export const SmCite = z.object({ source: z.string(), section: z.string().optional(), quote: z.string().optional(), note: z.string().optional(), read: z.string().optional() });
export type SmCite = z.infer<typeof SmCite>;

export const SmSource = z.object({ id: z.string(), title: z.string(), url: z.string().optional(), checked: z.string().optional(), note: z.string().optional() });
