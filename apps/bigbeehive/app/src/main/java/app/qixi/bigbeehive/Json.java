package app.qixi.bigbeehive;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * JSON, read and written. Not Android's org.json: its errors repeat the text they are about, which here can be somebody's message, and
 * this one also runs on a computer without Android, where the tests are.
 */
final class Json {
    /** An object. What isn't there, or is of another kind, is null or empty. */
    static final class Obj extends LinkedHashMap<String, Object> {
        Obj with(String k, Object v) {
            put(k, v);
            return this;
        }

        String str(String k) {
            Object v = get(k);
            return v instanceof String && !((String) v).isEmpty() ? (String) v : null;
        }

        String str(String k, String other) {
            String v = str(k);
            return v == null ? other : v;
        }

        Obj obj(String k) {
            Object v = get(k);
            return v instanceof Obj ? (Obj) v : new Obj();
        }

        List<Obj> objs(String k) {
            List<Obj> all = new ArrayList<>();
            Object v = get(k);
            if (v instanceof List) for (Object x : (List<?>) v) if (x instanceof Obj) all.add((Obj) x);
            return all;
        }

        long num(String k, long other) {
            Object v = get(k);
            return v instanceof Number ? ((Number) v).longValue() : other;
        }
    }

    /** Says only where. */
    static final class Bad extends Exception {
        Bad(int at) {
            super("not JSON at " + at);
        }
    }

    private static final int DEEP = 200;
    private final String s;
    private int at;

    private Json(String s) {
        this.s = s;
    }

    static Object read(String text) throws Bad {
        Json j = new Json(text);
        Object v = j.value(0);
        j.space();
        if (j.at != text.length()) throw new Bad(j.at);
        return v;
    }

    /** An object, also when it is none or no JSON: then empty. */
    static Obj obj(String text) {
        try {
            Object v = read(text);
            return v instanceof Obj ? (Obj) v : new Obj();
        } catch (Bad e) {
            return new Obj();
        }
    }

    static List<Object> list(Object... all) {
        List<Object> l = new ArrayList<>();
        for (Object x : all) l.add(x);
        return l;
    }

    private void space() {
        while (at < s.length() && " \t\r\n".indexOf(s.charAt(at)) >= 0) at++;
    }

    private char next() throws Bad {
        if (at >= s.length()) throw new Bad(at);
        return s.charAt(at++);
    }

    private Object value(int deep) throws Bad {
        if (deep > DEEP) throw new Bad(at);
        space();
        char c = next();
        if (c == '{') {
            Obj o = new Obj();
            space();
            if (at < s.length() && s.charAt(at) == '}') {
                at++;
                return o;
            }
            for (;;) {
                space();
                if (next() != '"') throw new Bad(at);
                String k = string();
                space();
                if (next() != ':') throw new Bad(at);
                o.put(k, value(deep + 1));
                space();
                char e = next();
                if (e == '}') return o;
                if (e != ',') throw new Bad(at);
            }
        }
        if (c == '[') {
            List<Object> l = new ArrayList<>();
            space();
            if (at < s.length() && s.charAt(at) == ']') {
                at++;
                return l;
            }
            for (;;) {
                l.add(value(deep + 1));
                space();
                char e = next();
                if (e == ']') return l;
                if (e != ',') throw new Bad(at);
            }
        }
        if (c == '"') return string();
        at--;
        if (word("true")) return true;
        if (word("false")) return false;
        if (word("null")) return null;
        int from = at;
        while (at < s.length() && "+-.eE0123456789".indexOf(s.charAt(at)) >= 0) at++;
        String n = s.substring(from, at);
        try {
            if (n.matches("-?[0-9]{1,18}")) return Long.parseLong(n);
            return Double.parseDouble(n);
        } catch (NumberFormatException e) {
            throw new Bad(from);
        }
    }

    private boolean word(String w) {
        if (!s.startsWith(w, at)) return false;
        at += w.length();
        return true;
    }

    private String string() throws Bad {
        StringBuilder b = new StringBuilder();
        for (;;) {
            char c = next();
            if (c == '"') return b.toString();
            if (c != '\\') {
                b.append(c);
                continue;
            }
            c = next();
            int i = "bfnrt".indexOf(c);
            if (i >= 0) b.append("\b\f\n\r\t".charAt(i));
            else if (c == 'u') {
                if (at + 4 > s.length() || !s.substring(at, at + 4).matches("[0-9a-fA-F]{4}")) throw new Bad(at);
                b.append((char) Integer.parseInt(s.substring(at, at + 4), 16));
                at += 4;
            } else if (c == '"' || c == '\\' || c == '/') b.append(c);
            else throw new Bad(at);
        }
    }

    static String write(Object v) {
        StringBuilder b = new StringBuilder();
        write(v, b);
        return b.toString();
    }

    private static void write(Object v, StringBuilder b) {
        if (v instanceof Map) {
            b.append('{');
            boolean more = false;
            for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) {
                if (more) b.append(',');
                more = true;
                write(String.valueOf(e.getKey()), b);
                b.append(':');
                write(e.getValue(), b);
            }
            b.append('}');
        } else if (v instanceof List) {
            b.append('[');
            boolean more = false;
            for (Object x : (List<?>) v) {
                if (more) b.append(',');
                more = true;
                write(x, b);
            }
            b.append(']');
        } else if (v instanceof String) {
            b.append('"');
            String t = (String) v;
            for (int i = 0; i < t.length(); i++) {
                char c = t.charAt(i);
                if (c == '"' || c == '\\') b.append('\\').append(c);
                else if (c == '\n') b.append("\\n");
                // Half of a pair (a text cut in its middle) isn't UTF-8: written as its number.
                else if (c < 32 || c == 127 || Character.isSurrogate(c)) b.append(String.format(java.util.Locale.ROOT, "\\u%04x", (int) c));
                else b.append(c);
            }
            b.append('"');
        } else b.append(v instanceof Double && (((Double) v).isNaN() || ((Double) v).isInfinite()) ? "null" : String.valueOf(v));
    }
}
