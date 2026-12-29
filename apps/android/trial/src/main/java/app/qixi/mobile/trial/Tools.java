package app.qixi.mobile.trial;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Which of Qixi's tools the model is given: as in Qixi's own chat (Q0091, packages/agent/src/tool-search.ts) a small set that
 * stays the same during a conversation, find_tools for the others, and call_tool to run what that loaded. One that isn't loaded
 * isn't run: its description says when to ask the person first. The search here is simpler: the words of names and descriptions.
 */
final class Tools {
    static final String FIND = "find_tools", CALL = "call_tool";
    private static final Set<String> ALWAYS = new HashSet<>(Arrays.asList("list_cells", "open_cell", "cell_summary", "get_part", "get_net", "get_selection", "highlight",
        "create_cell", "search_parts", "place_part", "connect", "add_label", "add_power", "set_field", "check_cell", "rooms_read", "rooms_write"));
    /** The app says the model itself. The others would let the model say what the person decided, or change Qixi's own settings (Manual to Auto): the person does that in the Qixi window. */
    private static final Set<String> NOT = new HashSet<>(Arrays.asList("say_model", "decide_proposal", "decide_placement", "record_verdict", "set_preference"));
    private static final int BY_NAME = 15, BY_WORDS = 5;

    private List<Json.Obj> all = new ArrayList<>();
    private final Set<String> loaded = new HashSet<>();
    private List<Object> sent;
    private String names = "";

    void reset() {
        loaded.clear();
        sent = null;
    }

    /** Before each message: what the server has now. What was sent stays as it was. */
    void have(List<Json.Obj> tools) {
        all = new ArrayList<>();
        for (Json.Obj t : tools) if (t.str("name") != null && !NOT.contains(t.str("name"))) all.add(t);
        if (sent != null || all.isEmpty()) return;
        sent = new ArrayList<>();
        List<String> rest = new ArrayList<>();
        for (Json.Obj t : all) {
            if (ALWAYS.contains(t.str("name"))) sent.add(wire(t.str("name"), t.str("description", ""), t.obj("inputSchema")));
            else rest.add(t.str("name"));
        }
        names = String.join(", ", rest);
        Json.Obj text = new Json.Obj().with("type", "string");
        sent.add(wire(FIND, "Loads more of your tools. You have many; only the ones defined here are loaded, the others are named in your instructions. Before a step that needs one, load it: names for all that the job will need, in one call, or query (plain words) when no name fits. The answer gives their descriptions and arguments; run them with " + CALL + ". Never say that something can't be done before looking here.",
            new Json.Obj().with("type", "object").with("properties", new Json.Obj().with("names", new Json.Obj().with("type", "array").with("items", text)).with("query", text))));
        sent.add(wire(CALL, "Runs a tool that " + FIND + " loaded.",
            new Json.Obj().with("type", "object").with("properties", new Json.Obj().with("name", text).with("arguments", new Json.Obj().with("type", "object"))).with("required", Json.list("name", "arguments"))));
    }

    private static Json.Obj wire(String name, String description, Json.Obj schema) {
        return new Json.Obj().with("type", "function").with("name", name).with("description", description).with("parameters", schema).with("strict", false);
    }

    /** As OpenAI's preview takes functions: in a namespace. */
    List<Object> forModel() {
        return Json.list(new Json.Obj().with("type", "namespace").with("name", "qixi").with("description", "Look at and change what is in the person's Qixi.").with("tools", sent));
    }

    String names() {
        return names;
    }

    /** A name as the server knows it: models put the namespace before it at times. */
    static String own(String name) {
        return name.replaceFirst("^qixi(?:\\.|__|/)", "");
    }

    private Json.Obj find(String name) {
        for (Json.Obj t : all) if (t.str("name").equals(name)) return t;
        return null;
    }

    /** Null: it may run. Else what to tell the model. */
    String refuse(String name) {
        if (find(name) == null) return "Error: there is no tool named " + name + ". It wasn't run. " + FIND + " finds the ones there are.";
        if (!ALWAYS.contains(name) && !loaded.contains(name)) return "Error: " + name + " isn't loaded, so it wasn't run. Load it with " + FIND + " (names: [\"" + name + "\"]), read its description, then call it.";
        return null;
    }

    String find(Json.Obj args) {
        Set<Json.Obj> found = new java.util.LinkedHashSet<>();
        StringBuilder say = new StringBuilder();
        Object asked = args.get("names");
        if (asked instanceof List) {
            for (Object n : ((List<?>) asked).subList(0, Math.min(BY_NAME, ((List<?>) asked).size()))) {
                Json.Obj t = find(own(String.valueOf(n)));
                if (t != null) found.add(t);
                else say.append("There is no tool named ").append(n).append(". ");
            }
        }
        if (args.str("query") != null) found.addAll(search(args.str("query")));
        if (found.isEmpty()) return say + "Nothing was loaded: say names from the list in your instructions, or a query in other words.";
        for (Json.Obj t : found) {
            loaded.add(t.str("name"));
            say.append("\n\n## ").append(t.str("name")).append('\n').append(t.str("description", "")).append("\nArguments (JSON Schema): ").append(Json.write(t.obj("inputSchema")));
        }
        return "Loaded: " + say.toString().trim();
    }

    private static List<String> words(String s) {
        List<String> all = new ArrayList<>();
        for (String w : s.toLowerCase(java.util.Locale.ROOT).split("[^\\p{L}\\p{N}]+")) {
            if (w.length() < 3 || "the and for with from this that what which".contains(w)) continue;
            all.add(w.length() > 4 && w.endsWith("s") ? w.substring(0, w.length() - 1) : w);
        }
        return all;
    }

    private List<Json.Obj> search(String query) {
        Set<String> want = new HashSet<>(words(query));
        List<Json.Obj> hits = new ArrayList<>();
        java.util.Map<Json.Obj, Double> score = new java.util.IdentityHashMap<>();
        java.util.Map<String, Integer> having = new java.util.HashMap<>();
        for (String w : want) for (Json.Obj t : all) if (text(t).contains(w)) having.merge(w, 1, Integer::sum);
        for (Json.Obj t : all) {
            double s = 0;
            List<String> name = words(t.str("name").replace('_', ' '));
            String text = text(t);
            for (String w : want) {
                double worth = Math.log(1 + all.size() / (double) having.getOrDefault(w, all.size()));
                if (name.contains(w)) s += worth * (3 + 3.0 / name.size());
                if (text.contains(w)) s += worth;
            }
            if (s == 0) continue;
            score.put(t, s);
            hits.add(t);
        }
        hits.sort((a, b) -> Double.compare(score.get(b), score.get(a)));
        return hits.subList(0, Math.min(BY_WORDS, hits.size()));
    }

    private static String text(Json.Obj t) {
        return (t.str("name") + " " + t.str("description", "")).toLowerCase(java.util.Locale.ROOT);
    }
}
