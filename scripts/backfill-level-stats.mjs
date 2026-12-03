// scripts/backfill-level-stats.mjs — Remplit `mod.level_stats` (effet PAR RANG, index = rang)
// depuis WFCD Mods.json, SANS reconstruire le catalogue. Le serveur le fait DÉJÀ tout seul au
// premier boot suivant la migration (startLevelStatsBackfill, src/level-stats-backfill.mjs) : ce
// CLI sert à forcer/rejouer le remplissage (ex. après une maj WFCD des paliers).
//
// POURQUOI pas `npm run enrich` : l'enrich fait `DELETE FROM mod;` + réinsertion → SQLite
// RÉATTRIBUE les rowids → les références `mod.id` des builds (`mod_loadout`) pointent dans le vide
// et les racks se vident silencieusement (cf. docs/technical-notes.md). Ici : UPDATE d'une seule
// colonne, aucun rowid touché, aucun build.
//
// Usage :
//   node --experimental-sqlite scripts/backfill-level-stats.mjs [--force]
//   WF_DB_PATH=/tmp/x.db node --experimental-sqlite scripts/backfill-level-stats.mjs
// Par défaut ne remplit que les lignes à `level_stats` NULL (--force réécrit tout).
// Réversible : UPDATE mod SET level_stats=NULL;
import { getDb } from '../src/db.mjs';
import { backfillLevelStats } from '../src/level-stats-backfill.mjs';

const force = process.argv.includes('--force');
const db = getDb(); // applique la migration de colonne au besoin (src/db.mjs)

process.stdout.write('→ WFCD Mods.json... ');
const r = await backfillLevelStats(db, { force, log: (m) => console.log(m) });
if (r.skipped) console.log('rien à faire (toutes les lignes ont déjà level_stats — --force pour réécrire).');
else console.log(`${r.filled} mods renseignés, ${r.missing} sans paliers (repli max_stats), sur ${r.total} traités`);
