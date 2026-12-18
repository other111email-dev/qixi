/**
 * The knowledge base's word in the code (D0467, from D0452): "kb" where the code means the whole folder, as a
 * file root (`files.read` root "kb"), a setting's scope or where a setting came from. Its name before was
 * "workspace", which D0452 gave to the person's list of cells; parameters still accept it (an alias, D0013).
 * Portable (D0019).
 */
export const KB_ROOT = "kb" as const;
/** "workspace": the knowledge base's name before D0467, still accepted where a parameter names the knowledge base. */
export const LEGACY_KB_ROOT = "workspace" as const;
export type KbRoot = typeof KB_ROOT;
/** A parameter naming the knowledge base: "kb", or "workspace" from before. */
export type KbRootParam = typeof KB_ROOT | typeof LEGACY_KB_ROOT;
/** "workspace" → "kb"; anything else as it is. */
export const kbRootOf = <T extends string>(root: T): Exclude<T, "workspace"> | "kb" => (root === LEGACY_KB_ROOT ? KB_ROOT : (root as Exclude<T, "workspace">));

/**
 * The environment variables that point a process at a knowledge base: ZHINU_KB, and ZHINU_WORKSPACE, its name
 * before D0467. The Qixi server sets ZHINU_KB in its own environment for both apps; a process it starts that
 * isn't about that knowledge base (the chat's Claude Code, and the tests or servers it runs) must not inherit it,
 * or a test that isolates itself with only one of the two names opens the person's real knowledge base.
 */
export const KB_ENV_VARS = ["ZHINU_KB", "ZHINU_WORKSPACE"] as const;
/** A copy of `env` without the knowledge base variables (for a child process). */
export function withoutKbEnv<T extends Record<string, string | undefined>>(env: T): T {
  const out = { ...env };
  for (const k of KB_ENV_VARS) delete out[k];
  return out;
}
