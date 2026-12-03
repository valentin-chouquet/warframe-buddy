// src/config-import.mjs — Résolution PURE d'une config réelle (Configs[i] d'un objet possédé, dans
// un dump d'inventaire authentifié complet) en mod_loadout/arcane_loadout prêts pour
// cleanModLoadout/cleanArcaneLoadout (server.mjs). Aucun accès DB : le caller (routes/account.mjs,
// qui a la DB) pré-résout chaque entrée d'Upgrades vers sa fiche catalogue (mod OU arcane) et
// n'appelle cette fonction qu'avec des Maps déjà construites — même esprit que
// decodeRivenFingerprint(fp, disposition), qui reçoit sa dépendance DB en paramètre plutôt que de
// la requêter elle-même.
//
// PIÈGE VÉRIFIÉ (2026-09-04, vérification demandée avant ce chantier, cf. CLAUDE.md « Checkup
// mods/configs 2ᵉ passe ») : un mod flag `is_exilus` n'est PAS restreint au seul slot Exilus — il
// peut très bien occuper un slot général si la catégorie n'a pas de slot Exilus dédié (confirmé
// sur une vraie arme de sentinelle). Le flag seul ne suffit donc PAS à localiser LE slot Exilus :
// c'est la POSITION dans le tableau `Upgrades[]` de DE qui fait foi, et cette position est
// ALIGNÉE 1:1 avec l'index `Slot` du tableau `item.Polarity[]` (vérifié sur des dizaines de vrais
// builds : les slots généraux occupent TOUJOURS les N premières positions, suivies des slots
// spéciaux dans un ordre FIXE par catégorie, jamais entrelacés).
//
// 2ᵉ PIÈGE VÉRIFIÉ (2026-09-05, signalé par l'utilisateur avec ses vraies captures d'écran :
// « l'ordre d'import n'est pas le même qu'en jeu ») : au sein des N slots GÉNÉRAUX, la position 0
// du tableau brut DE correspond au DERNIER slot affiché en jeu (sN), pas au premier (s1) — l'ordre
// est INVERSÉ. Confirmé sur 3 configs réelles indépendantes de 2 catégories différentes (Chroma
// Prime ×2 configs / Warframe, Burston Prime / Primary) : position 0 = mod affiché en BAS-DROITE
// de la grille, position N-1 = mod affiché en HAUT-GAUCHE — un renversement PROPRE et systématique
// (les 8 mods de chaque config, comparés un par un à la capture, tombent tous exactement à
// l'endroit prédit par cette inversion, aucune exception). Le PAIRAGE mod↔polarité par position
// (Upgrades[i] avec Polarity[Slot=i]) reste, lui, correct tel quel — seule la conversion position
// brute → clé de slot `sN` doit se faire à l'envers. `gen(n)` inversée une fois pour TOUTES les
// catégories qui l'utilisent (probable convention de sérialisation DE générique, pas un choix de
// design par catégorie) plutôt que de corriger chaque branche séparément.
import { NECRAMECH_EXALTED_NAMES, DOUBLE_AURA_NAMES } from './mod-compat.mjs';

// Ordre PHYSIQUE réel (DE) des slots de mods d'une catégorie — généraux D'ABORD (position brute
// 0 = DERNIER slot général visuel, cf. piège ci-dessus), puis les slots spéciaux applicables à
// CETTE catégorie dans l'ordre où DE les pose. DIFFÉRENT de `modSlotsFor` (src/mod-compat.mjs),
// qui liste TOUJOURS aura/stance/exilus même hors de propos pour la catégorie (filtré ensuite côté
// front par showAura/showStance) — ici on ne veut QUE les slots réellement physiques de cette
// catégorie précise, dans le VRAI ordre du jeu (vérifié exhaustivement contre un vrai dump :
// Warframe=généraux+Aura(+Aura2 Jade)+Exilus ; Melee=généraux+Stance+Exilus ; Primary/Secondary/
// Exalted(non-Necramech)=généraux+Exilus ; Necramech/Archwing(frame+armes)/Compagnon(créature)/
// Sentinelle-arme/Necramech-exalté/Tektolyst=généraux seuls (+Posture en dernier pour Beast
// Claws) ; aucune catégorie n'entrelace généraux et spéciaux).
export function deSlotOrder(category, type, name) {
  // position 0 (1ʳᵉ entrée brute) → `sN` (DERNIER numéro), position N-1 → `s1` — cf. piège ci-dessus.
  const gen = (n) => Array.from({ length: n }, (_, i) => `s${n - i}`);
  if (category === 'Exalted' && NECRAMECH_EXALTED_NAMES.has(name)) return gen(8);
  if (category === 'Necramech') return gen(12);
  if (category === 'Pet' && type === 'BeastClaws') return [...gen(8), 'posture'];
  if (category === 'Pet') return gen(10);
  if (category === 'Sentinel' && type === 'Sentinels') return gen(10);
  if (category === 'Sentinel' && type === 'SentinelWeapons') return gen(8);
  if (category === 'Archwing') return gen(8);
  if (category === 'Focus' && type === 'TektolystArtifact') return gen(5);
  if (category === 'Amp') return [];
  if (category === 'Exalted') return [...gen(8), 'exilus'];
  if (category === 'Melee') return [...gen(8), 'stance', 'exilus'];
  if (category === 'Warframe') return DOUBLE_AURA_NAMES.has(name) ? [...gen(8), 'aura', 'aura2', 'exilus'] : [...gen(8), 'aura', 'exilus'];
  return [...gen(8), 'exilus']; // Primary/Secondary (repli par défaut)
}

// Code de polarité DE (AP_*), tel qu'observé dans `item.Polarity[].Value` d'un vrai dump, → nom
// interne de l'app. 8 codes RÉELLEMENT rencontrés (extraction exhaustive sur tout un compte réel,
// PAS une supposition par convention de nommage) : AP_ATTACK/DEFENSE/TACTIC/POWER confirmés déjà
// (RIVEN_AP_POLARITY, public/js/inventory-import via riven-grade) ; AP_UMBRA=umbra (littéral).
// Code inconnu → null (jamais une valeur inventée).
//
// **`AP_PRECEPT` = Penjaga, PAS Unairu — corrigé 2026-09-07, signalé par l'utilisateur sur 3
// VRAIES captures d'écran (Helios Prime/Nautilus Prime/Panzer Vulpaphyla) : « les mods sont bons
// mais il y a un gros problème de polarités ».** La 1ʳᵉ passe (dans l'historique) avait mappé
// `AP_PRECEPT: 'unairu'` par ANALOGIE non vérifiée avec `AP_WARD` (vu dans
// `LoadOutPresets[].FocusSchool`, un enum DE DIFFÉRENT) — jamais confronté à un écran réel de mod
// de Précepte (compat='COMPANION', polarité Penjaga en jeu). Confirmé par 2 sources indépendantes
// (wiki.warframe.com/w/Module:Enum/data — table AP_* → nom réel, `action=raw` — ET
// wiki.warframe.com/w/Precept, qui documente explicitement les 4 slots natifs Penjaga d'un
// compagnon) : `AP_PRECEPT` EST le code Penjaga, `AP_WARD` (jamais mappé jusqu'ici — silencieusement
// ignoré s'il apparaissait, cf. la garde `hasOwnProperty` de `resolveConfigLoadout`) est le VRAI
// code Unairu. Recalcul à la main des coûts affichés sur les 3 captures (base_drain+rang du
// catalogue, formule `polarityCost` de public/js/core.mjs) : chaque mod de Précepte (compat
// COMPANION, polarité PROPRE 'penjaga') stocké à tort en slot 'unairu' calculait un coût de
// MISMATCH (`×1.25`) alors que la capture montre un coût de MATCH (`÷2`) — Detect Vulnerability
// 14→6, Investigator 11→5, Vacuum 9→4, Primed Regen 15→6, tous exacts une fois `AP_PRECEPT`
// recorrigé vers `'penjaga'`. Ce bug touchait TOUT slot précepte de TOUTE créature compagnon
// (Sentinel/Pet/Hound/MOA) importée via un fichier d'inventaire, jamais les configs créées à la
// main (où la polarité est choisie manuellement, pas décodée depuis ce code). Le mécanisme
// EXISTANT de ré-sync silencieuse au scan (`reconcileImportedConfigs`, plus bas) corrige
// automatiquement toute config déjà importée dès le PROCHAIN ré-upload du même fichier — étendu ce
// même jour aux configs MODULAIRES (Hound/MOA/Kitgun/Zaw/Amp, jusqu'ici hors de son périmètre, cf.
// `reconcileImportedModularConfigs`).
//
// **AP_ANY = Omni, AP_UNIVERSAL = AUCUNE polarité — CE SONT 2 CODES DIFFÉRENTS** (corrigé
// 2026-09-05 en 2 temps, avec l'utilisateur, sur captures RÉELLES du jeu à chaque étape).
// 1ʳᵉ passe (dans l'historique) : `AP_ANY` supposé « natif/aucune polarité » — repli PRUDENT mais
// FAUX, jamais vérifié contre un vrai écran. 3 captures réelles (Chroma Prime) ont montré que
// chaque slot `AP_ANY` affichait en jeu EXACTEMENT le coût d'un MATCH (Blind Rage 16→8, Preparation
// 10→5, bonus Aura 7→14) → `AP_ANY: 'omni'`, confirmé et jamais remis en cause depuis.
// 2ᵉ passe : `AP_UNIVERSAL` avait été mappé sur `'omni'` PAR EXTRAPOLATION du fix ci-dessus (jamais
// vérifié séparément — hypothèse séduisante vu son nom et la terminologie wiki « Universal
// Polarity » pour l'Omni Forma, mais FAUSSE). Signalé par l'utilisateur : sur SA CAPTURE ACTUELLE
// du jeu, le slot marqué `AP_UNIVERSAL` dans le dump (Primed Flow, Chroma Prime) a une icône DE
// POLARITÉ BLANCHE (= aucune polarité du tout, jamais forma'd) — pas la bulle Omni, pas de couleur.
// Recalcul des 10 coûts de CE MÊME build à la main avec les rangs/coûts EXACTS lus sur cette
// capture (pas le fichier exporté, plus vieux que l'écran actuel) : Primed Flow affiche son coût
// BRUT INCHANGÉ (14, ni divisé ni multiplié) alors que les 3 AUTRES slots `AP_ANY` du même build
// montrent bien un facteur ×2 (5/10/7/14 vs bruts 9/10/16/7×2… halving/doubling exact). Somme des
// 10 coûts recalculés = 67 utilisé — EXACTEMENT le « 7/74 » (74−7) affiché sur la capture. Preuve
// numérique complète et cohérente sur un seul build réel entier : `AP_UNIVERSAL` doit rester
// `null`, seul `AP_ANY` vaut `'omni'`. **Leçon** : une extrapolation « ces 2 codes semblent
// synonymes » entre 2 valeurs d'enum DE distinctes reste une hypothèse tant qu'elle n'a pas été
// vérifiée CHACUNE séparément contre un écran réel — même quand la terminologie officielle (wiki)
// semble aller dans ce sens.
export const AP_SLOT_POLARITY = {
  AP_ATTACK: 'madurai', AP_DEFENSE: 'vazarin', AP_TACTIC: 'naramon', AP_POWER: 'zenurik',
  AP_PRECEPT: 'penjaga', AP_WARD: 'unairu', AP_UMBRA: 'umbra', AP_UNIVERSAL: null, AP_ANY: 'omni',
};

// Résout UNE config réelle en {mod_loadout,arcane_loadout} prêts pour cleanModLoadout/
// cleanArcaneLoadout (qui restent les SEULS points de validation/écriture DB — cette fonction ne
// fait que proposer un placement, jamais un contournement des règles serveur).
//   entries[i] = null (position vide dans Configs[i].Upgrades) | { itemType, lvl, isArcane,
//     mod: {unique_name,compat,type,is_exilus} | null } — pré-résolu par le caller (DB), i suit
//     EXACTEMENT l'index brut de Configs[i].Upgrades (les positions vides comptent, gardent
//     l'alignement avec `order`/`polarityBySlot`).
//   polarityBySlot = Map<index, AP_* code> — item.Polarity[] du même objet (PARTAGÉE par tous les
//     Configs de cet objet, une Forma est physique) reformée en Map(Slot→Value) par le caller.
//   arcaneSlotKeys = ['a1'] | ['a1','a2'] | [] — arcaneSlotsFor(category,type,name), déjà connu
//     du caller (src/mod-compat.mjs), les arcanes suivent TOUJOURS les positions de mods (jamais
//     entrelacées, vérifié).
export function resolveConfigLoadout(entries, polarityBySlot, category, type, name, arcaneSlotKeys) {
  const order = deSlotOrder(category, type, name);
  const modOut = {};
  const arcOut = {};
  let arcCursor = 0;
  const placeArcane = () => (arcCursor < (arcaneSlotKeys || []).length ? arcaneSlotKeys[arcCursor++] : null);

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e) {
      if (e.isArcane) {
        const slot = placeArcane();
        if (slot) arcOut[slot] = { unique_name: e.itemType, rank: e.lvl };
      } else if (e.mod && i < order.length) {
        modOut[order[i]] = { unique_name: e.itemType, rank: e.lvl };
      }
      // Position générale au-delà de `order.length` sans arcane connue (catalogue incomplet, ou
      // rang de bruit) → ignorée, honnêtement (jamais un placement inventé).
    }
  }
  // Polarités : posées sur la clé correspondant à LEUR position, qu'un mod y soit ou non (Forma
  // simulée sur un slot vide dans l'app — cf. cleanModLoadout côté serveur).
  for (const [idx, apCode] of polarityBySlot || []) {
    if (idx < 0 || idx >= order.length) continue;
    const pol = Object.prototype.hasOwnProperty.call(AP_SLOT_POLARITY, apCode) ? AP_SLOT_POLARITY[apCode] : null;
    if (!pol) continue;
    const key = order[idx];
    modOut[key] = { ...(modOut[key] || {}), polarity: pol };
  }
  return {
    mod_loadout: Object.keys(modOut).length ? modOut : null,
    arcane_loadout: Object.keys(arcOut).length ? arcOut : null,
  };
}
