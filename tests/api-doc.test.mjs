import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, folkView, API_VERSION } from '../src/api.mjs';
import { EVENT_NAMES } from '../src/events.mjs';
import * as model from '../src/folk.mjs';

const doc = readFileSync(new URL('../API.md', import.meta.url), 'utf8');

test('API.md names every call, every event and the version', () => {
  const api = createApi({ getHiring: () => undefined, model });
  const calls = Object.keys(api).filter((k) => typeof api[k] === 'function');
  assert.deepEqual(calls.filter((k) => !new RegExp(`\`${k}\\(`).test(doc)), [], 'calls missing');
  assert.deepEqual(EVENT_NAMES.filter((k) => !doc.includes(`\`${k}\``)), [], 'events missing');
  assert.ok(doc.includes(`**API version: ${API_VERSION}**`));
  assert.ok(doc.includes(`\n| ${API_VERSION} |`), 'the version history has the newest version');
});

test('API.md lists no call or event the API does not have', () => {
  const api = createApi({ getHiring: () => undefined, model });
  // The first cells of the tables headed "Call".
  const cells = [...doc.matchAll(/^\| Call \|.*\n\|[-|]+\n((?:\|.*\n)+)/gm)].flatMap((m) => m[1].split('\n').map((l) => l.split(' |')[0]));
  const calls = cells.flatMap((c) => [...c.matchAll(/`(\w+)\(/g)].map((m) => m[1]));
  assert.ok(calls.length > 40, `${calls.length} calls read`);
  assert.deepEqual([...new Set(calls)].filter((k) => typeof api[k] !== 'function'), []);
  const events = doc.slice(doc.indexOf('\n## Events'), doc.indexOf('\n## ', doc.indexOf('\n## Events') + 4));
  const named = [...events.matchAll(/^\| (`[^|]+?) \|/gm)].flatMap((m) => [...m[1].matchAll(/`(\w+)`/g)].map((x) => x[1]));
  assert.ok(named.length > 15, `${named.length} events read`);
  assert.deepEqual(named.filter((k) => !EVENT_NAMES.includes(k)), []);
});

test('API.md names every field of a Folk view, and its links stay inside the page or the repo', () => {
  const view = folkView({ id: 'a', name: 'A', tier: 'Newbie', slot: 0, skillId: null, place: null, travel: 'idle', hp: null });
  assert.deepEqual(Object.keys(view).filter((k) => !doc.includes(`\`${k}\``)), []);
  const heads = new Set([...doc.matchAll(/^## (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/ /g, '-')));
  assert.deepEqual([...doc.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]).filter((a) => !heads.has(a)), []);
});
