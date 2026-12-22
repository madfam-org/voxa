/** How often a live connection asks again whether its person still reaches the board. */
export const DEFAULT_ACCESS_CHECK_MS = 60_000;

export function accessCheckMsFromEnv(
  raw: string | undefined = process.env.VOXA_WS_ACCESS_CHECK_MS,
): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_ACCESS_CHECK_MS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 100) {
    throw new Error(`VOXA_WS_ACCESS_CHECK_MS must be an integer >= 100, got "${raw}"`);
  }
  return value;
}

/**
 * Calls `end` once, the first time `stillAllowed` answers no. This is what
 * closes a connection held by another replica when there is no Redis to relay
 * the end of sharing. A check that fails (the database did not answer) changes
 * nothing and is asked again: a board on screen may be someone's voice.
 */
export function watchBoardAccess(
  stillAllowed: () => Promise<boolean>,
  end: () => void,
  intervalMs: number,
): () => void {
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  const check = async () => {
    const allowed = await stillAllowed().catch(() => true);
    if (allowed || stopped) return;
    stop();
    end();
  };
  const timer = setInterval(() => void check(), intervalMs);
  timer.unref();
  return stop;
}
