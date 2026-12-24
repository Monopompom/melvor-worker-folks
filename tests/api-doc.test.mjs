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

test('API.md names every field of a Folk view, and its links stay inside the page or the repo', () => {
  const view = folkView({ id: 'a', name: 'A', tier: 'Newbie', slot: 0, skillId: null, place: null, travel: 'idle', hp: null });
  assert.deepEqual(Object.keys(view).filter((k) => !doc.includes(`\`${k}\``)), []);
  const heads = new Set([...doc.matchAll(/^## (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/ /g, '-')));
  assert.deepEqual([...doc.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]).filter((a) => !heads.has(a)), []);
});
