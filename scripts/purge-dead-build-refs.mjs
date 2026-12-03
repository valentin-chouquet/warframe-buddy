// scripts/purge-dead-build-refs.mjs — purge ONE-SHOT des références de mods/arcanes MORTES dans
// les builds : slots dont l'id ne pointe plus vers aucune ligne de `mod`/`arcane`. Séquelle du bug
// DELETE+réinsertion de l'enrich (corrigé 2026-07-16, cf. docs/technical-notes.md) : SQLite avait
// réattribué les rowids → les builds d'avant la correction portaient des ids orphelins, résolus en
// « slot vacant » SILENCIEUSEMENT par resolveModLoadout — l'utilisateur croit son build complet,
// il est troué. Les données sont IRRÉCUPÉRABLES (seul l'id était stocké) : ce script ne restaure
// rien, il retire les entrées mortes et LISTE les configs touchées (lesquelles re-remplir à la
// main). Les refs créées depuis la correction sont stables (upsert par unique_name) : ce script
// n'a vocation à tourner qu'UNE fois — mais il est idempotent et sans danger à rejouer.
//
// Couvre : config.{mod_loadout,arcane_loadout,alt_mod_loadout,alt_arcane_loadout},
// user_modular_config.{mod_loadout,arcane_loadout}, user_railjack.plexus.mods.
//
// Usage :
//   node --experimental-sqlite scripts/purge-dead-build-refs.mjs           # dry-run (défaut)
//   node --experimental-sqlite scripts/purge-dead-build-refs.mjs --apply   # purge réelle

import { getDb } from '../src/db.mjs';

const APPLY = process.argv.includes('--apply');
const db = getDb();

const modIds = new Set(db.prepare('SELECT id FROM mod').all().map((r) => r.id));
const arcIds = new Set(db.prepare('SELECT id FROM arcane').all().map((r) => r.id));

// Retire d'un loadout JSON `{slot:{id,…}}` les slots dont l'id est mort. Renvoie
// { json: nouvelle chaîne (ou null si plus aucun slot), removed: [slot…] } — json === input si rien à faire.
function cleanLoadout(raw, liveIds) {
  if (!raw) return { json: raw, removed: [] };
  let obj;
  try { obj = JSON.parse(raw); } catch { return { json: raw, removed: [] }; } // JSON invalide : on ne touche pas
  if (!obj || typeof obj !== 'object') return { json: raw, removed: [] };
  const removed = [];
  for (const [slot, s] of Object.entries(obj)) {
    if (s && typeof s === 'object' && Number.isInteger(s.id) && !liveIds.has(s.id)) {
      removed.push(slot);
      delete obj[slot];
    }
  }
  if (!removed.length) return { json: raw, removed };
  return { json: Object.keys(obj).length ? JSON.stringify(obj) : null, removed };
}

let touched = 0, slots = 0;
const report = [];

// 1) Builds d'items (config) — 4 colonnes de loadout (formes principale + jumelle).
const cfgRows = db.prepare(`
  SELECT c.id, c.name, c.mod_loadout, c.arcane_loadout, c.alt_mod_loadout, c.alt_arcane_loadout,
         i.name AS item_name, u.username
  FROM config c JOIN item i ON i.id=c.item_id JOIN app_user u ON u.id=c.user_id`).all();
const updCfg = db.prepare('UPDATE config SET mod_loadout=?, arcane_loadout=?, alt_mod_loadout=?, alt_arcane_loadout=? WHERE id=?');
for (const c of cfgRows) {
  const m = cleanLoadout(c.mod_loadout, modIds);
  const a = cleanLoadout(c.arcane_loadout, arcIds);
  const am = cleanLoadout(c.alt_mod_loadout, modIds);
  const aa = cleanLoadout(c.alt_arcane_loadout, arcIds);
  const all = [...m.removed.map((s) => `mod ${s}`), ...a.removed.map((s) => `arcane ${s}`),
    ...am.removed.map((s) => `alt mod ${s}`), ...aa.removed.map((s) => `alt arcane ${s}`)];
  if (!all.length) continue;
  touched++; slots += all.length;
  report.push(`  ${c.username} · ${c.item_name} · « ${c.name} » : ${all.join(', ')}`);
  if (APPLY) updCfg.run(m.json, a.json, am.json, aa.json, c.id);
}

// 2) Builds de modulaires (user_modular_config) — mêmes champs que config.
const modcRows = db.prepare(`
  SELECT mc.id, mc.name, mc.mod_loadout, mc.arcane_loadout, m.name AS modular_name, u.username
  FROM user_modular_config mc JOIN user_modular m ON m.id=mc.modular_id JOIN app_user u ON u.id=mc.user_id`).all();
const updModc = db.prepare('UPDATE user_modular_config SET mod_loadout=?, arcane_loadout=? WHERE id=?');
for (const c of modcRows) {
  const m = cleanLoadout(c.mod_loadout, modIds);
  const a = cleanLoadout(c.arcane_loadout, arcIds);
  const all = [...m.removed.map((s) => `mod ${s}`), ...a.removed.map((s) => `arcane ${s}`)];
  if (!all.length) continue;
  touched++; slots += all.length;
  report.push(`  ${c.username} · ${c.modular_name} (modulaire) · « ${c.name} » : ${all.join(', ')}`);
  if (APPLY) updModc.run(m.json, a.json, c.id);
}

// 3) Plexus Railjack (user_railjack.plexus = {mods:{slot:{id,…}}, polarities:{}}) : seuls les mods
// portent des ids ; les polarités posées restent (elles sont par SLOT, pas par mod).
const rjRows = db.prepare(`
  SELECT r.user_id, r.plexus, u.username
  FROM user_railjack r JOIN app_user u ON u.id=r.user_id WHERE r.plexus IS NOT NULL`).all();
const updRj = db.prepare('UPDATE user_railjack SET plexus=? WHERE user_id=?');
for (const r of rjRows) {
  let p;
  try { p = JSON.parse(r.plexus); } catch { continue; }
  if (!p || typeof p !== 'object' || !p.mods) continue;
  const m = cleanLoadout(JSON.stringify(p.mods), modIds);
  if (!m.removed.length) continue;
  touched++; slots += m.removed.length;
  report.push(`  ${r.username} · Plexus Railjack : ${m.removed.map((s) => `mod ${s}`).join(', ')}`);
  if (APPLY) updRj.run(JSON.stringify({ ...p, mods: m.json ? JSON.parse(m.json) : {} }), r.user_id);
}

console.log(APPLY ? '— PURGE APPLIQUÉE —' : '— DRY-RUN (rien modifié ; --apply pour purger) —');
if (report.length) {
  console.log(`${touched} build(s) touché(s), ${slots} slot(s) mort(s) :`);
  for (const l of report) console.log(l);
  if (APPLY) console.log('\nCes slots sont désormais VRAIMENT vides : re-remplir à la main dans le build creator.');
} else {
  console.log('Aucune référence morte — rien à faire.');
}
