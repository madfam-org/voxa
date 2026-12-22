import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { accessCheckMsFromEnv, DEFAULT_ACCESS_CHECK_MS, watchBoardAccess } from './access-watch.js';

describe('watching access to an open board', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setInterval'] }));
  afterEach(() => mock.timers.reset());

  /** Lets the pending check settle (its promises run between ticks). */
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const tick = async (times = 1) => {
    for (let i = 0; i < times; i += 1) {
      mock.timers.tick(1000);
      await settle();
    }
  };

  it('ends the connection once, the first time the answer is no', async () => {
    const answers = [true, true, false, false];
    let asked = 0;
    let ended = 0;
    watchBoardAccess(async () => answers[asked++] ?? false, () => (ended += 1), 1000);
    await tick(2);
    assert.equal(ended, 0);
    await tick(3);
    assert.deepEqual([asked, ended], [3, 1]);
  });

  it('keeps the connection when the check itself fails', async () => {
    let asked = 0;
    let ended = 0;
    watchBoardAccess(
      async () => {
        asked += 1;
        throw new Error('database unavailable');
      },
      () => (ended += 1),
      1000,
    );
    await tick(3);
    assert.deepEqual([asked, ended], [3, 0]);
  });

  it('does nothing after the connection closed, even with a check under way', async () => {
    let answer: (allowed: boolean) => void = () => undefined;
    let ended = 0;
    const stop = watchBoardAccess(() => new Promise((resolve) => (answer = resolve)), () => (ended += 1), 1000);
    mock.timers.tick(1000);
    stop();
    answer(false);
    await settle();
    await tick(2);
    assert.equal(ended, 0);
  });

  it('reads its interval from the environment and refuses nonsense', () => {
    assert.equal(accessCheckMsFromEnv(''), DEFAULT_ACCESS_CHECK_MS);
    assert.equal(accessCheckMsFromEnv('5000'), 5000);
    for (const raw of ['0', '99', '1.5', 'soon']) assert.throws(() => accessCheckMsFromEnv(raw), /VOXA_WS_ACCESS_CHECK_MS/);
  });
});
