import type { IncomingMessage, ServerResponse } from 'node:http'
export function createAccountService(
  path: string,
  options?: { researchRoot?: string; archiveWorker?: boolean },
): {
  handle: (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>
  seed: (
    accounts: { id?: string; username: string; password: string; role?: string; kind?: string }[],
  ) => unknown
  close: () => void | Promise<void>
}
