import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { forgetPendingInvite, shareUrl, takePendingInvite, tokenFromFragment } from './board-sharing';

const TOKEN = 'a'.repeat(43);

function fakeWindow(hash: string) {
  const store = new Map<string, string>();
  const seen: string[] = [];
  const win = {
    location: { hash, pathname: '/en/join', search: '' },
    history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => seen.push(url) },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  } as unknown as Window;
  return { win, store, seen };
}

describe('share links', () => {
  it('keeps the secret in the fragment, which browsers never send', () => {
    const url = new URL(shareUrl('https://app.example', '/en', TOKEN));
    assert.equal(url.pathname, '/en/join');
    assert.equal(url.search, '');
    assert.equal(tokenFromFragment(url.hash), TOKEN);
    assert.equal(shareUrl('https://app.example', '', TOKEN), `https://app.example/join#${TOKEN}`);
  });

  it('takes the secret out of the address bar and keeps it for this tab while the person signs in', () => {
    const first = fakeWindow(`#${TOKEN}`);
    assert.equal(takePendingInvite(first.win), TOKEN);
    assert.deepEqual(first.seen, ['/en/join']);

    (first.win.location as { hash: string }).hash = '';
    assert.equal(takePendingInvite(first.win), TOKEN);
    forgetPendingInvite(first.win);
    assert.equal(takePendingInvite(first.win), null);
  });

  it('a damaged link opens nothing, not even a link this tab opened before', () => {
    const tab = fakeWindow(`#${TOKEN}`);
    takePendingInvite(tab.win);
    (tab.win.location as { hash: string }).hash = `#${TOKEN.slice(0, 30)}`;
    assert.equal(takePendingInvite(tab.win), null);
  });

  it('ignores anything that is not a link secret', () => {
    for (const hash of ['', '#', '#x', `#${TOKEN}!`, `#${TOKEN}a`]) {
      assert.equal(takePendingInvite(fakeWindow(hash).win), null, hash);
    }
  });
});
