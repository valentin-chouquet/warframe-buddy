// public/js/cosmetics-data.mjs — taxonomie des cosmétiques (onglet Acquisition → Cosmetics),
// PARTAGÉE front↔serveur (même patron que router.mjs/buildstats.mjs/riven-data.mjs : module PUR
// dans public/js/, le serveur l'importe via ../public/js/ — cf. src/cosmetics.mjs qui l'utilise à
// l'enrich). Une feuille du front l'importe directement (public/js/cosmetics.mjs).

// 35 catégories réelles du wiki (Module:Cosmetics/data/<sous-module>), groupées en 6 familles pour
// la bascule de portée du front. `slotField` = nom du champ Lua qui porte un sous-slot utile (Part
// pour l'armure Warframe/Kahl, Type pour les accessoires/tenues Operator et pour les catégories à
// plusieurs pièces d'un coup — Sentinel/Necramech/Kaithe partagent UN sous-module pour toutes
// leurs pièces, discriminées par leur propre champ `Type` : « Mask »/« Tail »/« Wing »,
// « Necramech Helmet »/« Necramech Skin », « Tail »/« Chamfron »/« Saddle »… — absent sinon).
// **Portée élargie (2026-08-30, demandé « ajoute les filtres/tags » après revue d'une liste des
// 38 sous-modules du wiki manquants — l'utilisateur a choisi les 22 ci-dessous, kahlarmor/
// lotusskin/animationset COMPRIS malgré la portée « corps Warframe/Operator/Drifter » d'origine
// documentée ailleurs — décision explicite, pas une dérive de périmètre)** : `weaponskin`/
// `sugatra`/`parazonskin`/`holster` (arme), `kubrowarmor`/`kubrowcollar`/`kavatarmor`/
// `sentinelarmor`/`sentinelskin`/`moaskin`/`genemaskingkit`/`emotionmodule`/`pattern`
// (compagnon), `archwingskin`/`necramechskin`/`kdriveskin`/`railjackskin`/`landingcraftlivery`/
// `atomicyclelivery`/`kaithe` (véhicule/monture), `animationset`/`lotusskin`/`kahlarmor` (autre).
// Comptes réels vérifiés à l'enrich (regex EXACTE du parseur, pas un grep approximatif — un 1er
// sondage rapide via `curl|grep` avait sous/sur-compté plusieurs modules, ex. weaponskin 217→603
// réel, animationset 289→143 réel).
export const COSMETIC_KINDS = [
  { key: 'warframe_skin', label: 'Warframe Skins', group: 'warframe', module: 'warframeskin', frameScoped: true },
  { key: 'warframe_helmet', label: 'Warframe Helmets', group: 'warframe', module: 'warframehelmet', frameScoped: true },
  { key: 'voidshell_texture', label: 'Voidshell Textures', group: 'warframe', module: 'texture', frameScoped: false },
  { key: 'warframe_auxiliary', label: 'Deluxe Auxiliary', group: 'warframe', module: 'auxiliary', frameScoped: true },
  { key: 'armor', label: 'Armor', group: 'warframe', module: 'armor', frameScoped: false, slotField: 'Part' },
  { key: 'syandana', label: 'Syandanas', group: 'warframe', module: 'syandana', frameScoped: false },
  { key: 'ephemera', label: 'Ephemera', group: 'warframe', module: 'ephemera', frameScoped: false },
  { key: 'emblem', label: 'Emblems', group: 'warframe', module: 'emblem', frameScoped: false },
  { key: 'signa', label: 'Signa', group: 'warframe', module: 'signa', frameScoped: false },
  // Sigil (2026-08-31, demandé) : symbole placé via la section Regalia de l'Arsenal — catégorie
  // DISTINCTE d'Emblem (badge fixe) et Signa (halo au-dessus de la tête), vérifié wiki.warframe.com/
  // w/Sigils (« Unlike other Warframe cosmetics like Badges and Emblems, Sigils offer a wide range
  // of customization »). Source `Module:Sigils/data` — un module SÉPARÉ de `Module:Cosmetics/
  // data/*` (le compilateur Lua du wiki l'agrège quand même au même endroit, cf. src/cosmetics.mjs
  // pour le fetch/parsing dédié) : `module:'sigil'` ici sert juste d'étiquette, jamais utilisé pour
  // construire l'URL de fetch (cas spécial dans scripts/enrich-official.mjs).
  { key: 'sigil', label: 'Sigils', group: 'warframe', module: 'sigil', frameScoped: false },
  { key: 'operator_clothing', label: 'Clothing', group: 'operator', module: 'transferencesuit', slotField: 'Type' },
  { key: 'operator_face', label: 'Faces', group: 'operator', module: 'face' },
  { key: 'operator_facial_accessory', label: 'Facial Accessories', group: 'operator', module: 'facialaccessory', slotField: 'Type' },
  { key: 'operator_visage_ink', label: 'Visage Ink', group: 'operator', module: 'visageink' },
  // Arme (accroché à l'arme, pas au corps — hors périmètre d'origine, ajouté sur demande)
  { key: 'weapon_skin', label: 'Weapon Skins', group: 'weapon', module: 'weaponskin', frameScoped: false },
  { key: 'sugatra', label: 'Sugatra', group: 'weapon', module: 'sugatra', frameScoped: false },
  { key: 'parazon_skin', label: 'Parazon Skins', group: 'weapon', module: 'parazonskin', frameScoped: false },
  { key: 'holster', label: 'Holsters', group: 'weapon', module: 'holster', frameScoped: false },
  // Compagnon
  { key: 'kubrow_armor', label: 'Kubrow Armor', group: 'companion', module: 'kubrowarmor', frameScoped: false },
  { key: 'kubrow_collar', label: 'Kubrow Collars', group: 'companion', module: 'kubrowcollar', frameScoped: false },
  { key: 'kavat_armor', label: 'Kavat Armor', group: 'companion', module: 'kavatarmor', frameScoped: false },
  { key: 'sentinel_armor', label: 'Sentinel Armor', group: 'companion', module: 'sentinelarmor', frameScoped: false, slotField: 'Type' },
  { key: 'sentinel_skin', label: 'Sentinel Skins', group: 'companion', module: 'sentinelskin', frameScoped: false },
  { key: 'moa_skin', label: 'MOA Skins', group: 'companion', module: 'moaskin', frameScoped: false },
  // `genemaskingkit`/`pattern` couvrent Kubrow ET Kavat (+ Predasite/Vulpaphyla/Venari pour
  // `pattern`) dans le MÊME sous-module — cible dérivée du préfixe InternalName à l'enrich
  // (`petSpeciesTarget`, src/cosmetics.mjs), seule façon fiable de les distinguer.
  { key: 'gene_masking_kit', label: 'Gene-Masking Kits', group: 'companion', module: 'genemaskingkit', frameScoped: false },
  { key: 'emotion_module', label: 'Emotion Modules', group: 'companion', module: 'emotionmodule', frameScoped: false },
  { key: 'fur_pattern', label: 'Fur Patterns', group: 'companion', module: 'pattern', frameScoped: false },
  // Véhicule / monture
  { key: 'archwing_skin', label: 'Archwing Skins', group: 'vehicle', module: 'archwingskin', frameScoped: false },
  { key: 'necramech_skin', label: 'Necramech Skins', group: 'vehicle', module: 'necramechskin', frameScoped: false, slotField: 'Type' },
  { key: 'kdrive_skin', label: 'K-Drive Skins', group: 'vehicle', module: 'kdriveskin', frameScoped: false },
  { key: 'railjack_skin', label: 'Railjack Skins', group: 'vehicle', module: 'railjackskin', frameScoped: false },
  { key: 'landing_craft_livery', label: 'Landing Craft Liveries', group: 'vehicle', module: 'landingcraftlivery', frameScoped: false },
  { key: 'atomicycle_livery', label: 'Atomicycle Liveries', group: 'vehicle', module: 'atomicyclelivery', frameScoped: false },
  { key: 'kaithe_tack', label: 'Kaithe Tack', group: 'vehicle', module: 'kaithe', frameScoped: false, slotField: 'Type' },
  // Autre
  { key: 'animation_set', label: 'Animation Sets', group: 'other', module: 'animationset', frameScoped: false },
  { key: 'lotus_skin', label: 'Lotus Skins', group: 'other', module: 'lotusskin', frameScoped: false },
  { key: 'kahl_armor', label: "Kahl's Armor", group: 'other', module: 'kahlarmor', frameScoped: false, slotField: 'Type' },
];
export const COSMETIC_KIND_KEYS = COSMETIC_KINDS.map((k) => k.key);

// Moyen d'obtention : classification par mots-clés vérifiés sur des pages réelles (cf.
// src/cosmetics.mjs → classifyCosmeticAcquisition). « other » = repli honnête quand aucun signal
// n'est disponible (catégories sans table wiki dédiée), pas une classification inventée.
export const ACQUISITION_METHODS = [
  { key: 'market', label: 'Market (Platinum)' },
  { key: 'tennogen', label: 'TennoGen' },
  { key: 'prime_bundle', label: 'Prime Access / Accessories' },
  { key: 'nightwave', label: 'Nightwave' },
  { key: 'baro', label: "Baro Ki'Teer" },
  { key: 'lich', label: 'Kuva Lich / Sister of Parvos' },
  { key: 'event', label: 'Event / Operation' },
  { key: 'twitch', label: 'Twitch Drop' },
  { key: 'login', label: 'Login Reward' },
  { key: 'quest', label: 'Quest Reward' },
  { key: 'syndicate', label: 'Syndicate Standing' },
  { key: 'founders', label: 'Founders' },
  { key: 'other', label: 'Other / Unspecified' },
];
export const ACQUISITION_METHOD_LABEL = Object.fromEntries(ACQUISITION_METHODS.map((m) => [m.key, m.label]));
