// ----- Famille de carte d'un mod (module PUR, zéro import — testé test/mod-family.test.mjs).
//
// En jeu, la rareté ne décide PAS seule du cadre : elle donne le MÉTAL des mods ordinaires
// (bronze Common / argent Uncommon / or Rare / platine Legendary — vérifié sur les scans wiki
// VitalityMod bronze, SerrationMod argent, FlowMod or, PrimedFlowMod platine), mais cinq familles
// ont un cadre PROPRE qui ignore ce métal :
//   - `galvanized` : acier sombre + énergie CYAN (scan GalvanizedChamberMod, 291×376 — Rare, et
//     pourtant AUCUN or) ;
//   - `amalgam`    : chrome clair + énergie cyan (scan AmalgamBarrelDiffusionMod, 334×465) ;
//   - `umbral`     : argent blanc + sigil Umbra en cimier (scan UmbralVitalityMod) ;
//   - `archon`     : cramoisi + or, énergie ROUGE-ORANGE (scan ArchonVitalityMod) ;
//   - `primed`     : platine + cimier doré (scan PrimedFlowMod).
// Vérifié à l'inverse que les Corrupted (Blind Rage) n'ont PAS de cadre propre — or standard de
// leur rareté : ne pas les traiter comme une famille sur la seule réputation de « mod spécial ».
//
// Détection par PRÉFIXE DE NOM, pas par `type`/`rarity` : les 5 familles nomment toutes leurs mods
// « <Famille> <Base> » et le catalogue est propre sur ce point (97 mods, 0 faux positif — audité :
// Primed 68, Galvanized 12, Amalgam 9, Archon 5, Umbral 3). `rarity` ne discrimine pas (Galvanized
// et Amalgam sont Rare comme un mod or ordinaire) et `type` porte la classe d'arme, pas la famille.
const FAMILY_PREFIX = [
  ['galvanized', 'galvanized '],
  ['amalgam', 'amalgam '],
  ['umbral', 'umbral '],
  ['archon', 'archon '],
  ['primed', 'primed '],
];

// Ordre d'affichage/itération (tests, CSS) — pas de sens métier, les familles sont exclusives.
const MOD_FAMILIES = FAMILY_PREFIX.map(([f]) => f);

// `name` = nom du mod. Retourne la famille ou `null` (mod ordinaire → cadre de sa rareté).
function modFamily(name) {
  const n = String(name || '').toLowerCase();
  for (const [family, prefix] of FAMILY_PREFIX) if (n.startsWith(prefix)) return family;
  return null;
}

export { modFamily, MOD_FAMILIES };
