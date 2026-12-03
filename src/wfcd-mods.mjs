// src/wfcd-mods.mjs — Lecture du catalogue WFCD Mods.json : nettoyage des balises DE, dédup des
// entrées homonymes, effet par rang. Module PUR (zéro import, zéro I/O) — testé par
// test/wfcd-mods.test.mjs, partagé par `scripts/enrich-official.mjs` (import complet du catalogue)
// et `scripts/backfill-level-stats.mjs` (remplissage ciblé de `mod.level_stats`).
//
// POURQUOI PARTAGÉ (piège vérifié 2026-07-16) : `mod.max_stats` et `mod.level_stats` DOIVENT venir
// de la MÊME entrée WFCD. WFCD expose plusieurs entrées par nom (paliers Beginner/Intermediate,
// variantes Conclave…) ; deux dédups différentes apparient les paliers d'une variante au
// `max_stats` d'une autre — constaté avec une dédup « le plus de paliers », qui donnait à Intensify
// (max rang 5, +30%) les 11 paliers d'une variante montant à +55%. Une seule copie de la règle.

// Balises de colorisation du client DE présentes dans `levelStats`/`description` (jamais fermées) :
// <DT_PUNCTURE_COLOR>, <LOWER_IS_BETTER>, <ENERGY>… — à retirer avant tout affichage.
// <LINE_SEPARATOR> côtoie parfois un \n littéral déjà présent → lignes vides recollapsées.
export function stripDeTags(s) {
  return String(s)
    .replace(/<LINE_SEPARATOR>/g, '\n')
    .replace(/<[A-Z_]+>/g, '')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

export function cleanName(name) {
  return (name || '').replace(/^<[^>]+>\s*/g, '').trim();
}

// Texte d'UN palier de `levelStats` : une ligne PAR stat (contrairement aux arcanes, où stats[0]
// porte tout), « \n » littéraux rétablis.
export function tierText(tier) {
  if (!tier || !Array.isArray(tier.stats) || !tier.stats.length) return null;
  return tier.stats.map((s) => stripDeTags(String(s).replace(/\\n/g, '\n')).trim()).filter(Boolean).join('\n') || null;
}

// Effet au rang MAX = dernier palier de levelStats. Repli sur la description WFCD (mods
// utilitaires sans levelStats). → colonne `mod.max_stats`.
export function modMaxStats(m) {
  const last = Array.isArray(m.levelStats) && m.levelStats.length ? m.levelStats[m.levelStats.length - 1] : null;
  if (last && Array.isArray(last.stats) && last.stats.length) return tierText(last);
  return m.description ? stripDeTags(String(m.description).replace(/\\n/g, '\n')).trim() : null;
}

// Effet PAR RANG = TOUS les paliers (index = rang : levelStats[0] = rang 0). → colonne
// `mod.level_stats` (JSON), lue au rang équipé par `modEffectText` (public/js/buildstats.mjs).
// Mods sans levelStats → null : leur effet ne varie pas par rang, le front replie sur `max_stats`.
// NB : WFCD liste parfois des paliers AU-DELÀ du rang max réel (Intensify : 11 paliers pour un
// `fusionLimit` de 5) → on stocke tel quel, c'est `modEffectText` qui plafonne à `fusion_limit`.
export function modLevelStats(m) {
  if (!Array.isArray(m.levelStats) || !m.levelStats.length) return null;
  const tiers = m.levelStats.map(tierText);
  return tiers.some(Boolean) ? JSON.stringify(tiers) : null;
}

// Dédup des homonymes : par nom, on garde le représentant CANONIQUE = le plus de sources de drop,
// puis l'`uniqueName` le plus court (forme sans suffixe de palier). `skip` = prédicat optionnel
// d'exclusion (fantômes/mods retirés, cf. skipMod dans l'enrich). Renvoie une Map nom-minuscule →
// entrée WFCD.
export function pickCanonicalMods(mods, skip = null) {
  const best = new Map();
  for (const m of mods || []) {
    if (!m || !m.uniqueName || !m.name) continue;
    if (skip && skip(m)) continue;
    const key = cleanName(m.name).toLowerCase();
    const nDrops = Array.isArray(m.drops) ? m.drops.length : 0;
    const prev = best.get(key);
    if (!prev || nDrops > prev._n || (nDrops === prev._n && m.uniqueName.length < prev.uniqueName.length)) {
      best.set(key, { ...m, _n: nDrops });
    }
  }
  return best;
}
