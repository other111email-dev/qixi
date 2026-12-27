/** Whether this page was opened on the computer that Qixi runs on (by its own address), not from another device. */
export const onQixisComputer = (): boolean => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
