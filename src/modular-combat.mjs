// src/modular-combat.mjs — Combine les stats de combat d'un Kitgun/Zaw ASSEMBLÉ (Chamber+Grip+
// Loader / Strike+Grip) en un objet `base_stats` compatible TEL QUEL avec `computeWeaponStats`
// (public/js/buildstats.mjs, déjà wiki-vérifié pour toute arme catalogue) — zéro nouvelle formule
// de DPS, seule la PRODUCTION de base_stats est nouvelle (2026-08-31, demandé « même système de
// stats que pour les armes »/« recap des stats… avec les stats qui changent selon les mods »).
// Pur : les objets `combat_stats` en entrée viennent de `modular_part` (JSON déjà parsé), aucun
// accès DB ni réseau ici — source réelle = Module:Modular/data (wiki), capturée à l'enrich.

const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : 0);
// Le wiki capitalise ses clés de type de dégât (« Impact », « Radiation »…) ; TOUT le reste de
// l'app (computeWeaponStats/bsDamageSection, item.base_stats capturé par wfcdBaseStats) utilise
// des clés en minuscules ('impact','radiation'…) — sans cette normalisation, la combinaison
// élémentaire/le DPS retombaient silencieusement à 0 (types non reconnus, bug trouvé en
// vérifiant au harnais Chromium, pas deviné à l'avance).
const lowerDmgKeys = (dmg) => {
  const out = {};
  for (const [k, v] of Object.entries(dmg || {})) if (typeof v === 'number' && v > 0) out[k.toLowerCase()] = r2(v);
  return out;
};

// ---------- Kitgun ----------
// `chamberCombat` = modular_part.combat_stats DU CHAMBER (JSON.parse) = {secondary:{...},
// primary:{...}} — chaque variante porte SES PROPRES crit/status/magasin/trigger/multishot
// (vérifié DIFFÉRENTS entre les 2 versions du même Chamber physique, ex. Catchmoon change de
// Trigger Semi-Auto/Auto selon le Grip). `loaderCombat` = modular_part.combat_stats DU LOADER
// (IDENTIQUE entre Primary/Secondary, vérifié sur les 20 loaders réels — un seul jeu de valeurs).
// `gripClass` = 'primary'|'secondary' (kitgunGripClass, src/modular.mjs) sélectionne la variante
// Chamber ; `gripName` = nom exact du Grip choisi, clé dans Damage/FireRate.
export function kitgunBaseStats(chamberCombat, loaderCombat, gripClass, gripName) {
  if (!chamberCombat) return null;
  const ctx = chamberCombat[gripClass] || chamberCombat.secondary || chamberCombat.primary;
  if (!ctx) return null;
  const dmg = (gripName && ctx.damage && ctx.damage[gripName]) || (ctx.damage && ctx.damage.Base) || {};
  const cleanDmg = lowerDmgKeys(dmg);
  const fireRate = (gripName && ctx.fireRate && ctx.fireRate[gripName]) || 0;
  // Le Loader MODIFIE crit/status (delta, pas une valeur absolue — vérifié wiki : « the Loader…
  // modifies critical chance, status chance ») : additionné à la base du Chamber, jamais négatif.
  let crit = ctx.critChance || 0, critMult = ctx.critMultiplier || 0, status = ctx.statusChance || 0;
  let reload = 1.5, magazine = 0;
  if (loaderCombat) {
    crit = Math.max(0, crit + (loaderCombat.critChance || 0));
    critMult = Math.max(0, critMult + (loaderCombat.critMultiplier || 0));
    status = Math.max(0, status + (loaderCombat.statusChance || 0));
    reload = loaderCombat.reload ?? reload;
    // Le Loader ne porte que le NOM du palier (« High »…) — la taille réelle vient du Chamber,
    // qui a SES PROPRES paliers (vérifié : Rattleguts High=64, Catchmoon High=11).
    magazine = (ctx.magazine && ctx.magazine[loaderCombat.magazineTier]) || 0;
  }
  return {
    kind: 'gun',
    dmg: cleanDmg, crit: r2(crit), critMult: r2(critMult), status: r2(status),
    fireRate: r2(fireRate), magazine: Math.round(magazine), reload: r2(reload),
    multishot: ctx.multishot || 1, trigger: ctx.trigger || null,
  };
}

// ---------- Zaw ----------
// `strikeCombat` = modular_part.combat_stats DU STRIKE = {damage,critChance,critMultiplier,
// statusChance} — stats FIXES du Strike, vérifiées ne varient PAS avec le Grip (contrairement au
// Kitgun). `gripCombat` = modular_part.combat_stats DU GRIP = {speedMult} — SEULE la vitesse
// d'attaque du Grip est appliquée ici (multiplicateur ~0.78-1.0, non-ambigu) : les petits deltas
// de vitesse du Strike/Link eux-mêmes (±0.03-0.17, signe incertain sur leur mode de combinaison
// exacte — additif avant ou après le multiplicateur du Grip, jamais confirmé) sont volontairement
// OMIS plutôt qu'une formule non vérifiée présentée comme réelle — écart assumé ≤~15% sur la
// vitesse d'attaque seule, jamais sur les dégâts/crit/statut qui restent exacts.
export function zawBaseStats(strikeCombat, gripCombat) {
  if (!strikeCombat) return null;
  const cleanDmg = lowerDmgKeys(strikeCombat.damage);
  return {
    kind: 'melee',
    dmg: cleanDmg, crit: r2(strikeCombat.critChance || 0), critMult: r2(strikeCombat.critMultiplier || 0),
    status: r2(strikeCombat.statusChance || 0), speed: r2((gripCombat && gripCombat.speedMult) || 1),
    range: null, slide: null, heavy: null, slam: null, combo: null, followThrough: null, windUp: null, blockAngle: null,
  };
}

// ---------- Hound ----------
// `coreCombat` = modular_part.combat_stats DU CORE = {health,shield,armor} ABSOLUS (vérifié wiki :
// « Adlet Hound: 350 Health/450 Shield/350 Armor », 3 cores, valeurs FIXES rang 30 — les
// compagnons reçoivent leurs stats finales immédiatement depuis le refactor Health/Shield/Armor
// cité dans les patch notes, pas de bonus plat supplémentaire à ajouter ici). `bracketCombat` =
// modular_part.combat_stats DU BRACKET = {healthPct,shieldPct,armorPct} — modificateur % appliqué
// au Core (vérifié wiki : « Cela : +10% Health/+15% Shields/-5% Armor »). PAS de contribution du
// Stabilizer (précepte + polarité seulement, jamais de stat — vérifié Module:Modular/data).
export function houndBaseStats(coreCombat, bracketCombat) {
  if (!coreCombat) return null;
  const pct = (k) => (bracketCombat && typeof bracketCombat[k] === 'number') ? bracketCombat[k] : 0;
  return {
    kind: 'companion',
    health: Math.round((coreCombat.health || 0) * (1 + pct('healthPct'))),
    shield: Math.round((coreCombat.shield || 0) * (1 + pct('shieldPct'))),
    armor: Math.round((coreCombat.armor || 0) * (1 + pct('armorPct'))),
  };
}

// ---------- MOA ----------
// Base FLAT universelle (vérifiée wiki.warframe.com/w/MOA_(Companion) : « The base values of a MOA
// companion are 350 Health, 350 Armor, and 350 Shields, with components adding/subtracting from
// these values » — IDENTIQUE quel que soit Model/Core/Gyro/Bracket, contrairement au Hound où
// c'est le Core qui porte la base). `coreCombat`/`gyroCombat` = {healthPct,shieldPct,armorPct} —
// modificateurs % documentés dans les tableaux « Health/Shield/Armor Bonus » du wiki pour CHAQUE
// Core et CHAQUE Gyro (Bracket ne porte que Polarities, aucune stat — vérifié Module:Modular/data,
// comme pour le Hound). **Écart HONNÊTE non résolu** : appliquer ces % documentés par composant
// (Core+Gyro cumulés, additifs sur la base 350) donne au MIEUX ~411 Health (Core Lehan +7.5% +
// Gyro Atheca +10%), alors que le MÊME wiki annonce ailleurs une fourchette globale de 367-473 —
// testé additif ET multiplicatif, aucun des deux ne reconcilie ; la page mentionne aussi un bonus
// de STATS supplémentaire via le Gilding (« MOA base stats can be modified further by their
// components and via Gilding ») sans en donner la formule exacte. Le calcul ici applique DONC
// SEULEMENT les % documentés par composant (jamais inventés), sans le bonus de Gilding non
// quantifié — résultat probablement SOUS-ESTIMÉ pour un MOA gildé, signalé plutôt que masqué.
const MOA_BASE = 350;
export function moaBaseStats(coreCombat, gyroCombat) {
  if (!coreCombat && !gyroCombat) return null;
  const pct = (obj, k) => (obj && typeof obj[k] === 'number') ? obj[k] : 0;
  const sum = (k) => pct(coreCombat, k) + pct(gyroCombat, k);
  return {
    kind: 'companion',
    health: Math.round(MOA_BASE * (1 + sum('healthPct'))),
    shield: Math.round(MOA_BASE * (1 + sum('shieldPct'))),
    armor: Math.round(MOA_BASE * (1 + sum('armorPct'))),
  };
}

// ---------- Amp ----------
// `prismCombat`/`scaffoldCombat` = modular_part.combat_stats DU PRISM/SCAFFOLD = {damage,radial?,
// critChance,critMultiplier,statusChance,fireRate,multishot,falloff?} — source
// `Module:Weapons/data/modular` (wiki, sous-page DÉDIÉE aux armes modulaires, DIFFÉRENTE de
// `Module:Modular/data` utilisé ci-dessus pour Kitgun/Zaw/Hound/MOA — celle-là n'a AUCUNE section
// Amp, vérifié). Un Prism = mode de tir PRIMAIRE de l'Amp (kind:'gun' de base) ; un Scaffold = son
// mode de tir SECONDAIRE (bouton Zoom/Alt-Fire en jeu) — modélisé en `altFire[0]`, MÊME mécanique
// GÉNÉRIQUE déjà utilisée pour Corinth/Convectrix/Kuva Zarr (`computeWeaponStats`, buildstats.mjs,
// zéro nouveau code de calcul) : partage la cadence/multishot du mode principal (Prism), comme
// TOUS les autres modes alternatifs du site — approximation déjà assumée ailleurs, pas nouvelle
// ici. `braceCombat` = modular_part.combat_stats DU BRACE = {critChance,statusChance} — bonus PLAT
// (pas un %age du existant, vérifié wiki : « an additional 20% », « by a flat 12% ») ajouté aux
// DEUX modes (Certus/Lohrin buffent l'Amp entier, pas un mode précis) ; `null` pour les 6 autres
// Braces (énergie/délai de régénération, AUCUN effet sur dégâts/crit/statut — combat_stats reste
// NULL pour elles à l'enrich, repli honnête plutôt qu'un bonus inventé).
export function ampBaseStats(prismCombat, scaffoldCombat, braceCombat) {
  if (!prismCombat) return null;
  const addCrit = (braceCombat && braceCombat.critChance) || 0;
  const addStatus = (braceCombat && braceCombat.statusChance) || 0;
  const shapeMode = (c) => ({
    dmg: lowerDmgKeys(c.damage), radial: c.radial ? lowerDmgKeys(c.radial) : null,
    crit: r2(Math.max(0, (c.critChance || 0) + addCrit)),
    critMult: r2(c.critMultiplier || 0),
    status: r2(Math.max(0, (c.statusChance || 0) + addStatus)),
    falloff: c.falloff || null,
  });
  // `falloff` du Prism lui-même OMIS (2 des 8 Prisms en ont un réel) : `computeWeaponStats`
  // n'a JAMAIS lu de falloff sur le mode PRINCIPAL d'une arme, catalogue compris (seulement sur
  // `base.ranged`/glaive et les modes `altFire` — vérifié, écart pré-existant du site entier, pas
  // spécifique aux Amps) — l'exposer ici serait un champ mort, jamais lu.
  const p = shapeMode(prismCombat);
  const out = {
    kind: 'gun',
    dmg: p.dmg, radial: p.radial, crit: p.crit, critMult: p.critMult, status: p.status,
    fireRate: r2(prismCombat.fireRate || 0), multishot: prismCombat.multishot || 1,
    magazine: 0, reload: 0, trigger: null,
  };
  if (scaffoldCombat) {
    const s = shapeMode(scaffoldCombat);
    out.altFire = [{ name: 'Scaffold', dmg: s.dmg, radial: s.radial, crit: s.crit, critMult: s.critMult, status: s.status, falloff: s.falloff }];
  }
  return out;
}
