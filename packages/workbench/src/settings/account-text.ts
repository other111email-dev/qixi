import { type AccessAccount, SERVICE_NAME } from "@zhinu/core";

/** "Google (mei@example.com)". */
export const accountText = (a: AccessAccount) => `${SERVICE_NAME[a.service]}${a.name ? ` (${a.name})` : ""}`;
