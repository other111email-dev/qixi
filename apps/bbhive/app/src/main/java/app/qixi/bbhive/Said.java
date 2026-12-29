package app.qixi.bbhive;

/** What went wrong, in words for the person. */
final class Said extends Exception {
    /** The place doesn't take this phone's connection any more: connecting again helps, trying again doesn't. */
    final boolean over;
    /** What was sent may be there or not. */
    final boolean unsure;

    Said(String words) {
        this(words, false);
    }

    Said(String words, boolean over) {
        this(words, over, false);
    }

    Said(String words, boolean over, boolean unsure) {
        super(words, null, false, false);
        this.over = over;
        this.unsure = unsure;
    }
}
