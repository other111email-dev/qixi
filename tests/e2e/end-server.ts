import type { ChildProcess } from "node:child_process";

/**
 * End a server a spec started, and wait until it has: `kill()` only asks. Until it is gone it holds its port, and the
 * next spec that uses the same one can't start (batch 46 item 1: b43-s3 after b43-s1 on GitHub, EADDRINUSE).
 */
export async function endServer(server: ChildProcess | undefined): Promise<void> {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  await new Promise<void>((ok) => {
    server.once("exit", () => ok());
    server.kill();
  });
}
