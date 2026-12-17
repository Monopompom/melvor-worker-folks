// The names and descriptions a data package gives the game's objects, so they can be set again when the language
// changes. The game reads a modded object's name from the field the package filled at load (`_name`,
// `_customName`, ...) and never asks the language file again, so a switch without a reload would leave them in the
// old language. Pure: no game globals.

const TOWNSHIP = 'melvorD:Township';

/**
 * The labels in `data` (a package's `data` part): [{ kind: 'item' | 'purchase' | 'building', id, name, description }],
 * `description` undefined where the package gives none. Ids carry the namespace.
 */
export function labelsOf(data, namespace = 'worker_folks') {
  const out = [];
  if (data === null || typeof data !== 'object') return out;
  const full = (id) => (String(id).includes(':') ? String(id) : `${namespace}:${id}`);
  for (const it of data.items ?? []) {
    if (it?.id === undefined || typeof it.name !== 'string') continue;
    out.push({ kind: 'item', id: full(it.id), name: it.name, description: typeof it.customDescription === 'string' ? it.customDescription : undefined });
  }
  for (const p of data.shopPurchases ?? []) {
    if (p?.id === undefined || typeof p.customName !== 'string') continue;
    out.push({ kind: 'purchase', id: full(p.id), name: p.customName, description: typeof p.customDescription === 'string' ? p.customDescription : undefined });
  }
  for (const s of data.skillData ?? []) {
    if (s?.skillID !== TOWNSHIP) continue;
    for (const b of s.data?.buildings ?? []) {
      if (b?.id === undefined || typeof b.name !== 'string') continue;
      out.push({ kind: 'building', id: full(b.id), name: b.name, description: undefined });
    }
  }
  return out;
}

/** The object fields each kind of label is written to: the game's own field names for modded objects. */
export const FIELDS = Object.freeze({
  item: Object.freeze({ name: '_name', description: '_customDescription' }),
  purchase: Object.freeze({ name: '_customName', description: '_customDescription' }),
  building: Object.freeze({ name: '_name', description: undefined }),
});

/** Writes `labels` onto the objects `find(kind, id)` returns; how many objects it changed. */
export function applyLabels(labels, find) {
  let changed = 0;
  for (const l of labels) {
    const fields = FIELDS[l.kind];
    const obj = fields === undefined ? undefined : find(l.kind, l.id);
    if (obj === undefined || obj === null) continue;
    obj[fields.name] = l.name;
    if (fields.description !== undefined && l.description !== undefined) obj[fields.description] = l.description;
    changed += 1;
  }
  return changed;
}
