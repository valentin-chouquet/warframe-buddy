// src/arcane-cats.mjs — catégorisation d'affichage des arcanes pour l'onglet « Arcanes », calée
// sur les filtres RÉELS de la console d'arcanes du jeu (relevés par l'utilisateur, dans l'ordre) :
//   All / Warframe / Operator / Amps / Tektolyst artifacts / Primary / Secondary / Melee /
//   Kitgun / Zaws / Incomplete
// « All » et « Incomplete » ne sont PAS des catégories : le premier est l'absence de filtre, le
// second un état de collection (rang < rang max) → ils vivent dans le filtre d'état du front, pas
// ici. Restent 9 catégories, ordre d'affichage = ordre du jeu.
// Module PUR (aucune dépendance, testé test/arcane-cats.test.mjs).
//
// Signal = `arcane.game_type` : le champ `Type` du wiki (Module:Arcane/data), qui porte le libellé
// EXACT du filtre in-game. C'est la SEULE source qui l'ait :
//   - WFCD (`arcane.type`) ne connaît pas les Tektolyst Artifacts et duplique « Arcane Steadfast »
//     (5 entrées, une par listener d'aptitude, là où le jeu n'en montre qu'une) ;
//   - l'export officiel de DE n'a AUCUNE des 5 Tektolyst (Zid-An…, Update 41.0 — vérifié : zéro
//     occurrence dans les 13 Export*_en.json).
// Le module wiki liste 166 arcanes = le total affiché en jeu (« COLLECTED n/166 »), vérifié.
//
// `game_type` NULL = arcane ABSENTE de la console du jeu → `arcaneCategory` renvoie null et
// l'onglet la masque (7 arcanes de Trial héritées : Arcane Defense/Shield/Protection/Temperance…,
// sans page wiki ni drop, plus les 4 doublons d'Arcane Steadfast). Repli : sur une base non
// ré-enrichie la colonne est vide partout → le front passe `type` (WFCD) à la place, dont les
// libellés (« Warframe Arcane »…) sont AUSSI acceptés ici. D'où deux jeux de clés dans TYPE_BUCKET.

export const ARCANE_CATEGORIES = [
  { key: 'warframe',  label: 'Warframe' },
  { key: 'operator',  label: 'Operator' },
  { key: 'amp',       label: 'Amps' },
  { key: 'tektolyst', label: 'Tektolyst Artifacts' },
  { key: 'primary',   label: 'Primary' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'melee',     label: 'Melee' },
  { key: 'kitgun',    label: 'Kitgun' },
  { key: 'zaw',       label: 'Zaws' },
];
export const ARCANE_CATEGORY_KEYS = ARCANE_CATEGORIES.map((c) => c.key);

// Primary = UN SEUL filtre in-game : le wiki type séparément les 2 arcanes exclusives d'arc et de
// fusil à pompe (Bow/Shotgun, 1 chacune), le jeu les montre sous Primary — même règle que le menu
// mods (cf. src/mod-cats.mjs, où Rifle/Shotgun/Sniper/Bow ne font qu'un filtre).
const TYPE_BUCKET = {
  // Libellés du jeu (wiki `Type`, colonne game_type) — source de vérité.
  'Warframe': 'warframe',
  'Operator': 'operator',
  'Amp': 'amp',
  'Tektolyst Artifacts': 'tektolyst',
  'Primary': 'primary',
  'Bow': 'primary',
  'Shotgun': 'primary',
  'Secondary': 'secondary',
  'Melee': 'melee',
  'Kitgun': 'kitgun',
  'Zaw': 'zaw',
  // Libellés WFCD (colonne `type`) — repli tant que la base n'a pas été ré-enrichie. « Arcane »
  // nu (les 7 héritées) est volontairement absent : pas de catégorie, donc masquées ici aussi.
  'Warframe Arcane': 'warframe',
  'Operator Arcane': 'operator',
  'Amp Arcane': 'amp',
  'Tektolyst Artifact Arcane': 'tektolyst',
  'Primary Arcane': 'primary',
  'Bow Arcane': 'primary',
  'Shotgun Arcane': 'primary',
  'Secondary Arcane': 'secondary',
  'Melee Arcane': 'melee',
  'Kitgun Arcane': 'kitgun',
  'Zaw Arcane': 'zaw',
};

// Catégorie d'affichage d'une arcane, depuis son libellé de filtre in-game (`game_type`) ou, en
// repli, son `type` WFCD. Renvoie **une chaîne** (une arcane n'a qu'une catégorie : pas de
// transversale à la Exilus) ou **null** = à ne pas afficher (arcane hors console du jeu).
export function arcaneCategory(type) {
  return TYPE_BUCKET[type] || null;
}
