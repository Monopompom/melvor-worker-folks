import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MILESTONES, visibleMilestones, milestoneState, reserveCapacityHours, promotionsUnlocked, apologyUnlocked,
  autoRestartUnlocked, autoRestockUnlocked, overtimeWageFactor, freeShiftSlots, levelWageDiscount, promotionCostRate, hiringXPForWork, hiringAbyssalXPForWork, ABYSSAL_XP_FACTOR, xpToastSplit,
  reserveRoom, capIncreaseModifications, capacityText, RESERVE_STEPS, firingSeveranceRate, firingSeverance, folkMarkShare,
  crewBonusMax, hiringPace, crewPace, workXPFactor, orderXPPerUnit, commissionXP, PACE_SLOWDOWN,
} from '../src/milestones.mjs';

const lang = JSON.parse(readFileSync(new URL('../languages/en.json', import.meta.url), 'utf8'));
/** The game's template: ${name} from vars. */
const t = (key, vars) => lang[key].replace(/\$\{(\w+)\}/g, (_, k) => vars[k]);

test('milestones are sorted by level and match the design table', () => {
  const levels = MILESTONES.map((m) => m.level);
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  assert.deepEqual(levels, [5, 8, 10, 12, 15, 18, 20, 22, 25, 30, 35, 40, 45, 45, 48, 50, 50, 55, 60, 60, 65, 70, 75, 80, 85, 90, 95, 99, 99, 100, 103, 106, 110, 114, 117, 120]);
  assert.equal(visibleMilestones(99).length, 29, 'nothing past 99 shows without Throne of the Herald');
  assert.equal(visibleMilestones(120).length, 36);
  MILESTONES.forEach((m) => assert.equal(typeof lang[`MOD_WF_MILESTONE_${m.key}`], 'string', m.key));
});

test('milestone state respects the level cap', () => {
  assert.equal(milestoneState(5, { level: 7, levelCap: 10 }), 'reached');
  assert.equal(milestoneState(10, { level: 7, levelCap: 10 }), 'next');
  assert.equal(milestoneState(20, { level: 7, levelCap: 10 }), 'capped');
});

test('reserve capacity steps', () => {
  assert.equal(reserveCapacityHours(4), 0);
  assert.equal(reserveCapacityHours(5), 24);
  assert.equal(reserveCapacityHours(35), 72);
  assert.equal(reserveCapacityHours(65), 168);
  assert.equal(reserveCapacityHours(99), 720);
});

test('capacityText: hours under a week, days from one; the same words as the milestone names', () => {
  assert.equal(capacityText(24, t), '24 h');
  assert.equal(capacityText(72, t), '72 h');
  assert.equal(capacityText(168, t), '7 days');
  assert.equal(capacityText(720, t), '30 days');
  // The guild tree's ×1.5: half days and hours get one decimal, whole ones none.
  assert.equal(capacityText(24 * 1.5, t), '36 h');
  assert.equal(capacityText(168 * 1.5, t), '10.5 days');
  assert.equal(capacityText(720 * 1.5, t), '45 days');
  assert.equal(capacityText(168 * 1.5, t, (v, d) => v.toFixed(d).replace('.', ',')), '10,5 days');
  // Every reserve step's milestone name ends with the same text the helper writes.
  for (const [level, hours] of RESERVE_STEPS) {
    const m = MILESTONES.find((x) => x.level === level);
    assert.ok(lang[`MOD_WF_MILESTONE_${m.key}`].endsWith(capacityText(hours, t)), `${m.key} says ${capacityText(hours, t)}`);
  }
});

test('feature gates by level', () => {
  assert.equal(promotionsUnlocked(9), false);
  assert.equal(promotionsUnlocked(10), true);
  assert.equal(apologyUnlocked(25), true);
  assert.equal(autoRestartUnlocked(54), false);
  assert.deepEqual([autoRestockUnlocked(74), autoRestockUnlocked(75)], [false, true]);
  assert.equal(overtimeWageFactor(84), 2);
  assert.equal(overtimeWageFactor(85), 1.5);
  assert.deepEqual([freeShiftSlots(98), freeShiftSlots(99), freeShiftSlots(110), freeShiftSlots(116), freeShiftSlots(117)], [0, 1, 2, 2, 3]);
  assert.deepEqual([levelWageDiscount(99), levelWageDiscount(100)], [0, 10]);
  assert.deepEqual([promotionCostRate(119), promotionCostRate(120)], [0.6, 0.5]);
  assert.deepEqual([folkMarkShare(49), folkMarkShare(50)], [0, 0.5]);
  assert.deepEqual([crewBonusMax(98), crewBonusMax(99)], [15, 20]);
});

test('firing severance: 10% of what the Folk cost, 5% from Hiring 45, nothing from 90, rounded up', () => {
  assert.deepEqual([firingSeveranceRate(1), firingSeveranceRate(44), firingSeveranceRate(45), firingSeveranceRate(89), firingSeveranceRate(90)], [0.1, 0.1, 0.05, 0.05, 0]);
  assert.equal(firingSeverance(10000, 1), 1000);
  assert.equal(firingSeverance(10001, 1), 1001);
  assert.equal(firingSeverance(10000, 45), 500);
  assert.equal(firingSeverance(10000, 90), 0);
  assert.equal(firingSeverance(null, 1), 0);
  assert.equal(firingSeverance(-50, 1), 0);
});

test('xpToastSplit carries fractions until a whole XP can be shown', () => {
  let s = xpToastSplit(0.5, 0);
  assert.deepEqual(s, { extra: 0, carry: 0.5 });
  s = xpToastSplit(0.5, s.carry);
  assert.deepEqual(s, { extra: 1, carry: 0 });
  s = xpToastSplit(2.75, 0.5); // engine toasts the 2; the 0.75 joins the carry
  assert.equal(s.extra, 1);
  assert.ok(Math.abs(s.carry - 0.25) < 1e-9);
  assert.deepEqual(xpToastSplit(0, 0.3), { extra: 0, carry: 0.3 });
  assert.deepEqual(xpToastSplit(3, 0), { extra: 0, carry: 0 });
});

test('Hiring XP is the tier rate for the time worked', () => {
  assert.equal(hiringXPForWork('Newbie', 3600000), 60);
  assert.equal(hiringXPForWork('Expert', 3600000), 600);
  assert.ok(Math.abs(hiringXPForWork('Middle', 3000) - 220 / 1200) < 1e-12, 'a 3 s action is 1/1200 of an hour');
  assert.equal(hiringXPForWork('Senior', 3600000, 200), 760, 'the rate setting scales it');
  assert.equal(hiringXPForWork('Junior', 3600000, 0), 0);
  assert.equal(hiringXPForWork('Junior', 0), 0);
  assert.equal(hiringXPForWork('Nobody', 3600000), 0);
});

test('reserve room', () => {
  assert.deepEqual(reserveRoom({ hours: 24, perHour: 1000, reserve: 4000 }), { capacity: 24000, room: 20000 });
  assert.deepEqual(reserveRoom({ hours: 0, perHour: 1000, reserve: 0 }), { capacity: 0, room: 0 });
  assert.deepEqual(reserveRoom({ hours: 24, perHour: 100, reserve: 5000 }), { capacity: 2400, room: 0 });
});

test('cap increase modifications only for loaded expansions', () => {
  assert.equal(capIncreaseModifications({}), undefined);
  const both = capIncreaseModifications({ hasAoD: true, hasTotH: true });
  assert.deepEqual(both.skillLevelCapIncreases.map((c) => c.id), [
    'melvorAoD:Pre99Dungeons', 'melvorAoD:ImpendingDarknessSet100', 'melvorTotH:Post99Dungeons', 'melvorTotH:ThroneOfTheHeraldSet120',
  ]);
  assert.equal(both.skillLevelCapIncreases[0].randomIncreases.add[0].skillID, 'worker_folks:Hiring');
  assert.deepEqual(both.skillLevelCapIncreases[1].setIncreases.add[0], { skillID: 'worker_folks:Hiring', value: 100 });
  assert.deepEqual(both.skillLevelCapIncreases[3].setIncreases.add[0], { skillID: 'worker_folks:Hiring', value: 120 });
  const aodOnly = capIncreaseModifications({ hasAoD: true }).skillLevelCapIncreases;
  assert.deepEqual(aodOnly.map((c) => c.id), ['melvorAoD:Pre99Dungeons', 'melvorAoD:ImpendingDarknessSet100']);
  const ita = capIncreaseModifications({ hasItA: true }).skillLevelCapIncreases;
  assert.deepEqual(ita.map((c) => c.id), ['melvorItA:TheAbyss', 'melvorItA:FinalDepthSetAbyssal60']);
  assert.deepEqual(ita[0].randomIncreases.add[0], { skillID: 'worker_folks:Hiring', increase: 15, maximum: 60 });
  assert.deepEqual(ita[1].setIncreases.add[0], { skillID: 'worker_folks:Hiring', value: 60 });
});

test('an hour on Abyssal work earns abyssal Hiring XP at ×40 the tier rate, at the same rate setting', () => {
  assert.equal(ABYSSAL_XP_FACTOR, 40);
  assert.equal(hiringAbyssalXPForWork('Expert', 3600000), 24000);
  assert.equal(hiringAbyssalXPForWork('Newbie', 3600000, 50), 1200);
  assert.equal(hiringAbyssalXPForWork('Expert', 0), 0);
});

test('the Hiring pace follows Fishing ÷ 6.5, and a full crew plus orders lands each level on it', () => {
  assert.equal(PACE_SLOWDOWN, 6.5);
  assert.equal(hiringPace(1), 3000 / 6.5);
  assert.equal(hiringPace(99), 118286 / 6.5);
  assert.equal(hiringPace(120), 261960 / 6.5);
  assert.equal(hiringPace(0), hiringPace(1), 'below 1 reads as 1');
  assert.equal(hiringPace(150), hiringPace(120), 'above 120 reads as 120');
  assert.deepEqual([crewPace(1), crewPace(20), crewPace(80), crewPace(120)], [120, 560, 9000, 9000]);
  for (let L = 2; L <= 120; L += 1) assert.ok(crewPace(L) >= crewPace(L - 1), `the crew pace never drops (${L})`);
  // The full crew's own work is 60% of the pace at every level.
  for (const L of [1, 30, 60, 99, 120]) assert.ok(Math.abs(crewPace(L) * workXPFactor(L) - 0.6 * hiringPace(L)) < 1e-9);
  assert.equal(orderXPPerUnit(99), 1.125 * hiringPace(99));
  assert.equal(commissionXP(16, 99), 2 * 0.267 * hiringPace(99));
  assert.equal(commissionXP(0, 99), 0);
});

test('a Folk\'s work XP: the tier rate times the curve factor at the level; abyssal XP keeps the tier rate', () => {
  assert.equal(hiringXPForWork('Expert', 3600000, 100, 99), 600 * workXPFactor(99));
  assert.equal(hiringXPForWork('Expert', 3600000, 200, 99), 1200 * workXPFactor(99));
  assert.equal(hiringXPForWork('Expert', 3600000), 600, 'no level: the tier rate alone');
  assert.equal(hiringAbyssalXPForWork('Expert', 3600000), 600 * ABYSSAL_XP_FACTOR);
});

test('the curve: a full crew that delivers every order reaches 99 around day 40 and 120 around day 140', () => {
  // The game's XP table.
  const XP = [0, 0];
  let acc = 0;
  for (let l = 1; l <= 120; l += 1) { acc += Math.floor(l + 300 * 2 ** (l / 7)); XP[l + 1] = Math.floor(acc / 4); }
  const crew = (l) => (l >= 80 ? 15 * 600 : l >= 60 ? 10 * 380 : l >= 40 ? 7 * 220 : l >= 20 ? 4 * 140 : 2 * 60);
  // Order units a day by board (slots × the sizes' mean units), commissions: 3 Folks, 9 blocks of 8 h a day.
  const units = (l) => (l < 8 ? 0 : l < 30 ? 2 : l < 70 ? 3 * 12 / 9 : l < 103 ? 4 * 16 / 10 : l < 114 ? 5 * 16 / 10 : 5 * 24 / 11);
  let xp = 0;
  let hours = 0;
  const day = {};
  while (xp < XP[120] && hours < 24 * 1000) {
    let l = 1;
    while (l < 120 && XP[l + 1] <= xp) l += 1;
    xp += crew(l) * workXPFactor(l) + (units(l) * orderXPPerUnit(l) + (l >= 30 ? commissionXP(72, l) : 0)) / 24;
    hours += 1;
    for (const m of [60, 99, 120]) if (day[m] === undefined && xp >= XP[m]) day[m] = hours / 24;
  }
  assert.ok(day[60] > 2 && day[60] < 6, `60 on day ${day[60]}`);
  assert.ok(day[99] > 33 && day[99] < 45, `99 on day ${day[99]}`);
  assert.ok(day[120] > 120 && day[120] < 160, `120 on day ${day[120]}`);
});
