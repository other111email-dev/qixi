/**
 * "Report a problem" (batch 43 a4): the text About shows before anything leaves this computer, and the address of
 * GitHub's bug form with it filled in. The person opens that page and sends the report there; Qixi never does.
 *
 * What goes in: Qixi's version, the system, and the last error if there was one. The error is cleaned here: paths,
 * links, network addresses, keys, quoted text, file names and every name the server knows (cells, projects, libraries, the
 * open cell's nets, people, this computer) become [path], [link], [address], [id], [name], [file], [person]. It leans to taking out too much. No rule finds every
 * private word, so the person sees and can change the text first.
 */

/** What `about.report` answers: the report's parts, with the error cleaned. */
export interface ProblemReport {
  /** Qixi's version, or that it runs from source. */
  version: string;
  /** The system Qixi runs on. */
  system: string;
  /** The last error, cleaned; "" without one. */
  error: string;
  /** The repository's page, `https://github.com/<owner>/<name>`. */
  repo: string;
}

/**
 * The most text of an error that is kept or cleaned. The form's address holds 8000 bytes (ISSUE_URL_MAX), so more could
 * never be sent.
 */
export const ERROR_TEXT_MAX = 8000;

/** Cut a raw error at a line's end: half a name at the cut couldn't be recognised, so a cut line goes whole. */
export function capErrorText(text: string): string {
  if (text.length <= ERROR_TEXT_MAX) return text;
  const end = text.lastIndexOf("\n", ERROR_TEXT_MAX);
  return end > 0 ? text.slice(0, end) : "(an error message too long to include)";
}

export interface KnownNames {
  /** Cells, projects, libraries, folders: found whatever the capitals, and with space, _ or - between words. */
  designs: Iterable<string>;
  /** Names as they are written, like nets (`IN` must not take the word "in" out). */
  exact?: Iterable<string>;
  /** People, accounts, this computer: also each word of a name alone. */
  people: Iterable<string>;
}

/** Qixi's own names stay (its default folder is called Qixi). */
const OURS = new Set(["qixi", "zhinü", "zhinu", "niulang"]);
/** Hidden characters (control, direction, joiners) go and accents are put together, in the text and in the names alike, or they wouldn't match. */
const tidy = (s: string) => s.replace(/[^\P{C}\n\t]/gu, "").normalize("NFC");

/**
 * Scripts written without spaces between words, and Korean, whose particles are joined to the word: a name there has
 * letters right beside it (`单元放大器不存在`), so a neighbouring letter of these scripts doesn't mean "inside another word".
 */
const JOINED = "[\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}\\p{scx=Bopo}\\p{scx=Hang}\\p{scx=Thai}\\p{scx=Laoo}\\p{scx=Khmr}\\p{scx=Mymr}]";
/** A letter or digit that would make the text beside it part of the same word. */
const WORD = `(?:(?!${JOINED})[\\p{L}\\p{M}\\p{N}])`;
const joined = new RegExp(JOINED, "u"), wordChar = new RegExp(WORD, "u"), gapChar = /[\s_-]/;

/** Capitals and small letters alike (through the capital, so both of Greek's small sigmas meet). */
const fold = (c: string) => c.toUpperCase().toLowerCase();

/** Names by their characters; `gap`: here a word of a name ends and its next begins. */
interface NameTree { next: Map<string, NameTree>; gap?: NameTree; end?: true }

/**
 * Takes names out of a text, the longest that fits at each place. A tree and not one regular expression: with a few
 * thousand cells, building that expression alone took half a minute, and the server stood still meanwhile. Here the
 * time goes by the text's length. Loose: whatever the capitals, and with spaces, _, - or nothing between the words
 * ("Secret Amplifier" is also SecretAmplifier and secret-amplifier).
 */
function takeOut(names: string[], loose: boolean, word: string): (s: string) => string {
  const top: NameTree = { next: new Map() };
  for (const n of names) {
    let at = top;
    for (const [i, w] of (loose ? n.split(/[\s_-]+/).filter(Boolean) : [n]).entries()) {
      if (i) at = at.gap ??= { next: new Map() };
      for (const c of w) {
        const key = loose ? fold(c) : c;
        let to = at.next.get(key);
        if (!to) at.next.set(key, (to = { next: new Map() }));
        at = to;
      }
    }
    if (at !== top) at.end = true;
  }
  if (!top.next.size) return (s) => s;
  return (s) => {
    const chars = [...s], keys = loose ? chars.map(fold) : chars, inWord = chars.map((c) => wordChar.test(c));
    /** Where the longest name from this node ends, or -1. */
    const longest = (t: NameTree, i: number): number => {
      const to = i < keys.length ? t.next.get(keys[i]!) : undefined;
      let best = to ? longest(to, i + 1) : -1;
      if (t.gap) {
        let j = i;
        while (j < chars.length && gapChar.test(chars[j]!)) j++;
        best = Math.max(best, longest(t.gap, j));
      }
      return best < 0 && t.end && (!inWord[i] || joined.test(chars[i - 1]!)) ? i : best;
    };
    let out = "";
    for (let i = 0; i < chars.length; ) {
      const end = !i || !inWord[i - 1] || joined.test(chars[i]!) ? longest(top, i) : -1;
      out += end > 0 ? word : chars[i]!;
      i = end > 0 ? end : i + 1;
    }
    return out;
  };
}
/**
 * What takes these names out. A name of one letter only as it is written (a cell called A must not take every "a" out);
 * a single digit says nothing and stays.
 */
function remover(names: Iterable<string>, loose: boolean, word: string): (s: string) => string {
  const all = [...new Set([...names].map((n) => tidy(n).trim()))].filter((n) => n && !OURS.has(n.toLowerCase()) && !/^\p{N}$/u.test(n));
  const long = takeOut(all.filter((n) => [...n].length > 1), loose, word), short = takeOut(all.filter((n) => [...n].length === 1), false, word);
  return (s) => short(long(s));
}

/** A stack line of Qixi's own code: only the function, the script's file name and the place are kept. */
function frame(line: string, known: (s: string) => string): string | undefined {
  // Chromium's `at f (address)`, Firefox's `f@address` (an address has a scheme or a drive: `name@company.example/…` is an email).
  const m = /^\s*(?:at\s|[^@\s]*@(?=[a-z][a-z0-9+.-]*:)).*[/\\]([\w.-]+\.[cm]?[jt]sx?)(?:\?[^:\s)]*)?:(\d+):(\d+)\)?\s*$/i.exec(line);
  if (!m) return undefined;
  const fn = /^\s*at\s+(?:async\s+)?([\w$.<>]+)(?: \[as [\w$]+\])?\s+\(/.exec(line)?.[1] ?? /^\s*([\w$.<>]+)[^@\s]*@/.exec(line)?.[1];
  // The names go out of the words only: a cell called 12 must not take a line number.
  return `  at ${fn ? `${known(fn)} ` : ""}(${known(m[1]!)}:${m[2]}:${m[3]})`;
}

/** File kinds a design is made of: `amp_v2.kicad_sch` → `[file].kicad_sch` (the kind helps, the name is the person's). */
const FILE = /(?<![\p{L}\p{M}\p{N}_.+-])[\p{L}\p{M}\p{N}_.+-]+\.(kicad_\w+|jsonl?|md|csv|tsv|txt|pdf|png|jpe?g|bmp|tiff?|svg|webp|gif|cir|lib|sub|mod|sp|net|raw|va|osdi|py|sch\w*|pcb\w*|prj\w*|brd|dsn|ses|asc|olb|step|stp|stl|3mf|obj|iges|igs|brep|fcstd|dxf|dwg|gbr|drl|docx?|xlsx?|pptx?|odt|ods|html?|zip|tar|gz|log|ya?ml|toml)(?![\p{L}\p{M}\p{N}_])/giu;

/** A straight quote opens anywhere (`单元"名"`); an apostrophe only where no word ends, and closes where none goes on. */
const QUOTED = new RegExp(`(["\`])(?:.*?\\1|.*$)|(?<!${WORD}|\\])'(?:.*?'(?!${WORD})|.*$)`, "gu");

/**
 * Network names, addresses and keys, before the names are taken out: a name taken out of one would leave the rest of it
 * standing. (Each expression starts only where a word starts, so a long hostile line costs about its length.)
 */
const withoutAddresses = (line: string) =>
  line
    .replace(/(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/[^\s"'`<>]+/gi, "[link]")
    .replace(/(?<![^\s@"'`<>()[\]])[^\s@"'`<>()[\]]+@[^\s@"'`<>()[\]]+/g, "[email]")
    // What follows "Bearer", or a word such as token, password or key and a colon or equals sign.
    .replace(/\bbearer\s+[^\s"'`]{8,}/gi, "Bearer [id]")
    .replace(/\b(\w*(?:token|api[-_ ]?key|passw(?:or)?d|passphrase|secret|authorization|cookie))(["']?\s*[:=]\s*)(?:(?:basic|bearer|digest)\s+)?(?!\[)[^\s"'`,;)]+/gi, "$1$2[id]")
    .replace(/\beyJ[\w-]+(?:\.[\w-]+)+/g, "[id]") // a JSON Web Token
    // Computers: after Node's network errors, with a port, or under an ending that is only ever a computer's.
    .replace(/\b(ENOTFOUND|EAI_AGAIN)\s+[^\s,;]+/g, "$1 [address]")
    .replace(/\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN)\s+(?=[^\s,;]*[.:])[^\s,;]+/g, "$1 [address]")
    .replace(/(?<![\w.-])(?![\w.-]*\.[cm]?[jt]sx?:)[\w-]+(?:\.[\w-]+)+:\d{2,5}(?![\w:])/g, "[address]")
    .replace(/(?<![\w.-])[\w-]+(?:\.[\w-]+)*\.(?:lan|local|localdomain|internal|intranet|corp|home|com|org|edu|gov|io)(?![\w-])/gi, "[address]")
    // IPv6 (it has :: or eight groups) and network cards' addresses (six groups); a time or a place in a file has fewer colons.
    .replace(/(?<![\p{L}\p{N}:])\[?(?=[0-9a-f:]*::|(?:[0-9a-f]{1,4}:){5})(?=:*[0-9a-f])[0-9a-f:]+(?:\.\d{1,3}){0,3}(?:%[\w-]+)?(?:\](?::\d+)?)?(?![\p{L}\p{N}])/giu, "[address]")
    .replace(/(?<![\w-])(?:[0-9a-f]{2}-){5}[0-9a-f]{2}(?![\w-])/gi, "[address]");

/** Take what is the person's out of an error's text. */
export function cleanErrorText(raw: string, names: KnownNames): string {
  const people = [...names.people];
  const design = remover(names.designs, true, "[name]");
  const exact = remover(names.exact ?? [], false, "[name]");
  // Each word of a person's name too, from three letters ("de" or "Li" alone would take out ordinary words).
  const person = remover([...people, ...people.flatMap((p) => tidy(p).split(/[\s._-]+/).filter((w) => [...w].length > 2))], true, "[person]");
  const known = (s: string) => person(exact(design(s)));
  const clean = (line: string) => {
    const f = frame(line, known);
    if (f) return f;
    return known(withoutAddresses(line))
      // Quoted text is nearly always a name, a path or a file's content. JavaScript's own (reading 'x') is a property's name.
      .replace(/\((reading|setting) '([\w$]+)'\)/g, "($1 $2)")
      .replace(QUOTED, "[name]")
      // Other languages' quotes: “ ”, „ “, « », » «, ‹ ›, 「 」, 『 』, 《 》, 〈 〉, ‘ ’.
      .replace(/[“„«»‹›「『《〈].*?(?:[”“»«›‹」』》〉]|$)/gu, "[name]")
      .replace(/‘.*?(?:’(?![\p{L}\p{N}])|$)/gu, "[name]")
      // From the root, home or a drive: to the last slash of the line (folders may hold spaces and commas), then to the name's end.
      .replace(/(?:(?<![\p{L}\p{N}_\]])[~.]{0,2}[/\\]{1,2}(?=[^\s/\\])|(?<![\p{L}\p{N}])[A-Za-z]:[/\\])(?:.*[/\\])?(?:[^:;,"'`<>|)]|'(?=\p{L}))*/gu, "[path] ")
      // Inside the knowledge base: projects/<project>/<cell>/…
      .replace(/(?<![^\s/\\([])[^\s/\\([]+[/\\](?=[^\s/\\])(?:.*[/\\])?[^\s:;,)]*/g, "[path]")
      .replace(FILE, "[file].$1")
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "[address]")
      // Keys and ids: long runs of letters and digits.
      .replace(/(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{20,}/g, "[id]")
      .replace(/ {2,}/g, " ").trimEnd();
  };
  // Rarer line ends count as spaces (a quoted name may hold one). Hidden characters go: they could hide text from the person reading it.
  const text = tidy(capErrorText(raw).replace(/\r\n?/g, "\n").replace(/[\u000B\u000C\u0085\u2028\u2029]/g, " ")).replace(/\t/g, " ");
  return oneLineSnippet(text).split("\n").map(clean).join("\n").trim();
}

/** V8 quotes the file in a JSON error, line ends and all (`..."a: 1⏎ b"... is not valid JSON`): on one line it is one quoted text. */
function oneLineSnippet(text: string): string {
  const end = /"(?:\.\.\.)? is not valid JSON/.exec(text)?.index ?? -1, start = text.indexOf('"');
  return end > start ? text.slice(0, start) + text.slice(start, end).replace(/\n/g, " ") + text.slice(end) : text;
}

/** The bug form's places (.github/ISSUE_TEMPLATE/bug.yml; packages/server/src/about-session.test.ts checks they are there). */
export const BUG_FORM = { template: "bug.yml", app: { zhinu: "Zhinü (schematics, boards)", niulang: "Niulang (mechanical CAD)" } } as const;

/** RFC 9110 §4.1: senders and recipients are to support URIs of at least 8000 octets. More may be refused. */
export const ISSUE_URL_MAX = 8000;

/**
 * GitHub's bug form with this filled in: a form's text fields take their value from the address, by the field's id.
 * `cut`: the error was too long for an address, and only its first part is in it.
 */
export function bugFormUrl(o: { repo: string; app: keyof typeof BUG_FORM.app; system: string; version: string; error: string }): { url: string; cut: boolean } {
  const at = (error: string) => {
    const q = { template: BUG_FORM.template, app: BUG_FORM.app[o.app], system: o.system, version: o.version, ...(error ? { logs: error } : {}) };
    return `${o.repo}/issues/new?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v.replace(/\p{Surrogate}/gu, "\uFFFD"))}`).join("&")}`;
  };
  const error = o.error.trim();
  const whole = at(error);
  if (whole.length <= ISSUE_URL_MAX) return { url: whole, cut: false };
  const chars = [...error];
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (at(chars.slice(0, mid).join("")).length <= ISSUE_URL_MAX) lo = mid;
    else hi = mid - 1;
  }
  return { url: at(chars.slice(0, lo).join("")), cut: true };
}
