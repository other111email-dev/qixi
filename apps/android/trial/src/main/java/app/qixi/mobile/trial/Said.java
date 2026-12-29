package app.qixi.mobile.trial;

/** Something went wrong, in words for the person. Never holds a token, a key or somebody else's text. */
final class Said extends Exception {
    /** What it was, for the program: a code of OpenAI's, or null. */
    final String code;
    final int status;

    Said(String words) {
        this(words, null, 0);
    }

    Said(String words, String code, int status) {
        super(words);
        this.code = code;
        this.status = status;
    }
}
