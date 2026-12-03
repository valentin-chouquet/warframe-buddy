// src/level-stats-backfill.mjs — Remplissage de `mod.level_stats` (effet PAR RANG) depuis WFCD.
// Partagé par `scripts/backfill-level-stats.mjs` (CLI explicite) et `server.mjs` (auto au boot si
// la colonne est vide — même esprit que warmModCards/cold start des prix : la PROD ne doit pas
// dépendre d'une commande à lancer à la main après déploiement).
//
// NE fait QUE des `UPDATE mod SET level_stats=?` : aucun rowid touché, aucune autre colonne, aucun
// build. À l'opposé de `npm run enrich`, qui fait `DELETE FROM mod;` + réinsertion → réattribue les
// rowids → vide les racks de tous les builds (cf. docs/technical-notes.md).
import { cleanName, modLevelStats, pickCanonicalMods } from './wfcd-mods.mjs';

const WFCD_MODS = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Mods.json';

// Remplit les lignes à `level_stats` NULL (toutes si `force`). Renvoie {filled, missing, total}.
// `log` = callback de progression (silencieux par défaut).
export async function backfillLevelStats(db, { force = false, log = () => {} } = {}) {
  const rows = db.prepare(`SELECT id,name FROM mod${force ? '' : ' WHERE level_stats IS NULL'}`).all();
  if (!rows.length) return { filled: 0, missing: 0, total: 0, skipped: true };
  const res = await fetch(WFCD_MODS);
  if (!res.ok) throw new Error(`WFCD Mods.json: HTTP ${res.status}`);
  const mods = await res.json();
  log(`${mods.length} entrées WFCD`);
  // MÊME dédup que l'enrich (module partagé) : `level_stats` doit venir de la même entrée WFCD que
  // le `max_stats` déjà en base, sinon les paliers d'une variante sont appariés au max d'une autre.
  const best = pickCanonicalMods(mods);
  const upd = db.prepare('UPDATE mod SET level_stats=? WHERE id=?');
  let filled = 0, missing = 0;
  for (const r of rows) {
    const m = best.get(cleanName(r.name).toLowerCase());
    const tiers = m ? modLevelStats(m) : null;
    // Pas de paliers chez WFCD (mod utilitaire à description seule) → laissé NULL : le front replie
    // sur `max_stats` (effet qui ne varie pas par rang).
    if (!tiers) { missing++; continue; }
    upd.run(tiers, r.id);
    filled++;
  }
  return { filled, missing, total: rows.length, skipped: false };
}

// Boot : remplit en tâche de fond SEULEMENT si AUCUNE ligne n'a de paliers (colonne fraîchement
// migrée — 1er démarrage après déploiement). Une base déjà renseignée ne refetch jamais ; un
// catalogue vide (avant tout enrich) non plus. Jamais bloquant, jamais fatal : en cas d'échec
// réseau, `modEffectText` replie sur `max_stats` (comportement d'avant la feature).
export function startLevelStatsBackfill(db, delayMs = 8000) {
  let has;
  try {
    has = db.prepare('SELECT (SELECT COUNT(*) FROM mod) tot, (SELECT COUNT(*) FROM mod WHERE level_stats IS NOT NULL) done').get();
  } catch { return; } // colonne/table absente (base d'un autre âge) → rien à faire
  if (!has || !has.tot || has.done) return;
  setTimeout(() => {
    backfillLevelStats(db).then(
      (r) => console.log(`  level_stats : ${r.filled} mods renseignés (${r.missing} sans paliers → repli max_stats)`),
      (e) => console.log(`  level_stats : remplissage ignoré (${e.message})`),
    );
  }, delayMs).unref?.();
}
