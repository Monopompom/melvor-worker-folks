# Worker Folks API

Worker Folks: Hiring lets other Melvor Idle mods read its crew, listen to what the Folks do, refuse things with a reason
the player sees, and add their own jobs, traits and questions. This page lists every call and event.

- **API version: 18**, in `mod.api.worker_folks.version`. It goes up when something changes that a caller must know about.
  It is not the mod's own version.
- The code behind it is [`src/api.mjs`](src/api.mjs) and [`src/events.mjs`](src/events.mjs).
- Questions, or something missing? Open an issue on GitHub.

**Contents:** [Quick start](#quick-start) · [When to call](#when-to-call) · [Conventions](#conventions) ·
[The Folk view](#the-folk-view) · [Crew](#crew) · [Skills and assigning](#skills-and-assigning) ·
[Guards](#guards) · [Jobs](#jobs) · [Traits](#traits) · [Moments](#moments) · [Hiring](#hiring) ·
[Health and death](#health-and-death) · [Places and travel](#places-and-travel) · [Rooms and the haul](#rooms-and-the-haul) ·
[Depots](#depots) · [Supply lines](#supply-lines) · [Carriers](#carriers) · [Backups](#backups) · [Events](#events) ·
[Version history](#version-history)

## Quick start

```js
// setup.mjs of your mod
export function setup(ctx) {
  ctx.onCharacterLoaded(() => {
    const folks = mod.api.worker_folks;
    if (folks === undefined || folks.version < 18) return; // not installed, switched off, or too old

    // Read the crew.
    for (const f of folks.folks()) console.log(f.name, f.tier, f.status, f.skillId);

    // Listen.
    folks.on('folkMade', ({ folk, item, quantity }) => console.log(`${folk.name} made ${quantity} ${item.name}`));

    // Refuse something, with the reason shown on Worker Folks' own buttons.
    folks.registerGuard('staff', ({ action }) => (action === 'fire' ? { reason: 'Nobody is fired on a holiday.' } : undefined));
  });
}
```

Always check that `mod.api.worker_folks` exists. It is missing when Worker Folks isn't installed, and when it switched
itself off beside a mod it can't run with (Multitasking).

Ask for the lowest version that has what you use (each call below names the version it came with), not for the newest.

## When to call

| When | What is safe |
|---|---|
| `setup` | Nothing. Worker Folks may load after your mod. |
| `onModsLoaded` | `on`, `registerGuard`, `registerTrait`, `registerLocationText`, `registerBankAccess`, `registerLinkReach`, `registerRouteShare`. |
| `onCharacterLoaded` | Everything. Register jobs, moments, depots and the death keeper here: it runs before offline progress. |

Registrations are not saved: make them again on every load. Every `register…` call returns a function that removes what it
registered, except `registerDepot`, whose pair is `dropDepot`.

## Conventions

- **Copies, not records.** Folks, rooms, depots and places come back as frozen copies. To change something, use a call.
- **Unknown ids don't throw.** They answer `undefined`, `false`, or `{ ok: false, … }`, as each call says. A definition
  that is malformed does throw, so you see it while building.
- **Ids** are the game's: skills `melvorD:Fishing`, items `melvorD:Raw_Shrimp`, currencies `melvorD:GP`. Ids you make up
  are `yourNamespace:Name`, letters, digits and `_` only. Folk ids are opaque strings.
- **Time** is in milliseconds of game time.
- **`offline: true`** in an event or a call means it happens during offline progress. Don't show notifications then.
- **Texts** you hand over are finished strings in the player's language. Where a function is allowed, it is called when the
  text is shown, so it follows a language change.
- **Your errors stay yours.** A listener, guard or job that throws is logged to the console and skipped. A guard that throws
  allows.

## The Folk view

What every call and event hands you for a Folk:

| Field | Meaning |
|---|---|
| `id`, `name` | Its id, and the name shown (a nickname if the player gave one) |
| `tier` | `'Newbie'`, `'Junior'`, `'Middle'`, `'Senior'`, `'Expert'`: in the game Trainee, Apprentice, Journeyman, Master, Foreman |
| `slot` | Its place in the crew, from 0 |
| `skillId` | The skill it holds, or `null` |
| `job` | The id of its job, or `null` (v11). A Folk holds a skill or a job, never both |
| `supplies` | The id of the Folk it supplies, or `null` (v11) |
| `status` | `'idle'`, `'working'`, `'overtime'`, `'debt'` (owed wages, still in its grace time), `'strike'`, `'cooldown'` (after a strike) |
| `place` | `{ q, r }`, with `m: 'abyss'` on Voyage's Abyss map (v17), or `null` |
| `travel` | `'idle'`, `'with'` (along with the player), `'walking'` (v4) |
| `hp`, `maxHp` | `hp` is `null` at full health |
| `portrait` | URL of its picture. It may be a `blob:` URL: don't save it |
| `traits` | Ids of the traits it holds |
| `mastery` | Its Hiring mastery level, 1 to 99 (v10) |

A Folk has no skill levels of its own: it works every skill at the player's level.

Guards and the location text get a lighter view: `maxHp`, `portrait` and `mastery` are `undefined` there. In events,
`status`, `maxHp`, `mastery` and `portrait` are looked up when you first read them, so read them inside the listener.

## Crew

| Call | Answer |
|---|---|
| `folks()` | Every Folk, by slot |
| `folkById(id)` | One Folk, or `undefined` |
| `elders()` | The Guild Elders, retired Foremen, in the order they retired (v16): `{ id, name, skillId, path, chair, portrait }`. `chair` is `true` for the one holding its skill's chair. Elders are not crew and never appear in `folks()` |
| `rules()` | The hiring rules as numbers (v7), below |
| `refresh()` | Draws the guarded buttons and the Shop's lines again. Call it when a guard's answer may have changed |

`rules()` holds, with every list Trainee first:

- Promotion: `promotionLevel`, `masteryGates`, `promotionCostRate`; Shift Slots: `slotCaps`.
- By tier: `hireBase`, `wages` (GP an hour), `produceRates` (percent), `hiringXPPerHour`, `qualification` (the level of
  yours each tier asks for).
- `hiringXPFactor` and `hiringXPPerHourNow` (v18): Folk work's Hiring XP grows with the player's Hiring level.
  `hiringXPPerHour` is the base before it.
- Hiring levels: `workOrdersLevel`, `marksLevel`, `marksShare`, `crewBonus` (`{ per, max, topLevel, topMax }`),
  `firingSeverance` (`[[level, rate], …]`), `qualificationLowering`.

## Skills and assigning

| Call | Answer |
|---|---|
| `skills()` | The skills a Folk can hold (v3): `[{ id, name, holder }]`, `holder` a Folk id or `null` |
| `assign(id, skillId)` | Gives a Folk a skill as the Worker box does, guards included; `null` takes its skill away (v3). `true` or `false` |
| `canAssign(id, skillId)` | Whether `assign` would go through, without doing it (v14): `{ ok, why, reason }`. `why` is `null`, `'folk'`, `'skill'` or `'refused'`; `reason` is then the line the player would see |
| `qualifies(id, skillId)` | Whether the player's level is enough for this Folk's tier (v10): `{ ok, needs }`, or `undefined`. Any skill with a level since v15, combat ones too |
| `workerOf(skillId)` | The Folk that a start of this skill goes to now, or `undefined` for the player (v2) |
| `actorOf(skillId)` | The same, but only `{ id, place, travel }` (v9). Use this one in code that runs on every action |
| `startGoesToFolk(action)` | `true` when starting this skill (the game's skill object) is the Folks' to answer (v12). A mod with its own check on starts should let it pass |

`assign` gives a Folk the skill. It doesn't pick a recipe or start the work: the player's next start on that page does.
If the player is running that skill, their run stops.

## Guards

`registerGuard(kind, fn)` lets your mod refuse something. `fn(request)` returns `undefined` to allow, or `{ reason }`.
Worker Folks greys its own button and shows the reason. The first refusal wins, and Worker Folks' own rules come first.

| Kind | Request | Asked for |
|---|---|---|
| `'staff'` | `{ action, folk?, skillId?, skill?, jobId?, receiverId? }` | A change to the crew |
| `'work'` | `{ folk, skillId, skill }`, or `{ folk, jobId }` for a job | Whether this Folk may work this now |
| `'gear'` | `{ folk }` | Whether the player may change its gear now |

`action` is `'hire'` (no `folk`), `'promote'`, `'retire'`, `'fire'`, `'settle'` (pay a striker), `'path'`, `'assign'`
(with `skillId`, `skill`), `'job'` (with `jobId`) or `'link'` (with `receiverId`). Refuse only the actions you mean to:
new ones may be added.

Guards run often, some on every game tick. Keep them quick, and call `refresh()` when your answer changes.

## Jobs

A job is work that is not a skill. It takes a Shift Slot, pays the Folk's tier wage, and gives Hiring XP and Folk mastery
as a skill does. The card's Job picker lists it.

```js
folks.registerJob({
  id: 'mymod:Gardener',
  name: () => getLangString('MY_GARDENER'),
  media: ctx.getResourceUrl('assets/gardener.webp'),
  everyMs: () => 60_000,                           // game time between two looks
  work: (folk, ms, { offline }) => {
    if (nothingToWater()) return 'The garden is watered';  // why it waits, shown on the card
    water(folk.id);
    return '';                                     // it worked
  },
});
```

`registerJob(def)` (v11). `id`, `everyMs` and `work` are required; `name` and `media` are what the player sees. The rest:

| Field | Meaning |
|---|---|
| `unlocked()`, `lockText()` | Whether the job is open, and why not yet |
| `refusal(folk)` | `''`, or why this Folk can't take it |
| `describe(folk)` | Lines for the card's tooltip |
| `working(folk)` | The card's line while it works (v12) |
| `badge(folk)` | The card's blue pill |
| `effects(folk)` | The lines under it: strings, or `{ before, value, after }` |
| `travels: true` | It works wherever the Folk is, along with the player too. Without it the Folk stays put |
| `shared: true` | Several Folks may hold it (v12). Without it one Folk does |
| `roomScale` | From 1 up: the Folk's room is that many times its size, and the Folk is a [carrier](#carriers) (v12) |
| `learnsOnlyWorking: true` | A look that waits is paid but gives no Hiring XP and no mastery (v15) |

The wage runs while a job waits. To hold a job off with no slot and no wage, refuse it with a `'work'` guard. Register a job
before the first game tick of a load: a carrier whose job is missing then sends its stock home.

| Call | Answer |
|---|---|
| `jobs()` | Every job (v11): `[{ id, name, holder, holders }]`. `holders` has every Folk id on it (v12), `holder` the first or `null` |
| `setJob(id, jobId)` | Gives a Folk a job as its card does, refusals included; `null` for none (v11). `true` or `false` |

Worker Folks' own job is `worker_folks:Quartermaster`.

## Traits

`registerTrait(def)` adds a trait of yours (v5). It shares the Folk's four trait slots with Worker Folks' own. Your mod
decides when a Folk earns it and when it fades.

| Field | Meaning |
|---|---|
| `id` | `'mymod:Name'` |
| `kind` | `'good'`, `'mixed'` or `'bad'` |
| `media` | Its picture's URL |
| `name`, `effect`, `lasts` | Strings or functions: its name, what it does, how it ends |
| `effectAfter` | Optional: the effect as told in the notice when the Folk learns it, if it differs from `effect` |
| `effects` | Optional: what Worker Folks applies for you, in percent, at most ±50 each: `interval`, `xp`, `masteryXP`, `preservation`, `doubling`, `wage`. An object, or a function of `{ id, skillId, place }` |

| Call | Answer |
|---|---|
| `earnTrait(id, traitId)` | The Folk learns it, or it waits for a free slot. `false` for an unknown Folk, a trait not registered, or one it already has |
| `dropTrait(id, traitId)` | It fades, held or waiting. `false` when the Folk doesn't have it, or was hired with it |
| `traitsOf(id)` | `{ held, waiting }`, lists of ids, or `undefined` |

## Moments

A moment is a short question a Folk brings the player, with one to three answers. Worker Folks keeps the pace (one open
moment per Folk, a few days between them across the crew) and saves the open one.

```js
folks.registerMoment({
  id: 'mymod:Picnic',
  fits: (folk) => folk.status === 'working',       // may this Folk bring it now?
  text: (folk) => `${folk.name} asks for a picnic.`,
  answers: [
    { id: 'yes', label: 'Go', hint: 'You get a pie', apply: (folk, { offline }) => givePie() },
    { id: 'no', label: 'Not today', apply: () => {} },
  ],
  defaultAnswer: 'no',                             // taken when it runs out
});
```

`registerMoment(def)` (v13). Also: `weight` (against the other moments, 1 by default), `expiresMs` (48 h by default),
`cardText` (a shorter text for the card), `partner(folk)` (the id of another Folk it is about). An answer may have
`why(folk)` (`''`, or why it can't be picked now), `hint` (its tooltip), `price` and `priceTip`, and `tone`: `'go'` (green),
`'risk'` (amber) or `'no'` (plain). `apply(folk, { offline, expired, with })` does it; `with` is the partner's id.

`awayQueue({ id, title, open })` (v13) puts a popup of yours in line after the game's Welcome Back, so popups never stack.
`open()` returns a promise that resolves when yours closes. The same `id` again replaces the waiting one. Returns `false`
for a bad item.

## Hiring

| Call | Answer |
|---|---|
| `hirePrice(tier)` | What the Shop asks for one more Folk of this tier (v6), or `undefined` |
| `canHire(tier, { share })` | `{ ok: true, price }`, or `{ ok: false, refused, price }` (v7). `refused` is `'tier'`, `'licence'`, `'full'` or `'gp'` |
| `hire(tier, { name, travel, source, share })` | Hires and pays (v6): `{ folk, price }` or `{ refused }` |

`share` is the part of the price you offer, from 0.25 to 1: a bargain, never a free Folk. The Shop's terms hold: the tier's
licence, a free crew slot, the GP. `source` is handed to `folkHired`. Staff guards are not asked.

## Health and death

| Call | Answer |
|---|---|
| `hurt(id, amount, { cause })` | Takes HP; the Folk can't eat against it and dies at zero (v3): `{ hp, dead }` or `undefined` |
| `heal(id, hp, { cause })` | Gives HP, up to its max (v13): its HP after, or `undefined` |
| `raidRoom({ folk: id } or { depot: id }, valueGp)` | Takes goods worth up to `valueGp` from a room or depot, never gear (v13): `{ taken: [{ itemId, qty }], gp }`. What it takes is gone |

A dead Folk is gone for good, and its slot stays frozen for 24 hours of real time.

`registerDeathKeeper({ keep, textFor, heldIds })` (v13) keeps what a Folk dying on the road had, instead of the bank. It is
asked only for a Folk whose `travel` is `'walking'`. `keep(folk, { gear, room, purse, cause })` returns `true` when it took
everything. `textFor(folkId)` is the frozen slot's line, `heldIds()` the item ids you hold. One keeper at a time.

## Places and travel

Worker Folks keeps a map hex for each Folk but has no map: a map mod (Voyage) gives it meaning.

| Call | Answer |
|---|---|
| `placeOf(id)`, `travelOf(id)` | Its hex or `null`, and its travel state |
| `setPlace(id, { q, r, m })` | Moves it; `null` for no place. `false` for an unknown Folk or a hex that isn't whole numbers. `m` may be `'abyss'` (v17); anything else is dropped |
| `setTravel(id, travel)` | `'idle'`, `'with'` or `'walking'`. A Folk that leaves its place stops its skill (v3) |
| `registerLocationText(fn)` | `fn(folk)` returns the line saying where a Folk is, on its card and in the Worker box; `''` for none (v2). One at a time |

## Rooms and the haul

Every Folk has a room, sized in hours of its work. It holds `stock` (inputs for its recipe), `haul` (what it made that has
not reached the bank), `town` (goods for a Township commission) and a `purse` of currencies.

| Call | Answer |
|---|---|
| `room(id)` | `{ sizeMs, usedMs, haul, stock, town, purse, state, access, depot }` (v10). Items are `{ itemId, qty, ms }`, the purse `{ currencyId, amount }`, `state` `'ok'`, `'full'` or `'dry'` |
| `collect(id)` | What it made and its purse to the player: `{ items, left, purse }`. `left` had no free bank slot and stays |
| `restockPlan(id)` | What a restock would take from the bank: `{ items: [{ itemId, qty, have }], freeMs, actions }` |
| `restock(id, { maxActions })` | Does it: `{ ok: true, actions, items }`, or `{ ok: false, why }` with `'noStock'`, `'noSkill'`, `'noInputs'`, `'noRoom'` or `'noBank'` |
| `emptyToBank(id, { inputs })` | Empties one room, or every room with no `id`. `inputs: true` sends stock the player set aside too. Commission goods stay |

`registerBankAccess(fn)` (v10) decides where a Folk's goods go. `fn(folk)` returns:

- `'bank'`: straight to the bank, as without a hook.
- `'room'`: everything it makes waits in its room, and its inputs come only from its stock. It stops when full or out of
  inputs, and its wages keep running.
- `{ access: 'room', depot: id }`: the same, sharing a [depot](#depots) (v11).

The answer is kept and asked again when the Folk moves and on a load. Call `refreshBankAccess(id)` when it changes for
another reason (no `id`: every Folk). `accessOf(id)` is the answer in force. One hook at a time.

## Depots

A depot is a room several Folks share, kept under an id of yours (v11).

| Call | Answer |
|---|---|
| `registerDepot(id, { hours, name })` | Opens it, 48 hours of work big by default. `true` or `false`. Register every one again on each load: one that isn't is emptied to the bank |
| `depot(id)` | `{ id, name, sizeMs, usedMs, haul, stock, members, state }`, `state` `'ok'`, `'full'`, `'unregistered'` or `'dropped'`; or `undefined` |
| `collectDepot(id)` | What its Folks made, and stock none of them uses, to the bank: `{ items, left, purse }` |
| `restockDepot(id)` | An equal share of inputs for each member: `{ ok: true, members, items }`, or `{ ok: false, why }` with `'unknown'`, `'noMembers'`, `'noRoom'` or `'noBank'` |
| `emptyDepot(id)` | Everything to the bank; the depot stays |
| `dropDepot(id)` | The depot is gone, everything to the bank. What doesn't fit waits and follows as space comes |

Its members are the Folks your bank-access hook names it for.

## Supply lines

| Call | Answer |
|---|---|
| `supplyLinks()` | Every line (v11): `[{ supplierId, receiverId }]` |
| `setSupply(id, receiverId)` | Sets whom a Folk supplies as its card does, refusals included; `null` for none (v11). `true` or `false` |
| `registerLinkReach(fn)` | `fn(supplier, receiver)` returns `'direct'` (goods arrive at once, as without a hook) or `'carried'` (they wait in the supplier's room for a carrier) (v12). One at a time; register it before offline progress |
| `refreshLinks(id)` | Asks that hook again for one Folk's lines, or for all |

## Carriers

A Folk on a job with a `roomScale` moves goods in its own room (v12). Each call is one whole move. It answers `undefined` for
an unknown Folk or place, or a Folk that isn't a carrier. A place is `{ folk: id }` or `{ depot: id }`.

| Call | What it does |
|---|---|
| `carryTake(id, from, { maxMs, only, forReceiver })` | Takes what the place made: `{ items: [{ itemId, qty, ms, side }], purse, ms, freeMs }`. `only` is a list of item ids; `forReceiver` puts that Folk's inputs on the stock side |
| `carryToTown(id)` | Hands commission goods to the town. Call it before `carryToBank`: `{ delivered, home }` |
| `carryToBank(id)` | Its haul and purse to the bank; its stock stays aboard: `{ items, left, purse }` |
| `carryInputsPlan(id, stops)` | What to load for these places, nothing moved yet: `{ stops, take, spare, ms, short }`, `short` `'load'`, `'bank'` or `null` |
| `carryLoadInputs(id, plan)` | Does that plan: `{ items, home, left }` |
| `carryGive(id, to, { maxMs })` | Hands a place the inputs it uses: `{ items, ms }` |
| `registerRouteShare(fn)` | `fn(folk)` returns `[{ courierId, share, faresPerHour }]`, the carriers that call there, or `null`. The Folk then makes no Township run of its own, and its net GP counts its share |

## Backups

For a mod that puts Worker Folks' backup inside its own (v8). All three return promises.

| Call | Answer |
|---|---|
| `backup()` | `{ ok: true, code, summary }`. Keep `code` unchanged |
| `restorePlan(code)` | What a restore would do: `{ ok: true, summary, keepsBoards, replaces, sections }`, or `{ ok: false, why }` |
| `restore(code)` | Restores with no save and no reload: `{ ok: true, summary }` or `{ ok: false, why }` |

Stop the game loop, restore Worker Folks, restore your part, then save and reload once. On `why: 'failed'` it broke part way
and nothing was saved: reload **without** saving. The other reasons: `'empty'`, `'notCode'`, `'voyage'`, `'broken'`,
`'checksum'`, `'format'`, `'newer'`, `'record'`, `'cantUnzip'`, `'unavailable'`.

## Events

`on(name, fn)` listens, and returns the function that stops it. An unknown name throws. `folk` is a [Folk view](#the-folk-view);
`skill` and `item` are the game's own objects, so don't change them.

**Crew**

| Event | Payload | When |
|---|---|---|
| `folkHired` | `{ folk, source }` | A Folk joined; `source` is `'shop'`, `'api'` or your own |
| `folkFired` | `{ folk, reason, lost }` | A Folk left; `reason` is `'fired'`, `'died'` or `'retired'` |
| `folkDied` | `{ folk, skill, offline, cause, cairn }` | A Folk died; `cairn` is `true` when a death keeper kept its things |
| `folkPromoted` | `{ folk, from, to }` | Its tier went up |
| `folkTrait` | `{ folk, type, trait, offline }` | `type` is `'learned'`, `'waiting'`, `'slotted'`, `'faded'` or `'forgotten'`; `trait.id` names it |
| `loadoutChanged` | `{ folk }` | Its gear changed |
| `folkMoved` | `{ folk, from, fromTravel }` | Its place or travel changed, also when new work ended its travel |
| `crewChanged` | `{ folks }` | Anything above that changes the crew's list or cards. Frequent |
| `elderRetired` | `{ elder, folk, seat }` | A Foreman retired; `seat` is `'chair'` or `'gallery'` |
| `elderLesson` | `{ folk, elder, skillId, trait, lessons, offline }` | An Elder taught a Folk |
| `elderChanged` | `{ skillId, what }` | A skill's `'chair'`, `'teacher'` or `'lesson'` changed |

**Work**

| Event | Payload | When |
|---|---|---|
| `folkAssigned` | `{ folk, previous, skillId }` | Its skill changed; both are ids or `null` |
| `folkPending` | `{ skill, folk }` | A Folk waits to take over a skill, or no longer does |
| `folkStarted` | `{ skill, folk }` | It started working |
| `folkReleased` | `{ skill, folk, offline }` | The skill stopped; `folk` may be `undefined` |
| `folkActionDone` | `{ skill, folk, outcome, intervalMs, offline }` | One action finished. Very frequent |
| `folkMade` | `{ folk, skill, item, quantity, held, town, supplied }` | It made an item. `held`: into a room, not the bank; `town`: for a commission; `supplied`: for another recipe. Very frequent |
| `queueChanged`, `keepChanged` | `{ folk }` | Its recipe queue, or its Keep in stock list |
| `workshopChanged` | `{ skillId, what }` | `'open'`, `'close'`, `'made'` or `'built'` |
| `folkJobChanged` | `{ folk, previous, jobId }` | Its job changed |
| `folkJobWorked` | `{ folk, jobId, ms, offline, learns }` | A job did one look |
| `folkRefilled`, `folkRefillOut` | `{ folk, item, quantity, offline }` | The Quartermaster refilled a slot, or found none left (no `quantity`) |
| `offlineTicks` | `{ ticks, ms }` | Offline progress ended |

**Wages**

| Event | Payload | When |
|---|---|---|
| `folkPaid` | `{ folk, skill, currencyId, amount, run, repaid, offline }` | A wage was paid. `run`: for time that made nothing; `repaid`: an old debt. Very frequent |
| `folkTimeCharged` | `{ folk, skill, ms, currencyId }` | Time that made nothing was charged |
| `reserveChanged` | `{ currencyId, amount }` | The Payroll Reserve's new amount. Very frequent |
| `folkInDebt` | `{ folk, skill, debt, graceLeftMs, offline }` | A wage couldn't be paid |
| `folkStruck` | `{ folk, skill, debt, offline }` | It went on strike |
| `generalStrike` | `{ folks, offline }` | The rest of the crew walked out too |

**Goods and town**

| Event | Payload | When |
|---|---|---|
| `roomChanged`, `roomFull`, `roomDry` | `{ folk }` | Its room changed (once a second at most), filled up, or ran out of inputs |
| `depotChanged`, `depotFull` | `{ depotId }` | The same for a depot |
| `folkSupplyChanged` | `{ folk, previous, receiverId }` | Whom it supplies |
| `folkSupplied` | `{ folk, receiver, item, quantity, offline }` | Goods went down a supply line |
| `orderDelivered`, `orderExpired` | `{ order, reward, text, offline }` | A Work Order was paid, or ran out (`order` and `offline` only) |
| `commissionRun` | `{ commission, folk, qty, offline }` | A Folk set off for the town |
| `commissionDelivered` | `{ commission, folk, carriedBy, reward, offline }` | Delivered; `carriedBy` is a carrier's id or `null` |
| `commissionWithdrawn` | `{ commission, folk, declined, offline }` | Withdrawn, or declined by the player |
| `momentOpened` | `{ folk, id, offline }` | A Folk brought a question |
| `momentAnswered` | `{ folk, id, answer, expired, offline }` | It was answered, or ran out |

`order` and `commission` are copies of Worker Folks' own records. Rely on `id`, `itemId` and `qty`; the rest may change.

A full day of offline progress sends the very frequent events hundreds of thousands of times. Do little in them, and read
only the fields you need.

## Version history

| API | Added |
|---|---|
| 1 | `folks`, `folkById`, `placeOf`, `setPlace`, `travelOf`, `setTravel`, `on`, `registerGuard`, `refresh` |
| 2 | `workerOf`, `registerLocationText` |
| 3 | `skills`, `assign`, `hurt`, `maxHp`, travel `'with'` |
| 4 | travel `'walking'` |
| 5 | `registerTrait`, `earnTrait`, `dropTrait`, `traitsOf` |
| 6 | `hirePrice`, `hire` |
| 7 | `rules`, `canHire`, `share` |
| 8 | `backup`, `restorePlan`, `restore` |
| 9 | `actorOf` |
| 10 | `room`, `collect`, `restockPlan`, `restock`, `emptyToBank`, `accessOf`, `registerBankAccess`, `refreshBankAccess`, `qualifies`, `mastery` |
| 11 | Jobs, supply lines, depots |
| 12 | Carriers, `registerLinkReach`, `refreshLinks`, `registerRouteShare`, `startGoesToFolk`; jobs: `shared`, `roomScale`, `working` |
| 13 | `heal`, `registerDeathKeeper`, `raidRoom`, `registerMoment`, `awayQueue` |
| 14 | `canAssign` |
| 15 | Jobs: `learnsOnlyWorking`; `qualifies` for any skill with a level |
| 16 | `elders`, the Elder events |
| 17 | Places on another map: `m: 'abyss'` |
| 18 | `rules()`: `hiringXPFactor`, `hiringXPPerHourNow` |
