import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelsOf, applyLabels, FIELDS } from '../src/labels-model.mjs';
import { bagPackage } from '../src/room-model.mjs';
import { heirloomPackage } from '../src/heirloom-model.mjs';
import { guildPackage } from '../src/commissions-model.mjs';
import { buildShopData } from '../src/shop-data.mjs';

test('labels: items, shop purchases and Township buildings, ids with the namespace', () => {
  const labels = labelsOf({
    items: [{ id: 'Bag', name: 'Tasche', customDescription: 'Mehr Platz' }, { id: 'Plain', name: 'Schlicht' }],
    shopPurchases: [{ id: 'Licence', customName: 'Lizenz', customDescription: 'Erlaubt' }],
    skillData: [
      { skillID: 'melvorD:Township', data: { buildings: [{ id: 'Hall', name: 'Gildenhalle' }] } },
      { skillID: 'melvorD:Summoning', data: { buildings: [{ id: 'Nope', name: 'x' }] } },
    ],
  });
  assert.deepEqual(labels, [
    { kind: 'item', id: 'worker_folks:Bag', name: 'Tasche', description: 'Mehr Platz' },
    { kind: 'item', id: 'worker_folks:Plain', name: 'Schlicht', description: undefined },
    { kind: 'purchase', id: 'worker_folks:Licence', name: 'Lizenz', description: 'Erlaubt' },
    { kind: 'building', id: 'worker_folks:Hall', name: 'Gildenhalle', description: undefined },
  ]);
});

test('labels: nothing from an empty or odd package, an id with its own namespace kept', () => {
  assert.deepEqual(labelsOf(undefined), []);
  assert.deepEqual(labelsOf({ items: [{ id: 'A' }, { name: 'no id' }] }), []);
  assert.equal(labelsOf({ items: [{ id: 'melvorD:Thing', name: 'T' }] })[0].id, 'melvorD:Thing');
});

test('applying labels writes the game fields and leaves a description alone when none is given', () => {
  const item = { _name: 'Bag', _customDescription: 'old' };
  const plain = { _name: 'Plain', _customDescription: 'kept' };
  const purchase = { _customName: 'Licence', _customDescription: 'old' };
  const hall = { _name: 'Hall' };
  const objects = { 'item:worker_folks:Bag': item, 'item:worker_folks:Plain': plain, 'purchase:worker_folks:Licence': purchase, 'building:worker_folks:Hall': hall };
  const labels = [
    { kind: 'item', id: 'worker_folks:Bag', name: 'Tasche', description: 'Mehr Platz' },
    { kind: 'item', id: 'worker_folks:Plain', name: 'Schlicht', description: undefined },
    { kind: 'purchase', id: 'worker_folks:Licence', name: 'Lizenz', description: 'Erlaubt' },
    { kind: 'building', id: 'worker_folks:Hall', name: 'Gildenhalle', description: undefined },
    { kind: 'item', id: 'worker_folks:Missing', name: 'x', description: undefined },
    { kind: 'unknown', id: 'worker_folks:Bag', name: 'x', description: undefined },
  ];
  assert.equal(applyLabels(labels, (kind, id) => objects[`${kind}:${id}`]), 4);
  assert.deepEqual(item, { _name: 'Tasche', _customDescription: 'Mehr Platz' });
  assert.deepEqual(plain, { _name: 'Schlicht', _customDescription: 'kept' });
  assert.deepEqual(purchase, { _customName: 'Lizenz', _customDescription: 'Erlaubt' });
  assert.deepEqual(hall, { _name: 'Gildenhalle' });
  assert.deepEqual(Object.keys(FIELDS), ['item', 'purchase', 'building']);
});

test('the mod\'s own packages give a label for every named thing, in the language the text function returns', () => {
  const bags = labelsOf(bagPackage({ hasFull: true }, (id) => ({ name: `N:${id}`, description: `D:${id}` })));
  assert.ok(bags.length > 0 && bags.every((l) => l.kind === 'item' && l.name.startsWith('N:') && l.description.startsWith('D:')));
  const heirlooms = labelsOf(heirloomPackage((id) => ({ name: `N:${id}`, description: `D:${id}` })));
  assert.equal(heirlooms.length, 6);
  const guild = labelsOf(guildPackage({ charter: 'C', charterDesc: 'CD', hall: 'H', freedom: 'F', freedomDesc: 'FD', square: 'S' }));
  assert.deepEqual(guild.map((l) => `${l.kind}:${l.name}`), ['item:C', 'item:F', 'building:H', 'building:S']);
  const shop = labelsOf(buildShopData({ hasTotH: true, hasAoD: true, hasItA: true }, (key) => `T:${key}`));
  assert.ok(shop.length > 0 && shop.every((l) => l.kind === 'purchase' && l.name.startsWith('T:')));
});
