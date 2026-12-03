// src/mod-cats.mjs — catégorisation d'affichage des mods pour l'onglet « Mods », CALÉE sur les
// filtres RÉELS du menu mods in-game (vérifié wiki.warframe.com + capture utilisateur) :
// All / Warframe / Aura / Augments / Primary / Secondary / Melee / Stance / Exilus / Vehicle /
// Archgun / Archmelee / Robotic / Beast / Railjack / Antique / Riven / Parazon / Tome.
// Module PUR (aucune dépendance, testé test/mod-cats.test.mjs).
//
// Signal primaire = `mod.type` (WFCD), PAS `mod.compat` : `type` est un champ propre à 17 valeurs
// qui correspond quasi 1:1 aux filtres in-game (ex. 'Plexus Mod' = Railjack, 'Tektolyst Artifact
// Mod' = Antique — confirmé wiki, PAS deviné). `compat` sert seulement pour les scissions à
// l'intérieur d'un même `type` : Aura/Augments dans Warframe Mod, Tome dans Secondary Mod,
// Robotic/Beast dans Companion Mod (résolu via le catalogue `item`, wiki confirmé : Robotic =
// Sentinel/MOA/Hound, Beast = Kubrow/Kavat/Predasite/Vulpaphyla — PAS de recoupement).
//
// Vehicle = Archwing (suit) + K-Drive + Necramech (wiki confirmé : le K-Drive partage l'onglet
// "Vehicles" avec Archwing et Necramech dans la console de mods). Riven = 0 mod trackable (pas de
// table riven, rolls uniques non catalogués) → catégorie absente de MOD_CATEGORIES.

// Mods WFCD présents en base mais RETIRÉS/JAMAIS SORTIS globalement (vérifié acquisition_note
// à l'enrich) : le tracker n'a aucune notion de "vaulted" pour les mods (contrairement aux
// reliques) → liste-blanche manuelle, signalé par l'utilisateur. Exclus du picker ET de la
// collection (jamais proposés, jamais comptés dans les totaux 1284).
export const MOD_UNAVAILABLE = new Set([
  '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarAbilityEfficiencyModExpert', // Primed Streamline — exclusif build chinois, jamais sorti globalement
  '/Lotus/Upgrades/Mods/Warframe/Expert/VigorModExpert', // Primed Vigor — retiré des choix Daily Tribute
]);

export const MOD_CATEGORIES = [
  { key: 'warframe',  label: 'Warframe' },
  { key: 'aura',      label: 'Aura' },
  { key: 'augments',  label: 'Augments' },
  { key: 'primary',   label: 'Primary' },
  { key: 'secondary', label: 'Secondary' },
  { key: 'melee',     label: 'Melee' },
  { key: 'stance',    label: 'Stance' },
  { key: 'exilus',    label: 'Exilus' },
  { key: 'vehicle',   label: 'Vehicle' },
  { key: 'archgun',   label: 'Archgun' },
  { key: 'archmelee', label: 'Archmelee' },
  { key: 'robotic',   label: 'Robotic' },
  { key: 'beast',     label: 'Beast' },
  { key: 'railjack',  label: 'Railjack' },
  { key: 'antique',   label: 'Antique' },
  { key: 'parazon',   label: 'Parazon' },
  { key: 'tome',      label: 'Tome' },
  { key: 'other',     label: 'Other' },
];
export const MOD_CATEGORY_KEYS = MOD_CATEGORIES.map((c) => c.key);

// type WFCD → bucket direct (indépendant de compat). Couvre tout SAUF 'Warframe Mod' (scindé
// Warframe/Aura/Augments par compat), 'Secondary Mod' (Tome extrait par compat), 'Companion Mod'
// (Robotic/Beast résolu par catalogue) — ces trois gérés séparément dans modCategories.
const TYPE_BUCKET = {
  'Primary Mod': 'primary', 'Shotgun Mod': 'primary', // un seul filtre Primary in-game (pas de split Rifle/Shotgun/Sniper/Bow)
  'Melee Mod': 'melee',
  'Stance Mod': 'stance', 'Posture Mod': 'stance', // Posture = variante Stance pour les Claws
  'Arch-Gun Mod': 'archgun',
  'Arch-Melee Mod': 'archmelee',
  'Archwing Mod': 'vehicle', 'K-Drive Mod': 'vehicle', 'Necramech Mod': 'vehicle',
  'Parazon Mod': 'parazon',
  'Plexus Mod': 'railjack',            // mods de Railjack (Artillery Cheap Shot…)
  'Tektolyst Artifact Mod': 'antique', // wiki confirmé : Antique = Tektolyst Artifact
};

// Catégorie(s) d'un mod. `type`/`compat` = colonnes brutes ; `ownerCategory` (optionnel) = la
// `item.category` de l'objet EXCLUSIF porteur (Carrier→'Sentinel', Smeeta Kavat→'Pet'), résolue
// par l'appelant via le catalogue pour les mods de type 'Companion Mod' dont compat est un nom
// propre. Renvoie TOUJOURS un tableau (au moins 1 élément).
export function modCategories(type, compat, isExilus = false, ownerCategory = null) {
  const t = type || '';
  const c = (compat || '').trim().toUpperCase();
  let base;

  if (t === 'Warframe Mod' || t === 'Peculiar Mod') {
    // Aura = compat AURA. Augment d'aptitude = compat nommé (une frame précise), PAS WARFRAME
    // générique. Peculiar Mod (4 mods, compat=WARFRAME) → warframe générique (pas de catégorie
    // dédiée in-game connue pour ce type WFCD).
    base = c === 'AURA' ? 'aura' : (c && c !== 'WARFRAME') ? 'augments' : 'warframe';
  } else if (t === 'Secondary Mod') {
    // Les mods de Tome (Grimoire/Noctua) sont typés 'Secondary Mod' côté WFCD mais compat='Tome'.
    base = c === 'TOME' ? 'tome' : 'secondary';
  } else if (t === 'Companion Mod') {
    // Robotic (Sentinel/MOA/Hound) vs Beast (Kubrow/Kavat/Predasite/Vulpaphyla) — wiki confirmé
    // mutuellement exclusifs. compat='COMPANION' (Bond mods) = universel → montré dans les DEUX.
    // Tags GÉNÉRIQUES d'espèce (Sentinel/Kavat/Kubrow…) ne sont PAS des noms d'objet catalogue
    // (Regen, Sacrifice, Fear Sense…) → mappés directement, pas via ownerCategory.
    if (c === 'COMPANION') return ['robotic', 'beast'];
    if (c === 'ROBOTIC' || c === 'MOA' || c === 'HOUND' || c === 'SENTINEL') base = 'robotic';
    else if (c === 'BEAST' || c === 'CLAWS' || c === 'KAVAT' || c === 'KUBROW' || c === 'VULPAPHYLA'
      || c === 'PREDASITE' || c === 'KUBROW CLAWS' || c === 'KAVAT CLAWS' || c === 'HELMINTH CLAWS') base = 'beast';
    else if (ownerCategory === 'Sentinel') base = 'robotic';
    else if (ownerCategory === 'Pet') base = 'beast';
    else base = 'other'; // compat non résolu (objet hors catalogue) — repli silencieux
  } else if (TYPE_BUCKET[t]) {
    base = TYPE_BUCKET[t];
  } else {
    base = 'other'; // ex. 'Tektolyst Artifact Mod' déjà couvert ; filet pour type inconnu/absent
  }

  // Exilus = filtre transversal (le mod reste aussi dans sa catégorie d'origine).
  return isExilus ? [base, 'exilus'] : [base];
}
