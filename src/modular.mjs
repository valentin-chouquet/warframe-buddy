// src/modular.mjs — Définitions partagées des équipements MODULAIRES (kitgun / amp / zaw / moa).
// Importé par scripts/enrich-official.mjs (classification des pièces à l'ingestion) et par
// server.mjs (libellés + ordre des slots, validation). Pur : aucun accès DB ni réseau.
//
// En jeu, ces objets s'assemblent à partir de pièces (chacune dans un « part_slot »). Le
// catalogue de pièces vit dans la table `modular_part` ; l'objet assemblé dans `user_modular`.

// kind -> { label, slots: [part_slot…] (ordre d'assemblage), primary: part_slot représentant
// l'identité visuelle (image de carte) }. L'ordre des slots pilote aussi le formulaire front.
export const MODULAR_KINDS = {
  kitgun: { label: 'Kitgun', slots: ['Chamber', 'Grip', 'Loader'], primary: 'Chamber' },
  amp:    { label: 'Amp',    slots: ['Prism', 'Scaffold', 'Brace'], primary: 'Prism' },
  zaw:    { label: 'Zaw',    slots: ['Strike', 'Grip', 'Link'],      primary: 'Strike' },
  moa:    { label: 'MOA',    slots: ['Model', 'Core', 'Gyro', 'Bracket'], primary: 'Model' },
  // Hound (compagnon robotique, Sisters of Parvos) : 4 pièces, terminologie EXACTE du wiki (page
  // « Hound (Companion) ») — Head/Core/Bracket/Stabilizer, PAS Model/Gyro comme le MOA malgré la
  // ressemblance structurelle (vérifié, pas une supposition par analogie). Head détermine arme +
  // precept « Audit » ; Bracket → precept « Denial » ; Stabilizer → precept « Prospectus » ; Core =
  // stats seules, aucun precept. Assemblé chez Legs (vendeur, après avoir vaincu une Sœur).
  hound:  { label: 'Hound',  slots: ['Head', 'Core', 'Bracket', 'Stabilizer'], primary: 'Head' },
};

export const MODULAR_KIND_LIST = Object.keys(MODULAR_KINDS);

export function isModularKind(k) { return Object.prototype.hasOwnProperty.call(MODULAR_KINDS, k); }
export function slotsOf(kind) { return MODULAR_KINDS[kind] ? MODULAR_KINDS[kind].slots : []; }

// Classe un Grip de Kitgun 'primary' | 'secondary' | null (2026-08-31, demandé « le grip
// détermine si c'est une arme principale ou secondaire ») — vérifié wiki.warframe.com/w/Kitgun :
// « The Grip … determines whether the weapon is a primary or a secondary type weapon ». Dérivée
// STRUCTURELLEMENT du chemin `unique_name` (jamais une table de 10 noms à la main, plus fragile) :
// les 5 grips standard vivent sous .../Primary/SUModularPrimarySet1/Handles/... ou
// .../Secondary/SUModularSecondarySet1/Handle/... (segment de dossier) ; les 2 grips infestés
// (Palmaris/Ulnaris) sous .../InfPrimaryHandle/... ou .../InfSecondaryHandle/... (mot-clé
// COLLÉ, pas un segment isolé) — d'où un simple `includes`, pas un match de segment strict.
// Vérifié sur les 10 grips réels du catalogue (5 Primary + 5 Secondary, zéro chevauchement).
export function kitgunGripClass(uniqueName) {
  const u = uniqueName || '';
  if (u.includes('Primary')) return 'primary';
  if (u.includes('Secondary')) return 'secondary';
  return null;
}

// Segments de chemin d'un uniqueName WFCD (« …/Barrel/SUModularSecondaryBarrelAPart »).
const lastSeg = (u) => (u || '').split('/').filter(Boolean).pop() || '';
const parentSeg = (u) => { const p = (u || '').split('/').filter(Boolean); return p[p.length - 2] || ''; };

// Classe une entrée WFCD (Misc/Melee/Pets) en { kind, part_slot } modulaire, ou null si ce
// n'en est pas une. Règles vérifiées à la source (cf. plan) :
//  - Kitgun  : type "Kitgun Component" (Misc)  → segment Barrel→Chamber, Handle(s)→Grip, Clip→Loader
//  - Zaw     : type "Zaw Component"   (Melee) → Tip(s)→Strike, Handle(s)→Grip, Balance→Link
//  - Amp     : type "Amp"            (Misc)  → Barrel→Prism, Chassis→Scaffold, Grip→Brace ;
//              + segment SentTrainingAmplifier (Mote) résolu par suffixe de nom
//  - MOA     : uniqueName contient MoaPetParts (Pets) → dernier segment MoaPetHead→Model,
//              MoaPetEngine→Core, MoaPetPayload→Gyro, MoaPetLeg→Bracket
//  - Hound   : uniqueName contient ZanukaPetParts (Pets, chemin hérité de l'ennemi Zanuka Hunter,
//              interne ≠ terminologie joueur) → segment ZanukaPetPartHead*→Head,
//              *Body*→Core, *Legs*→Bracket, *Tail*→Stabilizer (vérifié wiki : les 3 têtes portent
//              elles-mêmes un nom en « Hound », ex. « Bhaira Hound » — reconnaissables par type
//              WFCD='Pets' ; Core/Bracket/Stabilizer type='Pet Resource', noms sans rapport
//              apparent, ex. « Adlet Core »/« Cela Bracket »/« Frak Stabilizer »)
// Les variantes PvP (doublons d'arène) sont écartées.
export function partSlotOf(item) {
  const u = item && item.uniqueName ? item.uniqueName : '';
  if (!u || u.includes('PvPVariant')) return null;
  const type = (item.type || '').trim();
  const seg = parentSeg(u);

  // Kitguns INFESTÉS (Deimos) : leurs pièces portent type "Pistol" (et non "Kitgun
  // Component") → repérées par le chemin /InfKitGun/. Segments : InfBarrel*→Chamber
  // (Vermisplicer, Sporelacer), *Handle→Grip (Palmaris, Ulnaris), *Clip*→Loader
  // (Arcroid/Thymoid + Macro). Vérifié BEFORE le test de type, qui les manquerait.
  if (u.includes('/InfKitGun/')) {
    if (/InfBarrel/i.test(seg)) return { kind: 'kitgun', part_slot: 'Chamber' };
    if (/Handle/i.test(seg)) return { kind: 'kitgun', part_slot: 'Grip' };
    if (/Clip/i.test(seg)) return { kind: 'kitgun', part_slot: 'Loader' };
    return null;
  }

  if (type === 'Kitgun Component') {
    if (/^Barrel$/i.test(seg)) return { kind: 'kitgun', part_slot: 'Chamber' };
    if (/^Handles?$/i.test(seg)) return { kind: 'kitgun', part_slot: 'Grip' };
    if (/^Clip$/i.test(seg)) return { kind: 'kitgun', part_slot: 'Loader' };
    return null;
  }
  if (type === 'Zaw Component') {
    if (/^Tips?$/i.test(seg)) return { kind: 'zaw', part_slot: 'Strike' };
    if (/^Handles?$/i.test(seg)) return { kind: 'zaw', part_slot: 'Grip' };
    if (/^Balance$/i.test(seg)) return { kind: 'zaw', part_slot: 'Link' };
    return null;
  }
  if (type === 'Amp') {
    if (/^Barrel$/i.test(seg)) return { kind: 'amp', part_slot: 'Prism' };
    if (/^Chassis$/i.test(seg)) return { kind: 'amp', part_slot: 'Scaffold' };
    if (/^Grip$/i.test(seg)) return { kind: 'amp', part_slot: 'Brace' };
    if (/^SentTrainingAmplifier$/i.test(seg)) {
      const n = (item.name || '');
      if (/Prism$/i.test(n)) return { kind: 'amp', part_slot: 'Prism' };
      if (/Scaffold$/i.test(n)) return { kind: 'amp', part_slot: 'Scaffold' };
      if (/Brace$/i.test(n)) return { kind: 'amp', part_slot: 'Brace' };
    }
    return null;
  }
  if (u.includes('MoaPetParts')) {
    const tail = lastSeg(u);
    if (/MoaPetHead/i.test(tail)) return { kind: 'moa', part_slot: 'Model' };
    if (/MoaPetEngine/i.test(tail)) return { kind: 'moa', part_slot: 'Core' };
    if (/MoaPetPayload/i.test(tail)) return { kind: 'moa', part_slot: 'Gyro' };
    if (/MoaPetLeg/i.test(tail)) return { kind: 'moa', part_slot: 'Bracket' };
    return null;
  }
  if (u.includes('ZanukaPetParts')) {
    const tail = lastSeg(u);
    if (/Head/i.test(tail)) return { kind: 'hound', part_slot: 'Head' };
    if (/Body/i.test(tail)) return { kind: 'hound', part_slot: 'Core' };
    if (/Legs/i.test(tail)) return { kind: 'hound', part_slot: 'Bracket' };
    if (/Tail/i.test(tail)) return { kind: 'hound', part_slot: 'Stabilizer' };
    return null;
  }
  return null;
}
