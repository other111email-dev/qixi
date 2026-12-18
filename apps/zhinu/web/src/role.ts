/**
 * The role this page acts in (D0069). The session decides it from its local
 * config and reports it in `hello`; `?role=technician` asks for a lower one
 * (e.g. to see what a technician sees). The UI only hides what the role can't
 * do: the session refuses it anyway.
 */
import { type Capability, DEFAULT_ROLE, Role, roleAllows, type SessionClient } from "@zhinu/core";

// Read once: the page rewrites its address when the design changes.
const asked = Role.safeParse(new URLSearchParams(location.search).get("role"));

/** The role asked for in the page address, if any. */
export function requestedRole(): Role | undefined {
  return asked.success ? asked.data : undefined;
}

export function roleOf(client: Pick<SessionClient, "hello"> | undefined): Role {
  return client?.hello.role ?? requestedRole() ?? DEFAULT_ROLE;
}

export function can(client: Pick<SessionClient, "hello"> | undefined, cap: Capability): boolean {
  return roleAllows(roleOf(client), cap);
}
