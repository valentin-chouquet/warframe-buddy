// src/loadout.mjs — Définitions partagées des LOADOUTS (presets d'arsenal façon in-game).
// Pur : aucun accès DB ni réseau. Importé par server.mjs (libellés + ordre des slots, façonnage)
// et par test/loadout.test.mjs.
//
// En jeu, un « loadout » coopératif regroupe une Warframe + ses 3 armes + son compagnon ; côté
// véhicule on ne garde que l'Arch-Gun (seule pièce dont les arcanes entrent dans le calcul de
// stats — l'Archwing-frame et l'Arch-Melee n'ont pas d'emplacement d'arcane, donc rien à agréger).
// Il mémorise aussi quelle Config (A/B/C) chaque pièce utilise. Ici un loadout (table
// `user_loadout`) référence des objets
// EXISTANTS de l'arsenal (par slot) + optionnellement un de leurs builds (config), sans posséder
// d'objet propre. La résolution objet/possession/config se fait côté serveur.

// Ordre = ordre d'affichage du rack. Chaque slot cible des items du catalogue par
// slot (+ category / type quand il faut désambiguïser). L'Arch-Gun (category='Archwing',
// type='SpaceGuns') est la seule pièce véhicule conservée : ses arcanes comptent dans les stats.
// 'focus' : arme de Focus School (Tektolyst Artifact — Lorak/Vexoric/Thara/Cogron/Nidri, une par
// école, cf. scripts/enrich-official.mjs 2b-quinquies). En jeu, équipée/éditée « from the Focus
// Tab of the Tenno Loadout section of the Arsenal » (wiki), d'où ce slot dédié ; possession
// EXPLICITE comme n'importe quelle arme normale (pas de lien implicite type Exalted/Sentinel) —
// reste donc AUSSI visible dans la grille Arsenal générale (filtre weaponType 'Focus'), le slot
// choisi ici détermine simplement l'école active du loadout ET son build (5 mods + 1 arcane, cf.
// src/mod-compat.mjs).
// 'amp' (2026-09-04, demandé) : PAS un item catalogue — un Amp est un modulaire assemblé par le
// joueur (`user_modular`, kind='amp', comme Kitgun/Zaw/MOA/Hound), possession IMPLICITE (la ligne
// existe = l'objet est assemblé). `modularKinds` (liste des kinds `user_modular` acceptés pour ce
// slot) remplace `slot`/`category`/`type` pour ce slot pur-modulaire : signale à
// `cleanLoadoutSlots`/`resolveLoadout`/`loadoutOptions` (server.mjs) de résoudre contre
// `user_modular`/`user_modular_config` plutôt que `item`/`user_item`/`config`. Amp n'a AUCUN mod
// en jeu (cf. `modSlotsFor('Amp')`=[]), seulement 2 arcanes — hors scope du récap de stats live du
// loadout (`loadoutBuild`, non modélisé pour l'Amp comme pour le reste du build creator), ce slot
// suit juste QUEL Amp + QUELLE config est actif dans ce loadout, comme les autres.
// 'companion_weapon' (2026-09-07, demandé « pouvoir mettre une arme de sentinel dans le loadout
// seulement quand le loadout comporte une sentinel/moa/hound ») : SEUL slot HYBRIDE — `slot`/
// `category`/`type` couvrent le cas Item (arme de sentinelle catalogue, cf. src/links.mjs — plus
// aucun lien figé à une sentinelle précise depuis le fix du même jour) MAIS `companion` porte AUSSI
// `modularKinds:['hound','moa']` : un compagnon peut être un item catalogue (Pet/Sentinel) OU un
// modulaire assemblé (Hound/MOA), les deux formes cohabitent sous LA MÊME clé de slot — validé
// server-side via `sel.modular_id`/`sel.item_id` (présence du champ, pas la définition statique du
// slot, cf. `shapeLoadoutSlots`). `companion_weapon` lui-même reste un item catalogue NORMAL
// (aucune mécanique modulaire) : sa VALIDITÉ dépend de `companion`, jamais de lui-même — cf.
// `companionWeaponPool`/`sentinelWeaponPool` ci-dessous, appliqués côté serveur dans
// `cleanLoadoutSlots` (server.mjs) en lisant le slot `companion` déjà traité juste avant (ordre du
// tableau ci-dessous, `companion_weapon` DOIT rester après `companion`).
// 'primary'/'secondary'/'melee' HYBRIDES (2026-09-08, signalé « les modulars ne s'ajoutent pas
// dans les loadouts, exemple le zaw dans mon loadout Chroma ») : Kitgun/Zaw assemblés (`user_
// modular`) étaient jusqu'ici invisibles pour ces 3 slots — seuls `companion`/`amp` avaient reçu
// le traitement `modularKinds` (Hound/MOA/Amp), jamais étendu aux armes modulaires elles-mêmes,
// alors qu'un Kitgun/Zaw est une arme d'Arsenal normale au même titre qu'une arme catalogue. Même
// mécanisme hybride que `companion` : `slot`/`category` couvrent le cas Item catalogue, `modular
// Kinds` couvre l'assemblage — les 2 cohabitent sous la MÊME clé (`sel.modular_id`/`sel.item_id`
// décident, pas la définition statique). `modularGripClass` (Primary/Secondary SEULEMENT) : un
// Kitgun n'est PAS interchangeable entre les 2 — sa pièce Grip fixe s'il tire comme un Primary ou
// un Secondary en jeu (`kitgunGripClass`/`grip_class`, déjà la source de vérité du build creator
// pour le pool de mods/le 2ᵉ slot d'arcane Kitgun) — filtré côté serveur (`loadoutOptions`/
// `cleanLoadoutSlots`, server.mjs), jamais ici (module PUR sans accès DB). Zaw n'a qu'UN type
// (mêlée), aucun filtre de sous-classe nécessaire pour `melee`.
export const LOADOUT_SLOTS = [
  { key: 'warframe',  label: 'Warframe',   slot: 'Warframe',  category: null,        type: null },
  { key: 'primary',   label: 'Primary',    slot: 'Weapon',    category: 'Primary',   type: null, modularKinds: ['kitgun'], modularGripClass: 'primary' },
  { key: 'secondary', label: 'Secondary',  slot: 'Weapon',    category: 'Secondary', type: null, modularKinds: ['kitgun'], modularGripClass: 'secondary' },
  { key: 'melee',     label: 'Melee',      slot: 'Weapon',    category: 'Melee',     type: null, modularKinds: ['zaw'] },
  { key: 'companion', label: 'Companion',  slot: 'Companion', category: null,        type: null, modularKinds: ['hound', 'moa'] },
  { key: 'companion_weapon', label: 'Companion Weapon', slot: 'Weapon', category: 'Sentinel', type: 'SentinelWeapons' },
  { key: 'archgun',   label: 'Arch-Gun',   slot: 'Weapon',    category: 'Archwing',  type: 'SpaceGuns' },
  { key: 'focus',     label: 'Focus School', slot: 'Weapon',  category: 'Focus',     type: 'TektolystArtifact' },
  { key: 'amp',       label: 'Amp',        modularKinds: ['amp'] },
];

// Regroupe Sentinel (catalogue) et MOA (modulaire) dans le même pool partagé (« les sentinels et
// les moas utilisent les mêmes armes », confirmé par l'utilisateur) — seul Hound (modulaire) a un
// pool RESTREINT (3 armes seulement, Akaten/Batoten/Lacerten, confirmé « ils ne peuvent utiliser
// que ces 3 là »). Un compagnon Pet (Kubrow/Kavat/…) n'a AUCUN pool : pas de slot d'arme séparée
// (Beast Claws couvre déjà ce cas via un mécanisme distinct, cf. src/links.mjs).
//   companionKind : 'Sentinel' (category catalogue) | 'hound' | 'moa' (kind modulaire) | autre.
export function companionWeaponPool(companionKind) {
  if (companionKind === 'hound') return 'hound';
  if (companionKind === 'Sentinel' || companionKind === 'moa') return 'shared';
  return null;
}
// Classification par CHEMIN DE FICHIER DE (vérifié structurel sur les 24 armes réelles du
// catalogue, `item.unique_name`) : `/ZanukaPets/` = Hound EXCLUSIVEMENT (3/3 armes de ce chemin) ;
// `/SentinelWeapons/` (Sentinel) et `/MoaPets/` (MOA) forment ENSEMBLE le pool partagé (21 armes).
export function sentinelWeaponPool(uniqueName) {
  if (typeof uniqueName !== 'string') return null;
  if (uniqueName.includes('/ZanukaPets/')) return 'hound';
  if (uniqueName.includes('/Sentinels/SentinelWeapons/') || uniqueName.includes('/MoaPets/')) return 'shared';
  return null;
}

export const LOADOUT_SLOT_KEYS = LOADOUT_SLOTS.map((s) => s.key);

// Loadout VÉHICULE (2026-09-04, demandé « un loadout de véhicule (archwing / necramech / kdrive) »
// — K-Drive écarté explicitement, non catalogué : c'est un modulaire jamais ajouté en tant que
// type, un sous-chantier à part) : la frame Archwing ELLE-MÊME + ses 2 armes + le Necramech, en
// MIROIR du preset `ARCHWING` du jeu (frame+gun+melee ensemble, cf. LoadOutPresets d'un dump réel)
// + `MECH`. `archgun` réutilise la MÊME clé que LOADOUT_SLOTS (aucune collision : `kind` sur la
// ligne `user_loadout` sélectionne quel tableau de définitions s'applique, jamais les deux pour la
// même ligne) — la banque Warframe garde SON PROPRE Arch-Gun (arcanes comptées dans son récap de
// stats), ce loadout Véhicule suit l'équipement COMPLET d'Archwing/Necramech séparément, un besoin
// différent (organiser son kit spatial, pas agréger des stats).
// 5ᵉ slot `necramechgun` (2026-09-06, signalé sur capture in-game réelle « il manque l'archgun en
// necramech ») : le Necramech équipe SON PROPRE Arch-Gun (mécanique Gravimag, comme un Opérateur),
// DISTINCT de l'Arch-Gun de l'Archwing (2 `ItemId` différents en jeu — confirmé par recherche
// externe sur la source de SpaceNinjaServer, serveur DE open-source déjà cité comme référence
// ailleurs dans ce fichier : `ILoadoutConfigClient` — UNE SEULE forme de champs partagée par TOUS
// les presets — porte `s`=Suit/`l`=Primary/`p`=Secondary/`m`=Melee/`h`="Gravimag weapon"/
// `a`="Necromech exalted weapon" ; le preset MECH réutilise donc `h`, EXACTEMENT le même champ que
// le preset NORMAL pour l'Arch-Gun du loadout Warframe — cf. `collectNamedVehicleLoadouts`,
// src/inventory-import.mjs). Même category/type que l'Arch-Gun de l'Archwing (c'est le MÊME
// catalogue d'armes, seul le VÉHICULE porteur diffère) — label distinct pour ne pas les confondre
// dans le rail/l'éditeur.
export const VEHICLE_LOADOUT_SLOTS = [
  { key: 'archframe',    label: 'Archwing',    slot: 'Archwing',  category: 'Archwing',  type: 'SpaceSuits' },
  { key: 'archgun',      label: 'Arch-Gun',    slot: 'Weapon',    category: 'Archwing',  type: 'SpaceGuns' },
  { key: 'archmelee',    label: 'Arch-Melee',  slot: 'Weapon',    category: 'Archwing',  type: 'SpaceMelee' },
  { key: 'necramech',    label: 'Necramech',   slot: 'Necramech', category: 'Necramech', type: 'MechSuits' },
  { key: 'necramechgun', label: 'Arch-Gun (Necramech)', slot: 'Weapon', category: 'Archwing', type: 'SpaceGuns' },
];
export const VEHICLE_LOADOUT_SLOT_KEYS = VEHICLE_LOADOUT_SLOTS.map((s) => s.key);

// Loadout COMBINÉ (2026-09-05, demandé « je veux la possibilité de faire un loadout listant les
// éléments d'un loadout warframe + vehicles dans le même — pas une liste des deux premiers tabs »)
// : une SEULE ligne `user_loadout` (kind='combined') qui porte À LA FOIS les 8 slots Warframe ET
// les 4 slots Véhicule — contrairement à l'ex-onglet Combined (retiré) qui ne faisait que LISTER
// côte à côte les loadouts déjà créés dans les 2 autres onglets, sans jamais rien créer lui-même.
// `veh_*` : les 4 clés Véhicule sont PRÉFIXÉES ici (contrairement à VEHICLE_LOADOUT_SLOTS où
// `archgun` réutilise sciemment la clé Warframe, sans collision puisque `kind` sépare les 2
// tableaux) — nécessaire cette fois car les 12 slots cohabitent dans LE MÊME objet JSON : un vrai
// Arch-Gun de loadout Warframe (arcanes comptées dans son récap de stats) et l'Arch-Gun du preset
// ARCHWING du jeu (kit spatial complet) sont 2 slots RÉELLEMENT distincts en jeu (2 `ItemId`
// différents dans `LoadOutPresets.NORMAL[].h` vs `.ARCHWING[].l`, vérifié sur un vrai dump) — les
// fusionner sous une seule clé aurait perdu l'un des deux silencieusement.
export const COMBINED_LOADOUT_SLOTS = [
  ...LOADOUT_SLOTS,
  { key: 'veh_archframe',    label: 'Archwing',    slot: 'Archwing',  category: 'Archwing',  type: 'SpaceSuits' },
  { key: 'veh_archgun',      label: 'Arch-Gun',    slot: 'Weapon',    category: 'Archwing',  type: 'SpaceGuns' },
  { key: 'veh_archmelee',    label: 'Arch-Melee',  slot: 'Weapon',    category: 'Archwing',  type: 'SpaceMelee' },
  { key: 'veh_necramech',    label: 'Necramech',   slot: 'Necramech', category: 'Necramech', type: 'MechSuits' },
  { key: 'veh_necramechgun', label: 'Arch-Gun (Necramech)', slot: 'Weapon', category: 'Archwing', type: 'SpaceGuns' },
];
export const COMBINED_LOADOUT_SLOT_KEYS = COMBINED_LOADOUT_SLOTS.map((s) => s.key);

// `kind` d'une ligne `user_loadout` → le tableau de définitions à lui appliquer partout
// (shapeLoadoutSlots/cleanLoadoutSlots/resolveLoadout/loadoutOptions, server.mjs). 'warframe' =
// défaut (loadouts existants avant ce chantier, rétrocompatibles sans migration de données).
export const LOADOUT_KINDS = { warframe: LOADOUT_SLOTS, vehicle: VEHICLE_LOADOUT_SLOTS, combined: COMBINED_LOADOUT_SLOTS };
export function slotsForKind(kind) { return LOADOUT_KINDS[kind] || LOADOUT_KINDS.warframe; }

export function loadoutSlotDef(key, kind = 'warframe') {
  return slotsForKind(kind).find((s) => s.key === key) || null;
}

// Façonne un blob de slots brut (corps de requête) en { key: {item_id|modular_id, config_id|null} }
// PUR : ne garde que les clés de slot connues DU KIND CONCERNÉ, coerce l'identifiant en entier > 0
// (slot ignoré sinon), config_id en entier > 0 ou null. N'effectue AUCUNE validation DB (existence
// / possession / appartenance de la config, cohérence companion↔companion_weapon) : c'est le rôle
// de cleanLoadoutSlots côté serveur. Un slot avec `modularKinds` (Amp, Companion) essaie D'ABORD
// `v.modular_id` (présence du CHAMP, pas la définition statique — un slot HYBRIDE comme Companion
// peut recevoir l'un OU l'autre selon ce que le joueur a choisi), replie sur `v.item_id` si le slot
// accepte aussi des items (`def.slot` défini — Companion seul des slots modulaires, pas Amp).
export function shapeLoadoutSlots(raw, kind = 'warframe') {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const def of slotsForKind(kind)) {
    const v = raw[def.key];
    if (!v || typeof v !== 'object') continue;
    const cfg = Number(v.config_id);
    const config_id = Number.isInteger(cfg) && cfg > 0 ? cfg : null;
    if (def.modularKinds) {
      const modularId = Number(v.modular_id);
      if (Number.isInteger(modularId) && modularId > 0) { out[def.key] = { modular_id: modularId, config_id }; continue; }
    }
    if (def.slot) {
      const itemId = Number(v.item_id);
      if (Number.isInteger(itemId) && itemId > 0) out[def.key] = { item_id: itemId, config_id };
    }
  }
  return out;
}
