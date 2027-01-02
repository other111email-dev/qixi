/**
 * The usage texts of `zhinu` and its subcommands (Q0053, batch 41 s1): here, with no imports, so printing usage
 * loads none of the subcommands' code (cli.ts imports each one only when it runs). Each subcommand's module
 * re-exports its own.
 */

export const kbUsage = `usage:
  zhinu kb index     <dir>                 build or update the index; print a summary
  zhinu kb check     <dir> [--all] [--json] [--fix] links, mentions, READMEs, ids, meshes without their STEP (--fix removes them; exit 1 on errors)
  zhinu kb show      <dir> <ref>           a node or subject: links, what points at it
  zhinu kb show      <file> --md           a .jsonl file as readable Markdown (knowledge by subject, history as a
                                           timeline, others as a table; the viewer's Preview, batch 31 f9); reads only
  zhinu kb about     <dir> <subject>       everything about a part, net, unit, …, by kind
  zhinu kb backlinks <dir> <ref>           same as show (what points at it is included)
  zhinu kb search    <dir> <text>          nodes and subjects by id, title, alias or path
  zhinu kb write     <dir> <path> --node '<json>' [--body <text> | --body-file <file>] [--agent <model id>] [--actor <name>]
                                           add or update one node, checked first (warn or block: _kb/ownership.md)
  zhinu kb fix-links <dir> [--apply]       update link paths that went out of date
  zhinu kb metrics   <dir>                 what the write checks found and cost (for warn vs block)
  zhinu kb init      <dir> [--name NAME]   start a knowledge base (never overwrites files)
  zhinu kb migrate   <dir> [--dry-run] [--json]  bring a knowledge base up to date, once each: items from products/ into
                                           projects (D0364, v2; the untouched products/ kept in _kb/backups/), then the
                                           root layout (D0459, D0460, v3: units/ → production/units/, ink and
                                           whiteboards → chat/, backups → _kb/backups/), …, then v6 (Qixi Q0005,
                                           Q0006, Q0008: _kb/local/, project slugs and READMEs, the cell layout with
                                           views/<view>/, units with their cells, .gitignore, AGENTS.md); nothing is deleted
                                           then v7 (Qixi Q0011: .gitattributes; the .jsonl view and knowledge files), then v8 (Q0016: views/simulation), then v9 (Q0020: views/models), then v10 (Q0021: the config view), then v11 (Q0023: the datasheet view), then v12 (Q0024: a cell's ink in chat/ink/, comments as knowledge), then v13 (Q0026: sheet text as notes), then v14 (Q0027: library cells' ownership homes), then v15 (Niulang 0231: drawings in views/drawing/), then v16 (Niulang 0234: a library cell's stored STEP in views/3d/imported/), then v17 (Q0031: whiteboards in their cells' views/whiteboard/), then v18 (Q0036: the datasheet as records), then v19 (Q0037: one knowledge home per cell), then v20 (Q0042: the knowledge folder by kind, probes, knowledge history)
  zhinu kb git-setup <dir>                 in a git clone of the knowledge base: write .gitattributes and register the
                                           qixi merge driver (.jsonl files merged object by object, Q0011)
  zhinu kb merge-driver <base> <ours> <theirs> [<path>]   what git runs (%O %A %B %P); conflicts become records
  zhinu kb conflicts <dir> [<folder>] [--json]            open conflict records a merge left
  zhinu kb resolve-conflict <dir> <file> <id> --take before|after   keep yours (before) or take theirs (after)
  zhinu kb guide                           how ids, about, links and the index work
<ref> is a node id, a path relative to <dir>, a subject (net:…, unit:0042) or a name (VIN).`;

export const benchUsage = `usage:
  zhinu system  <kb> <cell-dir> [--row R]         the netlist one layer up: nets crossing boards, problems (--row: one row of the cell's table, Q0007)
  zhinu system  <kb> <cell-dir> <block> <net|pin> what's on the other end (block A1, net VBAT or pin J1.3)
  zhinu system  <kb> <cell-dir> interconnect [csv] the interconnect table as JSON (boards, cables, connections, pin rows) or CSV, for your own script (D0126)
  zhinu unit list    <kb> [--cell DIR] [--rework REF] [--text T]
  zhinu unit show    <kb> <serial>
  zhinu unit create  <kb> <serial> --type board|assembly|cable|part [--cell DIR] [--revision R] [--row R: its cell's table row, Q0007]
  zhinu unit log     <kb> <serial> --event '<json>'   e.g. '{"kind":"rework","action":"wire","from":"U3.7","to":"R12.1","text":"…"}'
  zhinu unit as-built <kb> <serial> [--cell DIR]   the rework in effect, and where each bodge / cut is (D0119)
  zhinu unit traveler <kb> <serial> [out.html]      the printable traveler sheet, serial as a QR code (stdout when no file)
  zhinu unit scan    <kb> <text> [--create board|assembly|cable|part --cell DIR]   which unit a scanned traveler names; unknown serial: create it
  zhinu unit install <kb> <parent> <slot> <child>
  zhinu unit remove  <kb> <parent> <slot>
  zhinu lab list     <kb>
  zhinu lab card     <kb> <id>                       address, notes and scripts (the ad-hoc route starts here)
  zhinu lab identify <kb> <id>
  zhinu lab read     <kb> <id> <vdc|vac|idc|iac|res|fres|freq|cont|diode|cap> [--target NET] [--unit SERIAL]
  zhinu lab record   <kb> <target> <value> <unit> [--id INSTRUMENT] [--unit SERIAL]   a reading taken by hand or by your own script
  zhinu lab capture  <kb> <id> <ch[:net],…> [--unit SERIAL]
  zhinu lab status   <kb> <id> <status> [--text NOTE]
  zhinu lab keep     <kb> <id> <script-file>         keep a script that worked with the device
  zhinu lab simulate <DPO2014B|DSO2C10|34465A> [--port N]   run a simulated instrument until Ctrl+C
  zhinu lab simulate SUPPLY [--port N] [--serial [--protocol line]]   a simulated 3-channel supply (TCP, or a virtual serial port)
  zhinu lab simulate DUT                             a simulated DUT console on a virtual serial port
  zhinu lab ports                                    serial ports on this computer (USB vendor/product/serial)
  zhinu lab console  <kb> [--path /dev/ttyUSB0] [--baud 115200] [--unit SERIAL]   a terminal to the DUT; the log is kept with the unit
  zhinu lab supply   <kb> <id> status
  zhinu lab supply   <kb> <id> set <ch> <volts> <amps> [--unit SERIAL]   checked against the card's limits
  zhinu lab supply   <kb> <id> on|off <ch> | off all | measure <ch>
                     (--agent: each write is shown and needs a person's y on this terminal, or --yes from that person)
Writers: --actor <name> (a person) or --agent <model id> (an AI, for the person in --actor or git user.name).`;

export const diagnoseUsage = `usage:
  zhinu bringup plan   <kb> <cell-dir>                the bring-up checklist for a design
  zhinu bringup start  <kb> <serial>                    start a bring-up run on a unit
  zhinu bringup show   <kb> <serial> [--id RUN]         where a run is: next step, failures, blocked steps
  zhinu bringup record <kb> <serial> <step> <check>=<value>… [--id RUN] [--status pass|fail|skipped] [--text NOTE]
                                                        record values (numbers are logged as readings); a fail opens a diagnosis
  zhinu diagnose list    <kb> <serial>
  zhinu diagnose start   <kb> <serial>                  open a diagnosis (context: --type bringup|production|field)
  zhinu diagnose show    <kb> <serial> <id>             ranked candidates, evidence, ruled out, next measurement
  zhinu diagnose observe <kb> <serial> <id> --event '<observation json>'   e.g. '{"observable":{"type":"dc_voltage","at":{"net":"+3V3"}},"state":"powered_idle","value":0.02}'
  zhinu diagnose ruleout <kb> <serial> <id> <row> --text WHY
  zhinu diagnose confirm <kb> <serial> <id> <row> --actor NAME [--status repaired|not-repaired] [--text NOTE]   a person only`;

export const datasheetUsage = [
  "  zhinu datasheet read <kb> <file.pdf> [--name MPN] [--force]   read a datasheet's pin table and characteristics (D0135)",
  "  zhinu datasheet show|claims|issues <kb> <cell-or-mpn> [--quantity Q] [--variant V]   the datasheet view as records (Q0036); show --reading: the reading as before",
  "  zhinu datasheet symbol <kb> <mpn> <cell-dir> [--type PACKAGE] [--apply]   symbol proposal; --apply keeps it into the design's project library",
  "  zhinu datasheet footprint <kb> <mpn> <cell-dir> [--type DRAWING] [--density least|nominal|most] [--apply]   footprint from the package drawing (D0242); --apply keeps it",
  "  zhinu datasheet revision <kb> <file.pdf> --name MPN            read a newer revision of a datasheet (D0245)",
  "  zhinu datasheet derived <kb> <cell-dir>                    what was made from readings, and what's out of date",
  "  zhinu parts policy <kb> [show|set|reset] [--symbol a,b] [--footprint a,b] [--model a,b] [--model3d a,b] [--density …]   the parts policy (D0243; model3d: where 3D models come from, D0427)",
  "  zhinu fit <kb> <mpn> [--type behavioural|verilog-a]          fit a model to the datasheet in ngspice (D0136, add-on sim-models)",
].join("\n");

export const techUsage = [
  "  zhinu tech list <kb>                                   technologies (fab processes, PDKs) and when their rules were last checked (D0410)",
  "  zhinu tech show <kb> <id>                              a technology file: rules, quoted sources, proposals",
  "  zhinu tech copy <kb> <from> [--id new-id] [--name N]   copy one into the workspace (technologies/) to edit or add to",
  "  zhinu tech seed <kb>                                   give a knowledge base technologies/ with Zhinü's shipped ones (once, D0449)",
  "  zhinu tech import-kicad <kb> <id> <file.kicad_dru|.kicad_pro>... --name N [--target url]   a technology from KiCad rules (D0411)",
  "  zhinu tech refresh <kb> <id> [--path page.txt]          check the rules against their source again (D0412)",
  "  zhinu tech decide <kb> <id> <proposal> keep|reject [--note …]   keep or reject a proposed rule change",
  "  zhinu tech review <kb> <id> <rule> <order> passed|queried|failed [--text 0.1mm] [--note …]   record a fab's review of an order (D0413)",
  "  zhinu tech update <kb> <id> [--apply] [--force]        what Zhinü's newer version of a seeded copy changes; --apply takes it whole, --force also over edits made here (D0466)",
  "  zhinu tech pdk <kb> <id> [<path>]                       a technology's pinned PDK: where it is on this machine (sets it with a path; _kb/local/technologies.json, Qixi Q0010)",
].join("\n");

export const modelsUsage = [
  "  zhinu models list|show <kb> [<Lib:Footprint>]           3D model records: source, URL, date, hash, checks, choice (D0425)",
  "  zhinu models fetch <kb> <Lib:Footprint> [--tag 9.0.8] [--from auto|installed|fetch]   KiCad's 3D model, fetched when KiCad isn't installed (D0426)",
  "  zhinu models add <kb> <Lib:Footprint> <file.step> --kind manufacturer|easyeda|kicad|zhinu-generator [--url …] [--note …]",
  "  zhinu models generate <kb> <Lib:Footprint> [--value 1k] [--colour red] [--height mm] [--mpn …] [--reason …]   generate, record, check (and choose with --reason) a model (D0430)",
  "  zhinu models check <kb> <Lib:Footprint> <model> [--footprint file.kicad_mod]   the model against the footprint's pads (D0428)",
  "  zhinu models choose <kb> <Lib:Footprint> <model> --reason … [--differs …] [--mpn …]   which model, and why (D0427)",
  "  zhinu models verify <kb> <Lib:Footprint> <model> verified|disputed --note …",
].join("\n");

export const faultsUsage = "  zhinu faults <kb> <cell-dir> [--csv out.csv] [--full] [--context bringup|production|field]   fault library (FMEA) of a design";

export const fabUsage = `  zhinu fab jlc <board.kicad_pcb> [<out-dir>] [--keep-dnp] [--writer zhinu|kicad] [--json]   JLCPCB Gerber zip, BOM and CPL (add-on fab; --writer kicad needs kicad-cli)
  zhinu fab write <board.kicad_pcb | layout.jsonl | views/layout | layout.json> [<out-dir>] [--json]   Gerber X2 + Excellon drill (or GDS for an IC) from Zhinü's own writers`;

export const partsUsage = `  zhinu parts lookup <C-number | MPN | words> [--offline]   LCSC numbers, stock, JLC basic / extended
  zhinu parts jlc-list import <file.csv> | status | clear   the JLC parts list used for basic / extended, offline`;

export const featuresUsage = `  zhinu features list [<kb>]                     the core and the add-ons, which are on in this workspace (default: your workspace)
  zhinu features on|off <id> [<kb>] [--default]  turn an add-on on (with what it needs) or off (its data is kept); --default: your default for workspaces with no setting
  zhinu features on|off all [<kb>] [--default]   every add-on, including ones added later (D0138); from a source checkout that is already the default`;

export const peopleUsage = `  zhinu people                                   who may connect to this computer's Qixi: people, their devices, unused links (Q0058)
  zhinu people invite <name> [--as owner|editor|viewer] [--url https://…]   a one-time sign-in link, good for a day (default: editor)
  zhinu people remove <device-id> | cancel <link-id> | set <name> owner|editor|viewer | remove-person <name> [--yes: also the only owner]
  zhinu people sign-out <name>                   end everything they are signed in with: browsers, programs, unused links, accounts; they stay on the list
  zhinu people take-over <name>                  every chat under this name opens for the person who has it now, whoever wrote it
  zhinu people sign-in-with [google|github [off]]   a server's: let invited people sign in with Google or GitHub (Q0106); says what to do there and asks for the id and the secret
  zhinu people asking [on|off]                   a server's: who asks to join, and whether people without a link may ask (Q0110; off at first)
  zhinu people let-in <request-id> <name> [--as viewer|editor] | refuse <request-id>   answer one: yes under this name (default: viewer), or no
  zhinu people let-anyone-in viewer|editor --at-most <n> [--yes] | let-anyone-in off   a THROWAWAY server's: strangers with an account come in without a yes, for 24 hours or until n did; not on one with several knowledge bases (Q0110, Q0117)
  zhinu people unlink <account-id>               end signing in with that account, and sign out the browsers it signed in`;

export const cellUsage = [
  "  zhinu cell list  <kb>                            every cell by id and folder (Q0007: ids unique across the knowledge base)",
  "  zhinu cell table <kb> <cell>                     a cell's options and configs (SKUs, variants; <cell>/views/config/)",
  "  zhinu cell row   <kb> <cell> set '<json>' | remove <row>   add, replace or remove one config (row, basedOn, kind, models, …)",
  "  zhinu cell bom   <kb> <cell> [--row R]           the BOM as a row builds it (unfitted parts out)",
  "  zhinu cell move  <kb> <cell> <project> [--dry-run]   into another project; links by id keep working",
].join("\n");

export const evalUsage = `zhinu eval <model> [--provider anthropic|openai-compatible] [--base-url URL] [--case id] [--out file.md] [--json]
zhinu eval recorded      the recorded replies in fixtures/agent-evals/recorded (no model)
  Asks each question of fixtures/agent-evals/cases.json on a copy of the USB LED (fixtures/led) and checks the answer
  had a step card with the right number of steps, probes on real pins, and no probe places in the text.
  --out appends the dated rows to a Markdown table (the file you name). Claude Code isn't offered here:
  use --provider anthropic with the same model id.`;

export const chatUsage = `zhinu chat list <folder>
zhinu chat untangle <kb> <cell-folder> --cell <cell-id> [--apply]
  <folder>: a design's folder (projects/<project>/<cell>.cell/views/schematic; .../hardware before kbSchemaVersion 6), a cell's (projects/<project>/<cell>.cell), the knowledge base, or a chat/ folder.
  untangle: Niulang exchanges saved in a Zhinü design's chat before D0316 (asked in Niulang, or only niulang_* tools)
  are listed; with --apply they move into a new chat of the item (in the knowledge base's chat/, or before
  kbSchemaVersion 5 in <item folder>/mechanical/chat/), each changed file kept first as <file>.before-untangle-<time>.`;

/**
 * The commands written in cli.ts itself: they need only the core and the KiCad reader/writer. They are core, never
 * add-ons (features.test.ts), so cli.ts skips the add-on check for them and `board`.
 */
export const CLASSIC = new Set(["import", "nets", "netlist", "check", "log", "export"]);
