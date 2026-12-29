package app.qixi.bigbeehive;

/** What has to be kept secret on this phone (Vault), or in memory where there is no phone (checks/). */
interface Store {
    String get(String name);

    /** Name and value in turn; a null value takes the name away. All or none. */
    void put(String... pairs) throws Said;
}
