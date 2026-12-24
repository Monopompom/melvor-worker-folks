import test from 'node:test';
import assert from 'node:assert/strict';
import { namePattern, namesToKeep, splitNames } from '../src/skill-names.mjs';

const pattern = namePattern(['Magic', 'Alt. Magic', 'Woodcutting', 'Fishing']);

test('skill names: every whole-word name is split out, after a test() call too (build .62 bug)', () => {
  const text = 'Nothing to show: nothing in the bank helps Woodcutting in this slot.';
  assert.equal(pattern.test(text), true); // leaves lastIndex past the match, as the DOM pass does
  assert.deepEqual(splitNames(text, pattern), ['Nothing to show: nothing in the bank helps ', { name: 'Woodcutting' }, ' in this slot.']);
});

test('skill names: several names, longest first, not inside other words', () => {
  assert.deepEqual(splitNames('Fishing and Alt. Magic, not Magical or Woodcuttings.', pattern),
    [{ name: 'Fishing' }, ' and ', { name: 'Alt. Magic' }, ', not Magical or Woodcuttings.']);
});

test('skill names: a name inside a Folk\'s own name is part of that name, elsewhere it still counts', () => {
  const keep = namesToKeep(['Magic Cora', 'Cora Fishing', 'Fishing', 'Ada', undefined, 'Magic Cora'], pattern);
  assert.deepEqual(keep, ['Magic Cora', 'Cora Fishing'], 'a name that is only the skill\'s stays the skill');
  assert.deepEqual(splitNames('Magic Cora learns Magic · Cora Fishing', pattern, keep), ['Magic Cora learns ', { name: 'Magic' }, ' · Cora Fishing']);
  assert.deepEqual(splitNames('Magic Cora, Magic Cora', pattern, keep), ['Magic Cora, Magic Cora']);
  assert.deepEqual(namesToKeep(['Magic Cora'], null), []);
});

test('skill names: no names, no pattern', () => {
  assert.deepEqual(splitNames('Plain text.', pattern), ['Plain text.']);
  assert.equal(namePattern([]), null);
  assert.deepEqual(splitNames('Anything', null), ['Anything']);
});

test('skill names: Chinese names count only where set apart by a zero-width space, never inside an item name', () => {
  const zh = namePattern(['魔法', '生活类魔法', '伐木']);
  assert.deepEqual(splitNames('前往\u200b伐木\u200b页面', zh), ['前往\u200b', { name: '伐木' }, '\u200b页面']);
  assert.deepEqual(splitNames('一瓶魔法药水', zh), ['一瓶魔法药水']);
});

const N = ' ';

test('title ties: coordinates, articles, the last two words', async () => {
  const { tieTitle, tieCoords, tieArticles, tieLast, tieLabel } = await import('../src/skill-names.mjs');
  assert.equal(tieCoords('Water (2, 8) and (-3, 12)'), `Water (2,${N}8) and (-3,${N}12)`);
  assert.equal(tieArticles('Fire Ada the Punctual?'), `Fire Ada the${N}Punctual?`);
  assert.equal(tieArticles('A Folk and an Expert'), `A${N}Folk and an${N}Expert`);
  assert.equal(tieArticles('Theatre and Anvil'), 'Theatre and Anvil');
  assert.equal(tieLast(' to Journeyman?'), ` to${N}Journeyman?`);
  assert.equal(tieLast('Tips'), 'Tips');
  assert.equal(tieLast(' gear'), ' gear');
  assert.equal(tieLabel('Keep in stock · '), `Keep${N}in${N}stock${N}· `);
  assert.equal(tieLabel(`Keep in stock${N}· `), `Keep${N}in${N}stock${N}· `, 'the texts keep the dot with its word already');
  assert.equal(tieLabel('Fire Ada?'), 'Fire Ada?');
  assert.equal(tieTitle('Promote Ysolde the Second Breakfast to Journeyman?'), `Promote Ysolde the${N}Second Breakfast to${N}Journeyman?`);
  assert.equal(tieTitle('Worker Folks: Hiring is switched off'), `Worker Folks: Hiring is switched${N}off`);
});

test('title name: escaped and marked for the title pass', async () => {
  const { titleName, TITLE_NAME } = await import('../src/skill-names.mjs');
  assert.equal(titleName('Ada <the> "Punctual" & co'), `<span class="${TITLE_NAME}">Ada &lt;the&gt; &quot;Punctual&quot; &amp; co</span>`);
});
