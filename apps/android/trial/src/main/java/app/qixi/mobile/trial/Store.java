package app.qixi.mobile.trial;

/** What the app keeps between starts: sealed by the phone (Vault), or in memory in the tests. */
interface Store {
    /** Null: nothing, or nothing that can be opened any more. */
    String get(String name);

    /** On the disk when it returns; null removes it. All or none of the pairs (name, value, name, value …). */
    void put(String... pairs) throws Said;
}
