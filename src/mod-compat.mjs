// src/mod-compat.mjs — Simulation de capacité (mods + arcanes) et compatibilité par catégorie.
// Pur : aucun accès DB ni réseau. Importé par server.mjs (validation + résolution) et mirroité
// (constantes seulement) côté front dans app.js, esprit MODULAR_KINDS/LOADOUT_SLOTS.
//
// Règles vérifiées sur le wiki (page Polarity + tables de coût par rang de Serration/Vitality/
// Steel Charge/Constitution…) — PAS une supposition :
//  - objet toujours supposé à rang max → capacité de base fixe par catégorie (aucun rang d'objet
//    tracké, cf. CLAUDE.md), doublée par le toggle Réacteur Orokin (front, ON par défaut) : 30/60
//    pour tout le monde, 40/80 pour le Necramech (vérifié en jeu, cf. baseCapacityFor).
//  - coût d'un mod au rang r : la MAGNITUDE augmente de 1 par rang (incrément fixe, PAS une
//    progression proportionnelle — vérifié : Serration baseDrain=4 va 4,5,6…14 à rang 10, pas
//    4→8). Les mods Aura/Stance ont un baseDrain NÉGATIF chez WFCD (Steel Charge=-4 → -4..-9,
//    la magnitude grandit aussi avec le rang) : ce signe est ce qui les distingue en pratique
//    (compat='AURA', PAS polarity='aura' — polarity reste la polarité normale du mod, ex.
//    Steel Charge est 'madurai').
//  - polarité de slot == polarité du mod → coût -50% (arrondi AU-DESSUS) ; slot polarisé mais
//    DIFFÉRENT → coût +25% (arrondi au plus proche) ; slot non polarisé → coût inchangé.
//  - slot Aura (Warframe uniquement ici, compat mod ='AURA') : le mod n'y coûte rien, il DONNE
//    de la capacité bonus (= magnitude de son coût) — doublée si la polarité correspond, réduite
//    de 20% si différente, inchangée si le slot n'est pas polarisé.

export const MOD_SLOTS = ['aura', 'stance', 'exilus', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
export const ARCANE_SLOTS = ['a1', 'a2'];
// 'omni' = polarité Universal/Any (Omni Forma, vérifié wiki : « can be applied on any slot except
// Stance » ; agit comme un JOKER — cf. polarityCost/auraBonus) : pas de mod natif de cette
// polarité, seulement des SLOTS (Forma ou natif de certaines Warframes, ex. Sirius & Orion).
export const POLARITIES = ['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga', 'umbra', 'omni'];

// Capacité de base AVANT réacteur Orokin (le réacteur double, cf. applyReactor) : 30 pour tout le
// monde SAUF le Necramech (40, vérifié en jeu — rank max 40 au lieu de 30, capacité mise à
// l'échelle différemment du reste, PAS une simple extrapolation de la formule standard). Avec le
// toggle Réacteur activé PAR DÉFAUT (cf. app.js wf_reactor), le Necramech affiche donc 80 au lieu
// des 60 de tout le monde — c'est là le vrai "plus de capacité" du Necramech (le Kavat/Kubrow lui
// reste à 30/60 comme tout le monde, SON exception est le nombre de SLOTS, pas la capacité, cf.
// modSlotsFor ci-dessous).
export const BASE_CAPACITY_DEFAULT = 30;
export const BASE_CAPACITY_NECRAMECH = 40;
// Kuva/Tenet/Coda (armes de Lich/Sœur/collectrices) : rang max 40 au lieu de 30 (vérifié wiki —
// jusqu'à 5 Forma poussent le plafond de rang par paliers de 2, cette app suppose l'objet toujours
// à rang max, cf. baseCapacityFor Necramech). Détecté par préfixe du nom (catalogue WFCD les
// nomme systématiquement "Kuva X"/"Tenet X"/"Coda X"), pas de champ WFCD dédié. Un « Dual » (arme
// à 2 mains, ex. « Dual Coda Torxica ») VIENT AVANT le préfixe — bug réel corrigé (2026-08-30,
// trouvé en développant l'import d'inventaire complet : le fingerprint brut confirmait un vrai
// bonus Valence sur cette arme, la regex la ratait) : `(?:Dual\s+)?` optionnel devant.
export const BASE_CAPACITY_KUVA_TENET_CODA = 40;
export function isKuvaTenetCoda(name) {
  return /^(?:Dual\s+)?(Kuva|Tenet|Coda)\s/.test(name || '');
}
export function baseCapacityFor(category, name) {
  if (isKuvaTenetCoda(name)) return BASE_CAPACITY_KUVA_TENET_CODA;
  return category === 'Necramech' ? BASE_CAPACITY_NECRAMECH : BASE_CAPACITY_DEFAULT;
}

// ---------- Bonus Valence (Kuva/Tenet/Coda) ----------
// Chaque arme Kuva/Tenet/Coda possédée porte un bonus de dégâts propre (choisi/roulé, affiné par
// Valence Fusion en jeu) : UN type de dégât + une magnitude 0-60% du total de dégâts de base de
// l'arme, ajoutée à la base AVANT combinaison des éléments de mods (vérifié : les mods élémentaires
// scalent bien depuis cette base augmentée, forums Warframe officiels). Stocké par arme sur
// `user_item` (propriété de l'exemplaire, pas d'un build) — cf. docs/build-creator.md.
export const KUVA_BONUS_ELEMENTS = [
  'impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin',
  'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive',
];
export const KUVA_BONUS_MAX_PCT = 60;
// Le roll ne descend jamais sous 25% en jeu (Valence Fusion affine seulement vers le haut,
// 25→60) — plancher demandé par l'utilisateur, remplace l'ancien plancher à 0.
export const KUVA_BONUS_MIN_PCT = 25;
// Réacteur Orokin : double la capacité de base (PAS le coût des mods). Toggle front, activé par
// défaut (cf. app.js wf_reactor) — reproduit donc exactement les anciens 60/120 par défaut pour
// tout ce qui n'est pas Necramech.
export function applyReactor(base, reactorOn) {
  return reactorOn ? base * 2 : base;
}

// Disposition des slots de mod par catégorie (vérifié en jeu + recoupé wiki/TheGamer, cf.
// CLAUDE.md) : standard = Aura (Warframe seulement, cf. app.js showAura) + Stance (Melee/zaw
// seulement, cf. app.js showStance — rangée dédiée hors capacité des 8 généraux, PAS un mod comme
// un autre : un mod de Stance N'ENTRE QUE dans ce slot, jamais dans un slot général, cf.
// isStanceMod) + Exilus + 8 généraux ; Necramech = 12 slots TOUS généraux (PAS d'Aura ni
// d'Exilus/Stance — wiki : "Necramechs feature 12 mod slots", aucune mention d'Exilus/Aura) ;
// COMPAGNON (créature, category='Pet' quel que soit le type OU category='Sentinel'∧type='Sentinels')
// = 10 slots TOUS généraux, NI Aura NI Exilus (capture d'écran Smeeta/Adarza Kavat + « Every
// Sentinel has access to ten mod slots and a weapon socket » / « All beast variants have ten mod
// slots and no weapon socket », TheGamer — corrigé 2026-08-10 : la Sentinelle (Carrier/Helios/…)
// était À TORT sur la disposition standard Exilus+8, signalé par l'utilisateur sur Helios).
// Beast Claws (category='Pet', type='BeastClaws', arme innée des compagnons Beast depuis la
// Companion Rework Phase 2, U37) = 1 slot Posture (équivalent Stance, polarité Penjaga FIGÉE en
// jeu, jamais Forma-able — approximation assumée : cette app le laisse Forma-able comme un Stance
// normal, cf. nativePolarityFor) + 8 généraux, PAS d'Exilus (vérifié wiki Claws (Beast) : aucune
// mention d'Exilus, contrairement à la créature ; capacité 30 base ×2 TOUJOURS, catalyseur Orokin
// intégré d'origine — cf. app.js état forcé).
// Necramech EXALTED (Arquebex/Ironbride, category='Exalted' comme toute exaltée — indiscernable
// par category/type seul, cf. exaltedCompatType) : 8 slots généraux SEULEMENT, PAS d'Aura/Stance/
// Exilus. Vérifié wiki.warframe.com/w/Arquebex (« 8 general mod slots ») + wiki.warframe.com/w/
// Exalted_Weapon (« The documentation makes no mention of Exilus slots for Arquebex (Voidrig) or
// Ironbride (Bonewidow) ») — contrairement aux exaltées de FRAME (Primary/Secondary exaltées ont
// désormais un Exilus, mêlées en avaient déjà un, cf. repli par défaut ci-dessous).
export const NECRAMECH_EXALTED_NAMES = new Set(['Arquebex', 'Ironbride']);
// Jade (Warframe) : passif unique, DEUX emplacements d'Aura (« the first Warframe to have two
// Aura mod slots as her unique passive », wiki) — vérifié aussi sur un vrai dump d'inventaire
// (`item.Polarity.length` = 11 chez elle contre 10 pour toute autre Warframe standard, soit
// 8 généraux + 2 Aura + Exilus). AUCUNE autre Warframe connue à ce jour n'a ce passif — clé =
// nom, comme NECRAMECH_EXALTED_NAMES (2026-09-04, trouvé en vérifiant les slots avant le chantier
// d'import de loadouts, sur demande explicite de l'utilisateur).
export const DOUBLE_AURA_NAMES = new Set(['Jade']);
// Bug réel corrigé (2026-09-01, checkup mods/configs) : l'ARME de la sentinelle (Sweeper/Deconstructor/
// Stinger/…, category='Sentinel'∧type='SentinelWeapons') tombait sur le gabarit ARME par défaut
// (aura/stance/exilus+8 généraux) faute de branche dédiée — jamais l'Aura/Stance (masquées côté front
// par showAura/showStance) mais l'Exilus restait montrée à tort. Vérifié wiki (recherche externe,
// page Exilus Weapon Adapter : « Primary, Secondary or Melee weapon » seulement, ET confirmation
// directe « Robotic weapons do not possess an Exilus slot and cannot equip Arcane Enhancements » —
// cohérent avec ARCANE_SLOT_COUNT['Sentinel|SentinelWeapons']=0 déjà correct). 8 généraux seuls,
// même compte que Necramech Exalted (même famille « arme robotique sans Exilus »).
export function modSlotsFor(category, type, name) {
  const gen = (n) => Array.from({ length: n }, (_, i) => `s${i + 1}`);
  if (category === 'Exalted' && NECRAMECH_EXALTED_NAMES.has(name)) return gen(8);
  if (category === 'Necramech') return gen(12);
  if (category === 'Pet' && type === 'BeastClaws') return ['posture', ...gen(8)];
  if (category === 'Pet') return gen(10);
  if (category === 'Sentinel' && type === 'Sentinels') return gen(10);
  if (category === 'Sentinel' && type === 'SentinelWeapons') return gen(8);
  // Tektolyst Artifact (arme de Focus School, category='Focus', synthétique — cf. enrich-official.mjs
  // 2b-quinquies) : « 5 mod slots and 1 arcane slot » (wiki), tous généraux, ni Aura/Stance/Exilus.
  if (category === 'Focus' && type === 'TektolystArtifact') return gen(5);
  // Amp : AUCUN mod en jeu, arcanes seules (cf. MODULAR_MOD_COMPAT.amp=[]) — gabarit VIDE, pas le
  // gabarit arme par défaut qui poserait 11 slots structurellement inutilisables (2026-08-31,
  // trouvé en généralisant le tri des tags « Build gaps » par structure réelle plutôt que par kind).
  if (category === 'Amp') return [];
  // Archwing : 3 gabarits DISTINCTS trouvés faux en vérifiant contre un vrai dump d'inventaire
  // (2026-09-04) — la frame ET les 2 armes tombaient sur le gabarit ARME par défaut (aura/stance/
  // exilus+8 généraux), qui ne s'applique à AUCUN des trois : la frame vérifiée à 8 généraux SEULS
  // (`item.Polarity.length`=8 sur un Archwing réellement forma, zéro Aura/Stance/Exilus — cohérent
  // avec `ARCANE_SLOT_COUNT['Archwing|SpaceSuits']=0` déjà correct) ; Arch-Gun/Arch-Melee à 8
  // généraux + Exilus AFFICHÉ À TORT (confirmé sur plusieurs vraies armes : jamais un seul mod
  // Exilus équipé au-delà des 8 mods normaux, alors que le gabarit par défaut l'offrait) — cohérent
  // avec la page wiki Exilus Weapon Adapter (« Primary, Secondary or Melee weapon » seulement, les
  // armes d'Archwing exclues, même raisonnement que pour l'arme de sentinelle ci-dessus).
  if (category === 'Archwing' && type === 'SpaceSuits') return gen(8);
  if (category === 'Archwing' && (type === 'SpaceGuns' || type === 'SpaceMelee')) return gen(8);
  if (DOUBLE_AURA_NAMES.has(name)) return ['aura', 'aura2', 'stance', 'exilus', ...gen(8)];
  return ['aura', 'stance', 'exilus', ...gen(8)];
}
// Un slot est-il de TYPE Aura (bonus de capacité, réservé aux mods compat='AURA') ? 'aura2' =
// 2ᵉ emplacement de Jade SEULE (DOUBLE_AURA_NAMES ci-dessus) — partagé partout où 'aura' pilotait
// un comportement spécial (capacité, filtrage du picker, rendu du rack), jamais un slot général.
export function isAuraSlotKey(slot) { return slot === 'aura' || slot === 'aura2'; }
// Catégorie CATALOGUE à passer à `modSlotsFor`/`cleanModLoadout`/`resolveModLoadout` pour UN
// modulaire donné — kitgun/zaw gardent le gabarit ARME standard (`null` → aura/stance/exilus/8
// généraux, showAura/showStance filtrés côté front par kind) ; hound/moa SONT des compagnons
// robotiques (vérifié wiki : même famille que Sentinelles/Kavat pour la disposition de mods) →
// MÊME gabarit qu'un compagnon catalogue ('Pet' → 10 généraux, NI Aura NI Exilus NI Stance),
// demandé « prends le même modèle que pour les companion (pas d'exilus/10 mods) » 2026-08-31 ;
// amp → gabarit VIDE (aucun mod en jeu, cf. ci-dessus).
export function modularSlotCategory(kind) {
  if (kind === 'hound' || kind === 'moa') return 'Pet';
  if (kind === 'amp') return 'Amp';
  return null;
}
// Un mod de Stance (`mod.type==='Stance Mod'`, WFCD) — jamais `compat` (les Stances sont taggées
// par sous-type d'arme comme les mods normaux, cf. MOD_COMPAT['Melee|*']). N'entre QUE dans le
// slot 'stance' dédié, jamais dans un slot général/Exilus (vérifié en jeu).
export function isStanceMod(mod) {
  return !!(mod && (mod.type || '').toUpperCase() === 'STANCE MOD');
}
// Un mod de Posture (`mod.type==='Posture Mod'`, WFCD) : équivalent Stance pour les Beast Claws
// (compat='Claws' comme les mods de dégâts, distingué uniquement par `type` — même mécanique
// qu'isStanceMod). N'entre QUE dans le slot 'posture' dédié.
export function isPostureMod(mod) {
  return !!(mod && (mod.type || '').toUpperCase() === 'POSTURE MOD');
}

const DEFAULT_FUSION_LIMIT = 5;
const DEFAULT_ARCANE_MAX_RANK = 5;

// Coût d'un mod au rang `rank` (0..fusionLimit) : la magnitude (|baseDrain|) augmente de 1 par
// rang, dans le sens du signe de baseDrain (positif pour un mod normal, négatif pour une Aura).
export function modDrain(baseDrain, fusionLimit, rank) {
  const limit = fusionLimit > 0 ? fusionLimit : DEFAULT_FUSION_LIMIT;
  const r = Math.min(Math.max(rank || 0, 0), limit);
  const base = baseDrain || 0;
  const sign = base < 0 ? -1 : 1;
  return sign * (Math.abs(base) + r);
}

// Coût réel dans le slot, après polarité : match → -50% (arrondi au-dessus) ; slot polarisé
// différent → +25% (arrondi au plus proche) ; slot non polarisé → inchangé. Slot Omni = JOKER,
// match (−50%) pour TOUT mod SAUF Umbra → NEUTRE (inchangé, ni bonus ni malus — vérifié wiki :
// « Placing an Umbral mod in an Omni slot is not considered a polarity mismatch… will not
// increase the capacity cost… doesn't receive the matching polarity bonus either »).
export function polarityCost(drain, slotPolarity, modPolarity) {
  if (!slotPolarity) return drain;
  if (slotPolarity === 'omni') return modPolarity === 'umbra' ? drain : Math.ceil(drain / 2);
  if (slotPolarity === modPolarity) return Math.ceil(drain / 2);
  return Math.round(drain * 1.25);
}

// Capacité bonus donnée par un mod posé en slot Aura (drain déjà négatif pour un vrai mod Aura,
// cf. modDrain) : match → doublée ; slot polarisé différent → -20% ; slot non polarisé → inchangée.
// Renvoie toujours une valeur POSITIVE à ajouter au pool de capacité. Omni : ×2 sauf Umbra → neutre.
export function auraBonus(drain, slotPolarity, modPolarity) {
  const mag = Math.abs(drain);
  if (!slotPolarity) return mag;
  if (slotPolarity === 'omni') return modPolarity === 'umbra' ? mag : mag * 2;
  if (slotPolarity === modPolarity) return mag * 2;
  return Math.round(mag * 0.8);
}

// Un compagnon-créature (Sentinelle/Pet, PAS Beast Claws) a 4 slots généraux NATIVEMENT polarisés
// Penjaga en jeu, sans qu'aucune Forma n'y soit jamais posée (wiki.warframe.com/w/Precept :
// « there being four matching-polarity slots on every companion ») — le dump d'inventaire ne liste
// donc JAMAIS d'entrée `Polarity[]` pour ces slots (contrairement à une vraie Forma joueur), stocké
// ici `slotPolarity:null`. 2026-09-07, signalé sur 4 captures réelles (Helios Prime/Nautilus
// Prime/Oxylus/Smeeta Kavat) : Targeting Receptor et Assault Mode (mods Penjaga en slot `null`
// stocké) montrent en jeu le coût d'un MATCH, pas le coût brut que l'app calculait avant ce
// correctif. **Portée non totalement tranchée** : le wiki dit EXACTEMENT 4 slots natifs par
// compagnon, mais aucune donnée disponible ne permet de savoir LESQUELS parmi les 10 slots
// généraux — appliqué ici à TOUT slot `null` tenant un mod Penjaga (pas seulement 4), hypothèse la
// plus simple cohérente avec les captures disponibles (aucun contre-exemple observé où un tel slot
// afficherait le coût brut) mais NON prouvée au-delà de 4 occurrences simultanées sur un même
// compagnon — à resserrer si un jour un contre-exemple est signalé. Sert UNIQUEMENT au calcul du
// coût, jamais à la `polarity` renvoyée par le serveur (icône affichée côté front reste pilotée par
// son propre `costPolarity`, calculé séparément en app.js) — cf. le 3ᵉ correctif de la même session
// (repli natif Equinox/Hildryn, faux sur 2 vrais comptes) : deviner une polarité pour l'AFFICHER
// s'est déjà révélé risqué, deviner un coût CONFIRMÉ par capture réelle est une garantie différente,
// plus forte.
export function companionCreaturePenjagaCost(category, type, slotPolarity, modPolarity) {
  if (slotPolarity || modPolarity !== 'penjaga') return slotPolarity;
  const isCompanionCreature = (category === 'Sentinel' && type === 'Sentinels') || (category === 'Pet' && type !== 'BeastClaws');
  return isCompanionCreature ? 'penjaga' : slotPolarity;
}

export function fusionLimitOf(mod) { return (mod && mod.fusion_limit > 0) ? mod.fusion_limit : DEFAULT_FUSION_LIMIT; }
export function arcaneMaxRankOf(arcane) { return (arcane && arcane.max_rank > 0) ? arcane.max_rank : DEFAULT_ARCANE_MAX_RANK; }

// ---------- Compatibilité mod/arcane par catégorie d'objet ----------
// `mod.compat` est hétérogène (casse mixte, noms d'arme précis pour les augments) : on matche
// en MAJUSCULES sur un petit bucket par catégorie, toujours complété par les mods spécifiques à
// l'objet (compat === base_name de l'item) côté appelant. Approximatif sur les sous-types d'armes
// (item.type ne distingue pas Rifle/Shotgun/Sniper au sein de Primary) — assumé, cf. CLAUDE.md.
const MOD_COMPAT = {
  'Warframe|Suits': ['WARFRAME'],
  'Primary|LongGuns': ['RIFLE', 'SHOTGUN', 'SNIPER', 'BOW', 'PRIMARY', 'TOME', 'ASSAULT RIFLE', 'RIFLE (NO AOE)'],
  'Secondary|Pistols': ['PISTOL', 'SECONDARY', 'PISTOL (NO AOE)', 'THROWN'],
  // Mods normaux ET de Stance sont taggés par SOUS-TYPE d'arme chez WFCD (compat='Nikanas',
  // 'Polearms'…), jamais 'MELEE' — les Stances en particulier n'ont AUCUNE entrée compat='MELEE'.
  // item.type ne distingue pas le sous-type au sein de Melee (même approximation que Primary/
  // Secondary, cf. commentaire de modCompatTags) → bucket élargi à tous les sous-types connus.
  'Melee|*': ['MELEE', 'CLAWS', 'THROWN MELEE', 'ASSAULT SAW', 'BAYONET', 'BLADE AND WHIP',
    'DAGGERS', 'DUAL DAGGERS', 'DUAL NIKANAS', 'DUAL SWORDS', 'FISTS', 'GLAIVES', 'GUNBLADE',
    'HAMMERS', 'HEAVY BLADE', 'HEAVY SCYTHE', 'MACHETES', 'NIKANAS', 'NUNCHAKU', 'POLEARMS',
    'RAPIERS', 'SCYTHES', 'SPARRING', 'STAVES', 'SWORD AND SHIELD', 'SWORDS', 'TONFAS',
    'TWO-HANDED NIKANA', 'WARFANS', 'WHIPS'],
  'Archwing|SpaceSuits': ['ARCHWING'],
  'Archwing|SpaceGuns': ['ARCHGUN'],
  'Archwing|SpaceMelee': ['ARCHMELEE'],
  // Bug réel corrigé (2026-09-01, checkup mods/configs) : 'ROBOTIC' vivait ICI (Necramech) mais
  // vérifié en base — AUCUN mod type='Necramech Mod' ne porte compat='ROBOTIC' (les vrais mods de
  // Necramech portent tous compat='Necramech' seul) ; ce tag n'appariait donc que 11 Companion Mod
  // (Vacuum/Guardian/Sanctuary/Medi-Ray/Odomedic/Coolant Leak/Shield Charger/Spare Parts/Anti-Grav
  // Array/Manifold Bond/Accelerated Deflection) — les préceptes de SENTINELLE robotique, qui du
  // coup n'apparaissaient JAMAIS dans le picker d'une vraie Sentinelle (bucket ci-dessous) tout en
  // polluant celui de tout Necramech. 'ROBOTIC' déplacé vers 'Sentinel|Sentinels' (sa vraie place,
  // Vacuum étant l'un des mods les plus emblématiques du jeu) ; Necramech garde 'NECRAMECH' seul.
  'Necramech|MechSuits': ['NECRAMECH'],
  'Sentinel|Sentinels': ['SENTINEL', 'COMPANION', 'ROBOTIC'],
  'Sentinel|SentinelWeapons': ['SENTINEL'],
  'Pet|*': ['COMPANION', 'BEAST'],
  // Beast Claws (arme innée, cf. modSlotsFor) : pool DISTINCT de la créature (compat='Claws' —
  // vérifié wiki Beast_Claws_Mods, ~28 mods universels dessus + 3 restreints par lignée, cf.
  // beastClawsCompatTags). Aucun chevauchement avec COMPANION/BEAST (préceptes de la créature).
  'Pet|BeastClaws': ['CLAWS'],
  // 'Focus|TektolystArtifact' : PAS d'entrée ici à dessein — les 20 mods dédiés portent tous
  // compat='ANY' chez WFCD (vérifié wiki : universels aux 5 artefacts), donc déjà couverts par
  // ALWAYS_MOD_COMPAT ci-dessous. Restriction réelle faite par `type` côté SQL, cf.
  // routes/catalog.mjs (typeFilter isTektolyst) — un mod normal compat='ANY' d'une autre catégorie
  // ne pourrait de toute façon pas franchir ce typeFilter.
};
const ALWAYS_MOD_COMPAT = ['ANY', 'UNIVERSAL'];

// Sous-type d'arme WFCD (`item.weapon_class`, capturé enrich depuis WFCD Primary/Secondary.json,
// cf. wfcdBaseStats/scripts/enrich-official.mjs) -> tag(s) `mod.compat` exact(s). item.type
// (productCategory officiel, ex. 'LongGuns') ne distingue PAS Rifle/Shotgun/Sniper/Bow au sein de
// Primary (cf. MOD_COMPAT ci-dessus) — signalé par l'utilisateur sur Acceltra (Shotgun) qui
// recevait aussi mods Sniper/Rifle. weapon_class comble ça pour Primary/Secondary uniquement
// (Melee n'a pas d'équivalent fiable côté WFCD, cf. docs/build-creator.md). Type non mappé
// (Launcher, Tome, absent — base non ré-enrichie) -> repli sur le bucket large existant.
// Rifle a besoin des DEUX tags : WFCD range les mods de mutation de munitions ("Rifle Ammo
// Mutation") sous compat='Assault Rifle', séparément des mods de dégâts ("Metal Auger",
// "Wildfire"…) sous compat='Rifle' — vérifié sur l'export Mods.json, pas une supposition.
// Throwing (Kunai/Despair/Hikou…) : un seul mod WFCD porte réellement compat='Thrown'
// (Concealed Explosives) — les mods de dégâts standard (Hornet Strike, Target Cracker…)
// s'équipent bel et bien dessus en jeu mais restent tagués compat='Pistol' chez WFCD (pas de
// bucket dédié) : garder PISTOL en plus de THROWN, sinon quasi tout le pool secondaire disparaît.
const WEAPON_CLASS_TAG = {
  Rifle: ['RIFLE', 'ASSAULT RIFLE'], Shotgun: ['SHOTGUN'], Sniper: ['SNIPER'], Bow: ['BOW'],
  Pistol: ['PISTOL'], 'Dual Pistols': ['PISTOL'], Throwing: ['PISTOL', 'THROWN'],
  Tome: ['TOME'], // Noctua (Dagath) : tome/grimoire, mods compat='Tome' (cf. EXALTED_WEAPON_COMPAT)
};

// ---------- Armes exaltées (compat mods) ----------
// Une exaltée porte category='Exalted' (regroupement arsenal + liens frame, cf. src/links.mjs),
// mais pour la COMPAT mods elle se comporte comme sa VRAIE classe d'arme. Aucune source WFCD/
// officielle ne donne le sous-type (type='SpecialItems'/'Exalted Weapon', weapon_class=null,
// vérifié) : le seul signal fiable est `base_stats.kind` (melee vs gun) + cette table curée pour
// le sous-type des GUNS (dérivé du suffixe unique_name / frame porteuse — vérifié wiki). Clé =
// base_name (les Prime partagent le base_name). Melee absent de la table → bucket Melee ; gun
// absent → repli Rifle (Primary). Arcane : PAS de mapping ici, `arcaneSlotsFor` lit directement
// `ARCANE_SLOT_COUNT['Exalted|SpecialItems']` sur la catégorie BRUTE de l'objet (1 slot, comme une
// arme normale — corrigé 2026-09-04, cf. commentaire de ARCANE_SLOT_COUNT).
const EXALTED_WEAPON_COMPAT = {
  'Artemis Bow':      { category: 'Primary',   type: 'LongGuns',  weaponClass: 'Bow' },    // Ivara
  Glory:              { category: 'Primary',   type: 'LongGuns',  weaponClass: 'Sniper' }, // Cyte-09 (Choir)
  Neutralizer:        { category: 'Primary',   type: 'LongGuns',  weaponClass: 'Sniper' }, // Frumentarius (ExaltedSniper)
  Lizzie:             { category: 'Primary',   type: 'LongGuns',  weaponClass: 'Rifle' },  // Temple (ExaltedGuitar)
  'Dex Pixia':        { category: 'Secondary', type: 'Pistols',   weaponClass: 'Pistol' }, // Titania
  Regulators:         { category: 'Secondary', type: 'Pistols',   weaponClass: 'Pistol' }, // Mesa
  'Balefire Charger': { category: 'Secondary', type: 'Pistols',   weaponClass: 'Pistol' }, // Hildryn
  Noctua:             { category: 'Secondary', type: 'Pistols',   weaponClass: 'Tome' },   // Dagath (tome→secondary)
  Arquebex:           { category: 'Archwing',  type: 'SpaceGuns',   weaponClass: null },   // Voidrig (Arch-Gun)
  // Ironbride (Bonewidow) : AUCUNE entrée avant ce fix → repli melee générique (kind='melee'),
  // signalé par l'utilisateur (« les mods proposés ne sont pas les bons ») — vérifié wiki :
  // c'est une arme Archmelee (Necramech Pressure Point/Fury/Reach/Intensify la buffent, pas les
  // mods mêlée standards), même bucket que les vraies armes Arch-Melee (Prisma Dual Cleavers…).
  Ironbride:          { category: 'Archwing',  type: 'SpaceMelee', weaponClass: null },   // Bonewidow (Arch-Melee)
};
// (category, type, weaponClass) EFFECTIFS d'une exaltée pour la compat mods. `kind` = base_stats.kind
// ('melee'/'gun', null si base_stats absent). Table d'abord, puis repli par kind.
export function exaltedCompatType(baseName, kind) {
  const m = EXALTED_WEAPON_COMPAT[baseName];
  if (m) return m;
  if (kind === 'gun') return { category: 'Primary', type: 'LongGuns', weaponClass: 'Rifle' };
  return { category: 'Melee', type: '*', weaponClass: null }; // exaltées mêlée (majorité)
}

// ---------- Armes de sentinelle (compat mods) ----------
// Une arme de sentinelle porte category='Sentinel'/type='SentinelWeapons' (regroupement arsenal +
// possession implicite via la sentinelle, cf. src/links.mjs), mais pour la COMPAT mods elle se
// comporte comme sa VRAIE classe d'arme (vérifié wiki, phrase « This weapon accepts X Mods ») :
// la plupart = Rifle ; Sweeper = Shotgun ; Burst Laser/Prisma = Pistol ; Deconstructor = Melee
// (glaive, mods mêlée + thrown). WFCD ne donne AUCUN sous-type exploitable (weapon_class=null,
// base_stats.kind='gun' pour TOUTES, Deconstructor incluse) → table curée par base_name. Clé =
// base_name (les Prime partagent le base_name ; « Prime Laser Rifle »/« Prisma Burst Laser » ont
// leur propre base_name). Non listée → repli Rifle (le cas majoritaire).
const SENTINEL_WEAPON_COMPAT = {
  Sweeper:              { category: 'Primary',   type: 'LongGuns', weaponClass: 'Shotgun' },
  'Burst Laser':        { category: 'Secondary', type: 'Pistols',  weaponClass: 'Pistol' },
  'Prisma Burst Laser': { category: 'Secondary', type: 'Pistols',  weaponClass: 'Pistol' },
  Deconstructor:        { category: 'Melee',     type: '*',        weaponClass: null },
  // Vulklok = sniper-rifle (accepte mods Rifle ET Sniper) → mappé Rifle (pool principal) ; les
  // mods Sniper-exclusifs (rares) ne sont pas proposés — limitation assumée.
};
// (category, type, weaponClass) EFFECTIFS d'une arme de sentinelle pour la compat mods. Repli Rifle
// pour Deth Machine Rifle / Laser Rifle / Prime Laser Rifle / Artax / Stinger / Verglas / Vulklok.
export function sentinelWeaponCompatType(baseName) {
  return SENTINEL_WEAPON_COMPAT[baseName] || { category: 'Primary', type: 'LongGuns', weaponClass: 'Rifle' };
}

// ---------- Beast Claws (compat mods par lignée) ----------
// ~28 mods de Claws sont universels (compat='CLAWS' seul, cf. MOD_COMPAT['Pet|BeastClaws']) ; 3
// sont restreints à une lignée (wiki Beast_Claws_Mods, table "Mods") : Mecha Overdrive (compat
// WFCD='Kubrow Claws'), Swipe (compat='Kavat Claws'), Strain Fever (compat='Helminth Claws').
// Predasite et Vulpaphyla n'ont AUCUN mod qui leur soit propre — le wiki les regroupe dans les
// MÊMES tableaux de stats que Kubrow (Predasite) et Kavat (Vulpaphyla, Venari) → ils héritent du
// pool de LEUR groupe (vérifié : "Predasites... Kubrows" même section, "Vulpaphyla... Kavats" même
// section). Clé = nom du COMPAGNON PORTEUR (pas celui de l'arme Claws elle-même).
const CLAWS_FAMILY = {
  'Chesa Kubrow': 'KUBROW CLAWS', 'Huras Kubrow': 'KUBROW CLAWS', 'Raksa Kubrow': 'KUBROW CLAWS',
  'Sahasa Kubrow': 'KUBROW CLAWS', 'Sunika Kubrow': 'KUBROW CLAWS', 'Helminth Charger': 'KUBROW CLAWS',
  'Vizier Predasite': 'KUBROW CLAWS', 'Pharaoh Predasite': 'KUBROW CLAWS', 'Medjay Predasite': 'KUBROW CLAWS',
  'Adarza Kavat': 'KAVAT CLAWS', 'Smeeta Kavat': 'KAVAT CLAWS', 'Vasca Kavat': 'KAVAT CLAWS',
  'Sly Vulpaphyla': 'KAVAT CLAWS', 'Crescent Vulpaphyla': 'KAVAT CLAWS', 'Panzer Vulpaphyla': 'KAVAT CLAWS',
};
// Tags de compat SUPPLÉMENTAIRES (au-delà de MOD_COMPAT['Pet|BeastClaws']) pour l'arme Claws d'UN
// compagnon donné — `parentName` = nom du compagnon PORTEUR (pas celui de l'arme). Compagnon non
// listé (Venari/Venari Prime, hors périmètre — cf. src/links.mjs) → aucun tag additionnel.
export function beastClawsCompatTags(parentName) {
  const fam = CLAWS_FAMILY[parentName];
  const tags = fam ? [fam] : [];
  if (parentName === 'Helminth Charger') tags.push('HELMINTH CLAWS');
  return tags;
}

// ---------- Créature compagnon (compat mods par espèce) ----------
// Au-delà du pool universel `Pet|*` (COMPANION/BEAST) et des préceptes exclusifs à UNE race (compat
// === base_name, résolus par `baseName` côté appelant), WFCD a aussi des pools par ESPÈCE, compat
// distincts les uns des autres, vérifiés en base : 'Kubrow' (Mecha Recharge), 'Kavat' (Pounce, Tek
// Enhance…), 'PREDASITE' (Volatile Parasite), 'VULPAPHYLA' (Martyr Symbiosis) — 4 pools SÉPARÉS,
// aucun chevauchement (Predasite/Vulpaphyla n'héritent PAS du pool Kubrow/Kavat ici, à la différence
// des mods de Claws où le wiki confirme l'héritage — cf. CLAWS_FAMILY, table distincte à dessein).
const PET_SPECIES = {
  'Chesa Kubrow': 'KUBROW', 'Huras Kubrow': 'KUBROW', 'Raksa Kubrow': 'KUBROW',
  'Sahasa Kubrow': 'KUBROW', 'Sunika Kubrow': 'KUBROW', 'Helminth Charger': 'KUBROW',
  'Adarza Kavat': 'KAVAT', 'Smeeta Kavat': 'KAVAT', 'Vasca Kavat': 'KAVAT',
  'Vizier Predasite': 'PREDASITE', 'Pharaoh Predasite': 'PREDASITE', 'Medjay Predasite': 'PREDASITE',
  'Sly Vulpaphyla': 'VULPAPHYLA', 'Crescent Vulpaphyla': 'VULPAPHYLA', 'Panzer Vulpaphyla': 'VULPAPHYLA',
};
// Tags de compat SUPPLÉMENTAIRES pour LA CRÉATURE (pas son arme Claws) selon son espèce — `name` =
// nom du compagnon lui-même. Venari/Venari Prime (SpecialItems, hors espèce classique) → aucun tag
// additionnel (garde le pool universel + ses préceptes propres via baseName).
export function petCompatTags(name) {
  const sp = PET_SPECIES[name];
  return sp ? [sp] : [];
}

const MODULAR_MOD_COMPAT = {
  // kitgun N'EST PLUS ICI (2026-08-31) : géré par une branche dédiée de modularModCompatTags,
  // gripClass-aware (Rifle si Primary, Pistol si Secondary) — cf. KITGUN_CLASS_MOD_COMPAT.
  // Zaw = mêlée aux yeux du picker (showStance déjà vrai pour ce kind, cf. app.js) mais 'MELEE'
  // SEUL ne donnait accès à AUCUNE Stance (bug corrigé 2026-08-31, signalé « avoir accès aux
  // stances équipables ») : les Stances sont taggées par SOUS-TYPE d'arme chez WFCD (Polearms,
  // Nikanas…), JAMAIS compat='MELEE' (cf. commentaire de MOD_COMPAT['Melee|*'] ci-dessus, vérifié
  // en base — 0 stance sur 'MELEE', ~91 mods de dégât génériques dessus par contre). Repris le
  // MÊME bucket élargi qu'une arme de mêlée catalogue (item.type ne distingue pas non plus le
  // sous-type réel d'un Zaw — quel Grip/Link produit quel sous-type n'est pas modélisé ici,
  // même approximation assumée que pour Melee|*).
  zaw: MOD_COMPAT['Melee|*'],
  moa: ['MOA', 'COMPANION'],
  // Hound : pool COMPANION universel + 'HOUND' (compat WFCD réel, vérifié en base — les 9 mods
  // « Audit »/« Denial »/« Prospectus » que le wiki décrit comme accordés PAR le Head/Bracket/
  // Stabilizer choisi apparaissent aussi dans le picker général comme le reste des precepts de
  // compagnon, cf. MOA — cette app ne modélise pas le lien "precept fixé par la pièce" pour aucun
  // modulaire, esprit cohérent avec kitgun/zaw/amp).
  hound: ['HOUND', 'COMPANION'],
  amp: [], // les amps ne prennent pas de mods en jeu, seulement des arcanes
};

// Tags `mod.compat` (MAJUSCULES) acceptés pour un item d'arsenal donné. `weaponClass` (optionnel,
// Primary/Secondary seulement) restreint au sous-type réel de l'arme quand connu (cf.
// WEAPON_CLASS_TAG) — sinon repli sur le bucket large habituel.
export function modCompatTags(category, type, weaponClass) {
  const specific = (category === 'Primary' || category === 'Secondary') ? WEAPON_CLASS_TAG[weaponClass] : null;
  if (specific) return [...specific, category.toUpperCase(), ...ALWAYS_MOD_COMPAT];
  const tags = MOD_COMPAT[`${category}|${type}`] || MOD_COMPAT[`${category}|*`] || [];
  return [...tags, ...ALWAYS_MOD_COMPAT];
}
// Idem pour un objet modulaire (kitgun/zaw/moa/amp). `gripClass` (optionnel, kitgun SEUL) :
// le Grip choisi détermine si l'assemblage est une arme Primary ou Secondary (vérifié wiki
// Kitgun, cf. kitgunGripClass/src/modular.mjs) — repli 'secondary' si absent (Grip pas encore
// choisi/pièce hors catalogue : comportement identique à AVANT ce correctif, jamais cassant).
const KITGUN_CLASS_MOD_COMPAT = { primary: WEAPON_CLASS_TAG.Rifle, secondary: WEAPON_CLASS_TAG.Pistol };
export function modularModCompatTags(kind, gripClass) {
  if (kind === 'kitgun') return [...KITGUN_CLASS_MOD_COMPAT[gripClass] || KITGUN_CLASS_MOD_COMPAT.secondary, ...ALWAYS_MOD_COMPAT];
  const tags = MODULAR_MOD_COMPAT[kind] || [];
  return tags.length ? [...tags, ...ALWAYS_MOD_COMPAT] : [];
}

const ARCANE_COMPAT = {
  'Warframe|Suits': ['WARFRAME ARCANE'],
  'Primary|LongGuns': ['PRIMARY ARCANE', 'BOW ARCANE', 'SHOTGUN ARCANE'],
  'Secondary|Pistols': ['SECONDARY ARCANE'],
  'Melee|*': ['MELEE ARCANE'],
  // Arch-Gun déployé au sol (Gravimag) = arme lourde à DEUX emplacements d'arcane, libellés
  // PRIMARY et SECONDARY en jeu (vérifié capture Mausolon : « Requires Archgun Arcane Adapter »
  // ×2) → accepte les pools Primary ET Secondary. WFCD n'a pas de type « Archgun Arcane » dédié ;
  // les deux emplacements partagent ici la même compat combinée (pas de compat par-emplacement dans
  // ce modèle — l'un prend un arcane Primary, l'autre un Secondary, non contraint côté position).
  'Archwing|SpaceGuns': ['PRIMARY ARCANE', 'SECONDARY ARCANE'],
  // Tektolyst Artifact : les 5 Zid-An déjà en base sous ce `type` exact (cf. enrich-official.mjs,
  // passe wiki arcanes 2b-quater-ter-bis, Module:Arcane/data).
  'Focus|TektolystArtifact': ['TEKTOLYST ARTIFACT ARCANE'],
};
const FALLBACK_ARCANE_COMPAT = ['ARCANE']; // companion/necramech/archwing : pas de type WFCD dédié

const MODULAR_ARCANE_COMPAT = {
  kitgun: ['KITGUN ARCANE'],
  zaw: ['ZAW ARCANE'],
  amp: ['AMP ARCANE'],
  moa: ['ARCANE'],
  hound: ['ARCANE'], // jamais consulté : modularArcaneSlotsFor('hound')=0, cf. MODULAR_ARCANE_SLOT_COUNT
};

// Tags `arcane.type` (MAJUSCULES) acceptés pour un item d'arsenal donné (union de tous ses slots).
export function arcaneCompatTags(category, type) {
  return ARCANE_COMPAT[`${category}|${type}`] || ARCANE_COMPAT[`${category}|*`] || FALLBACK_ARCANE_COMPAT;
}
// Compat PAR EMPLACEMENT : certains items ont des slots hétérogènes. Arch-Gun (Gravimag) : slot 1
// = PRIMARY, slot 2 = SECONDARY (vérifié capture Mausolon). Map indexée par position de slot
// (0 = a1, 1 = a2…). Item non listé → tous ses slots partagent `arcaneCompatTags` (homogène).
const ARCANE_SLOT_COMPAT = {
  'Archwing|SpaceGuns': [['PRIMARY ARCANE'], ['SECONDARY ARCANE']],
};
export function arcaneCompatTagsForSlot(category, type, slot) {
  const perSlot = ARCANE_SLOT_COMPAT[`${category}|${type}`];
  if (perSlot) {
    const idx = arcaneSlotsFor(category, type).indexOf(slot);
    if (idx >= 0 && perSlot[idx]) return perSlot[idx];
  }
  return arcaneCompatTags(category, type);
}
export function modularArcaneCompatTags(kind) {
  return MODULAR_ARCANE_COMPAT[kind] || FALLBACK_ARCANE_COMPAT;
}
// Compat PAR EMPLACEMENT pour un modulaire — même esprit qu'`arcaneCompatTagsForSlot` (Arch-Gun).
// Zaw (2026-08-31, demandé « slot d'arcane de melee pour les Zaw ») : vérifié wiki Arcane
// Enhancement, « Like Kitguns, Zaws will offer both a slot for Zaw Arcanes and Melee Arcanes…
// Zaw Arcanes cannot be used in Melee Arcane Slots, and vice versa » — a1 = Exodia/Zaw Arcane
// (existant), a2 = Melee Arcane NORMAL (le même pool qu'une épée standard, cf. MOD_COMPAT dans
// l'esprit — Zaw se comporte comme une arme de mêlée pour CE 2e slot).
// Kitgun (2026-08-31, demandé « ajouter un emplacement d'arme principale/secondaire ») : même
// texte wiki confirme aussi ce 2e slot pour Kitgun — a1 = Pax/Residual (« Kitgun Arcane »,
// inchangé), a2 = l'arcane NORMALE de la classe déterminée par le Grip (Primary Arcane si Grip
// Primary, Secondary Arcane si Grip Secondary — cf. kitgunGripClass/gripClass, repli 'secondary'
// si Grip pas encore choisi, cohérent avec `modularModCompatTags`).
const MODULAR_ARCANE_SLOT_COMPAT = {
  zaw: [['ZAW ARCANE'], ['MELEE ARCANE']],
  kitgun: (gripClass) => [['KITGUN ARCANE'], gripClass === 'primary' ? ['PRIMARY ARCANE'] : ['SECONDARY ARCANE']],
};
export function modularArcaneCompatTagsForSlot(kind, slot, gripClass) {
  let perSlot = MODULAR_ARCANE_SLOT_COMPAT[kind];
  if (typeof perSlot === 'function') perSlot = perSlot(gripClass);
  if (perSlot) {
    const idx = modularArcaneSlotsFor(kind).indexOf(slot);
    if (idx >= 0 && perSlot[idx]) return perSlot[idx];
  }
  return modularArcaneCompatTags(kind);
}

// ---------- Nombre de slots d'arcane par catégorie (vérifié wiki page Arcane Enhancement) ----------
// Warframe/Operator Amp = 2 ; Primary/Secondary/Melee = 1 chacun (« weapon arcanes », un seul par
// arme, PAS deux) ; **Arch-Gun = 2** (arme lourde au sol via Gravimag → DEUX emplacements d'arcane
// PRIMARY+SECONDARY, cf. capture Mausolon + arcaneCompatTags) ; Necramech/Archwing(frame)/
// Arch-Melee/Sentinelle/Compagnon = 0 ; Tektolyst Artifact = 1 (wiki). Catégorie inconnue → 2
// (repli généreux, historique) — SAUF Necramech exalted (Arquebex/Ironbride, category='Exalted'
// donc jamais couvertes par ce repli générique) : 0, cf. NECRAMECH_EXALTED_NAMES/modSlotsFor
// (Arquebex « lacks Arcane Enhancement slots » malgré Update 38.5 « Arcane slots added to all
// Exalted weapons » — exception documentée ; Ironbride alignée dessus, même famille d'arme).
//
// Bug réel corrigé (2026-09-04, trouvé en vérifiant les slots avant le chantier d'import de
// loadouts) : les exaltées NON-Necramech (Regulators/Dex Pixia/Balefire Charger/Talons…,
// category='Exalted', type='SpecialItems') n'avaient AUCUNE entrée ici — le commentaire ci-dessus
// affirmait même « aucun slot d'arcane en jeu » — donc `?? 2` (repli générique) leur en offrait
// DEUX à tort. Vérifié sur 4 vraies exaltées différentes d'un compte réel (Mesa/Titania/Valkyr/
// Hildryn) : chacune a exactement UN arcane équipé, comme une arme normale (Update 38.5 leur a
// ajouté le même unique slot que Primary/Secondary/Melee, pas deux).
const ARCANE_SLOT_COUNT = {
  'Warframe|Suits': 2,
  'Primary|LongGuns': 1,
  'Secondary|Pistols': 1,
  'Melee|*': 1,
  'Exalted|SpecialItems': 1,
  'Archwing|SpaceSuits': 0,
  'Archwing|SpaceGuns': 2,
  'Archwing|SpaceMelee': 0,
  'Necramech|MechSuits': 0,
  'Sentinel|Sentinels': 0,
  'Sentinel|SentinelWeapons': 0,
  'Pet|*': 0,
  'Focus|TektolystArtifact': 1, // « 5 mod slots and 1 arcane slot » (wiki)
};
export function arcaneSlotsFor(category, type, name) {
  if (category === 'Exalted' && NECRAMECH_EXALTED_NAMES.has(name)) return [];
  const n = ARCANE_SLOT_COUNT[`${category}|${type}`] ?? ARCANE_SLOT_COUNT[`${category}|*`] ?? 2;
  return ARCANE_SLOTS.slice(0, n);
}
// Modulaires : kitgun = 2 (2026-08-31 : Pax/Residual + arcane normale Primary/Secondary selon le
// Grip, cf. MODULAR_ARCANE_SLOT_COMPAT) ; zaw = 2 (Exodia + Melee Arcane normal) ; amp = 2
// (Operator Amp) ; moa/hound = 0 (pas d'arcane).
const MODULAR_ARCANE_SLOT_COUNT = { kitgun: 2, zaw: 2, amp: 2, moa: 0, hound: 0 };
export function modularArcaneSlotsFor(kind) {
  return ARCANE_SLOTS.slice(0, MODULAR_ARCANE_SLOT_COUNT[kind] ?? 0);
}
