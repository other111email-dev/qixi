package app.qixi.bigbeehive;

/** What went wrong, in words for the person. */
final class Said extends Exception {
    /** The place doesn't take this phone's connection any more: connecting again helps, trying again doesn't. */
    final boolean over;

    Said(String words) {
        this(words, false);
    }

    Said(String words, boolean over) {
        super(words, null, false, false);
        this.over = over;
    }
}
