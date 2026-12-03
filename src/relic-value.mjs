// src/relic-value.mjs — valorisation PURE d'une relique Void (module testé, zéro dépendance).
// Une relique n'est pas tradable ; sa valeur = celle de ses RÉCOMPENSES (pièces Prime) en
// platine (warframe.market, prix courant par pièce) et en ducats (valeur fixe Baro, statique).
//
// Deux mesures, les DEUX exposées (choix utilisateur du tri) :
//   • PIC (peak)   = la meilleure pièce que la relique peut lâcher — « ça PEUT donner X ».
//   • ESPÉRÉE (exp)= somme chance×valeur sur toutes les récompenses — rendement MOYEN par
//                    ouverture (forme Intact ; le raffinement ne change que les chances, pas
//                    la valeur des pièces).
//
// `rewards` = [{ name, rarity, chance, ducats?, slug? }] (tel que stocké dans relic.rewards +
// slug/ducats ajoutés à l'enrich). `platOf(name)` renvoie le plat courant d'une pièce ou null
// (repli silencieux quand warframe.market n'a pas de prix — Forma/Kuva/Riven, cache froid).
// `chance` est un POURCENTAGE (25.33, 11, 2…) ; l'espérance le divise par 100.

// Plat d'une récompense via la map de prix (par NOM de pièce). null = inconnu → compté 0 dans
// l'espérance, ignoré dans le pic.
function rewardPlat(reward, platOf) {
  const p = platOf ? platOf(reward.name) : null;
  return typeof p === 'number' && p > 0 ? p : null;
}
function rewardDucats(reward) {
  const d = reward && reward.ducats;
  return typeof d === 'number' && d > 0 ? d : null;
}

// Valorise UNE relique. Renvoie les 4 chiffres + le détail par récompense (pour l'affichage).
// `hasPlat` distingue « valeur 0 » (aucune pièce cotée) d'un vrai 0 : le front sait alors
// afficher « — » plutôt que « 0 p » quand le cache de prix est encore froid.
export function relicValue(rewards, platOf) {
  const list = Array.isArray(rewards) ? rewards : [];
  let peakPlat = 0, peakDucats = 0, expPlat = 0, expDucats = 0, hasPlat = false;
  const byReward = list.map((r) => {
    const plat = rewardPlat(r, platOf);
    const ducats = rewardDucats(r);
    const chance = typeof r.chance === 'number' ? r.chance : 0;
    if (plat != null) { hasPlat = true; if (plat > peakPlat) peakPlat = plat; expPlat += (chance / 100) * plat; }
    if (ducats != null) { if (ducats > peakDucats) peakDucats = ducats; expDucats += (chance / 100) * ducats; }
    return { name: r.name, rarity: r.rarity || null, chance, plat, ducats };
  });
  return {
    peakPlat,
    peakDucats,
    expPlat: Math.round(expPlat * 10) / 10,
    expDucats: Math.round(expDucats * 10) / 10,
    hasPlat,
    byReward,
  };
}

// Métriques de tri disponibles côté UI. Clé → accès à la valeur d'une relique valorisée.
export const RELIC_SORTS = {
  peakPlat: (v) => v.peakPlat,
  expPlat: (v) => v.expPlat,
  peakDucats: (v) => v.peakDucats,
  expDucats: (v) => v.expDucats,
};

// Valorise + trie une liste de reliques (chacune `{...relic, rewards}`) par une métrique, en
// ordre décroissant. Renvoie chaque relique augmentée de `value` (le résultat de relicValue).
// `metric` inconnu → repli sur peakPlat. Tri stable par nom en cas d'égalité.
export function rankRelics(relics, platOf, metric = 'peakPlat') {
  const get = RELIC_SORTS[metric] || RELIC_SORTS.peakPlat;
  return (Array.isArray(relics) ? relics : [])
    .map((r) => ({ ...r, value: relicValue(r.rewards, platOf) }))
    .sort((a, b) => (get(b.value) - get(a.value)) || String(a.name).localeCompare(String(b.name)));
}
