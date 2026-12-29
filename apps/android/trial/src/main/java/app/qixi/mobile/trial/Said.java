package app.qixi.mobile.trial;

/** Something went wrong, in words for the person. Never holds a token or a key. */
final class Said extends Exception {
    /** What it was, for the program: a code of OpenAI's, or null. */
    final String code;
    final int status;
    /** What OpenAI's sign-in said about it, cleaned (SignIn.plain); null: nothing. */
    final String more;

    Said(String words) {
        this(words, null, 0);
    }

    Said(String words, String code, int status) {
        this(words, code, status, null);
    }

    Said(String words, String code, int status, String more) {
        super(words);
        this.more = more;
        this.code = code;
        this.status = status;
    }
}
