// public/js/riven-meta.mjs — Recommandations "best attributes" par arme (module PUR, testé).
// Répond à « quelles stats sont bonnes sur CETTE arme, et mon riven actuel les a-t-il ? » — une
// question DIFFÉRENTE du grade (riven-grade.mjs juge la QUALITÉ du roll, pas si les STATS
// roulées sont les bonnes pour l'arme). Aucune formule ne peut dériver ça : c'est un consensus
// communautaire par arme, pas un calcul.
//
// Source : Google Sheet "good rolls for selling" (auteurs 44bananas#9024 et Xennethkeisere#0717,
// mis à jour à chaque patch) —
// LA source que credite AlecaFrame (docs.alecaframe.com/features/riven-explorer) pour son propre
// panneau "Best attributes" mandatory/optional/best-bad-attrs. Accessible en CSV public sans clé
// via l'endpoint gviz de Google Sheets, 5 onglets (primary/secondary/melee/archgun/robotic).
// Récupéré à l'ENRICH (scripts/enrich-official.mjs) → table catalogue `riven_weapon_meta`
// (comme relic/modular_part : DELETE+réinsertion à chaque enrich, non bloquant si la feuille est
// injoignable ou change de forme — repli silencieux, cf. philosophie du projet).
//
// Grammaire du sheet (LEGEND de la feuille elle-même + recoupement sur ~400 lignes) :
//   "CD MS/TOX/DMG/FR/CC/PT" → CD OBLIGATOIRE, le reste = pool désiré (le nombre exact voulu du
//                               pool n'est PAS encodé dans le texte — on traite tout hit du pool
//                               comme positif, sans exiger un compte précis).
//   "CD AS RANGE"            → AUCUN slash = les 3 sont TOUS obligatoires (pas de pool).
//   "A or B"                 → 2 combos indépendants, n'importe lequel = bon roll.
// "NEGATIVE STATS" = pool de malédictions ACCEPTABLES (n'importe laquelle est "sans dommage").
// "ELEMENT" = jeton spécial = n'importe lequel des 4 éléments (Heat/Cold/Electricity/Toxin).

import { tagName } from './riven-data.mjs';

export const SHEET_ID = '1zbaeJBuBn44cbVKzJins_E3hTDpnmvOk8heYN-G8yy8';
export const SHEET_TABS = ['primary', 'secondary', 'melee', 'archgun', 'robotic'];
export const sheetCsvUrl = (tab) => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`;

// --- Normalisation du nom d'arme (catalogue↔sheet, et modulaire/hors-catalogue↔sheet) ---
const VARIANT_SUFFIXES = ['prime', 'vandal', 'wraith', 'kuva', 'tenet', 'coda', 'prisma', 'dex'];
export function normalizeWeaponName(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}
// Variante (Prime/Vandal…) sans entrée propre dans le sheet → on retombe sur l'arme de base (les
// stats désirées d'une riven sont les mêmes d'une variante à l'autre, seule la disposition change).
export function baseWeaponKey(name) {
  const n = normalizeWeaponName(name);
  for (const suf of VARIANT_SUFFIXES) {
    if (n.endsWith(' ' + suf)) return n.slice(0, -(suf.length + 1)).trim();
    if (n.startsWith(suf + ' ')) return n.slice(suf.length + 1).trim();
  }
  return n;
}

// --- Parsing CSV (export gviz Google Sheets, champs toujours entre guillemets) ---
export function parseCsvRows(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = ''; rows.push(row); row = [];
    } else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f !== ''));
}

// --- Parsing d'une combinaison "CD MS/TOX/DMG" (une string déjà séparée par " or ") ---
// Slash = pool désiré (position quelconque dans la combo) ; token sans slash = obligatoire.
function parseCombo(str) {
  const tokens = str.trim().split(/\s+/).filter(Boolean);
  const mandatory = [], pool = [];
  for (const tok of tokens) {
    if (tok.includes('/')) pool.push(...tok.split('/').map((t) => t.trim()).filter(Boolean));
    else mandatory.push(tok);
  }
  return { mandatory, pool };
}
export function parseCombos(str) {
  if (!str) return [];
  return str.split(/\s+or\s+/i).map(parseCombo).filter((c) => c.mandatory.length || c.pool.length);
}
export function parseNegativePool(str) {
  return String(str || '').split('/').map((t) => t.trim()).filter(Boolean);
}

// --- Résolution abréviation → tag(s) riven-grade.mjs. isMelee distingue DMG/FR↔AS/DTx (le
// nom court est le même token mais vise un tag différent selon mêlée/arme à feu). ---
const GENERIC_ABBR = {
  CD: 'WeaponCritDamageMod', CC: 'WeaponCritChanceMod', MS: 'WeaponFireIterationsMod',
  TOX: 'WeaponToxinDamageMod', HEAT: 'WeaponFireDamageMod', COLD: 'WeaponFreezeDamageMod',
  ELEC: 'WeaponElectricityDamageMod', SLASH: 'WeaponSlashDamageMod', IMP: 'WeaponImpactDamageMod',
  PUNC: 'WeaponArmorPiercingDamageMod', ZOOM: 'WeaponZoomFovMod',
  REC: 'WeaponRecoilReductionMod', RECOIL: 'WeaponRecoilReductionMod', // RECOIL = variante en toutes lettres vue dans le sheet
  RLS: 'WeaponReloadSpeedMod', MAG: 'WeaponClipMaxMod', AMMO: 'WeaponAmmoMaxMod',
  PT: 'WeaponPunctureDepthMod', PFS: 'WeaponProjectileSpeedMod',
  SC: 'WeaponStunChanceMod', SD: 'WeaponProcTimeMod',
};
const GUN_ABBR = {
  FR: 'WeaponFireRateMod', DMG: 'WeaponDamageAmountMod',
  DTC: 'WeaponFactionDamageCorpus', DTG: 'WeaponFactionDamageGrineer', DTI: 'WeaponFactionDamageInfested',
};
const MELEE_ABBR = {
  AS: 'WeaponFireRateMod', DMG: 'WeaponMeleeDamageMod',
  DTC: 'WeaponMeleeFactionDamageCorpus', DTG: 'WeaponMeleeFactionDamageGrineer', DTI: 'WeaponMeleeFactionDamageInfested',
  RANGE: 'WeaponMeleeRangeIncMod', IC: 'WeaponMeleeComboInitialBonusMod', EFF: 'WeaponMeleeComboEfficiencyMod',
  SLIDE: 'SlideAttackCritChanceMod', FIN: 'WeaponMeleeFinisherDamageMod',
};
const ELEMENT_ANY = ['WeaponFireDamageMod', 'WeaponFreezeDamageMod', 'WeaponElectricityDamageMod', 'WeaponToxinDamageMod'];
export const isMeleeRivenType = (rivenType) => rivenType === 'PlayerMeleeWeaponRandomModRare' || rivenType === 'LotusModularMeleeRandomModRare';

// Renvoie {tag} | {any:[tags]} | null (abréviation inconnue → ignorée silencieusement, ex. typo du sheet).
export function resolveAbbr(abbr, rivenType) {
  const a = String(abbr || '').toUpperCase();
  if (a === 'ELEMENT') return { any: ELEMENT_ANY };
  const table = isMeleeRivenType(rivenType) ? MELEE_ABBR : GUN_ABBR;
  const tag = table[a] || GENERIC_ABBR[a];
  return tag ? { tag } : null;
}
const unitTags = (unit) => (unit.any ? unit.any : [unit.tag]);
export function unitLabel(unit, rivenType) {
  return unit.any ? 'Elemental Damage' : tagName(unit.tag, rivenType);
}

// --- Parsing d'un onglet du sheet en entrées {weaponKey, combos:[{mandatory:[ABBR],pool:[ABBR]}], badCurses:[ABBR], notes} ---
// Colonnes fusionnées côté sheet (largeur variable par onglet) → on prend la 1ère cellule non-vide
// après "positive" pour la négative, et la 1ère après la négative pour les notes, plutôt qu'un
// index de colonne fixe (qui diffère entre primary/secondary/melee/archgun/robotic).
export function parseRivenMetaCsv(csvText) {
  const rows = parseCsvRows(csvText);
  const out = [];
  for (const r of rows.slice(1)) { // ligne 0 = en-têtes
    const weapon = (r[0] || '').trim();
    if (!weapon) continue;
    const positive = (r[1] || '').trim();
    if (!positive) continue;
    let negative = '', notes = '';
    for (let i = 2; i < r.length; i++) {
      const v = (r[i] || '').trim();
      if (!v) continue;
      if (!negative) negative = v; else if (!notes) { notes = v; break; }
    }
    out.push({ weaponKey: normalizeWeaponName(weapon), combos: parseCombos(positive), badCurses: parseNegativePool(negative), notes: notes || null });
  }
  return out;
}

// --- Comparaison riven ACTUELLE vs recommandations (côté rendu, une fois `meta` résolu en tags) ---
// meta = { combos:[{mandatory:[unit],pool:[unit]}], badCurses:[tag] } (unités déjà résolues).
// stats = [{tag,isCurse}] (les stats saisies dans le formulaire/l'inventaire).
export function matchRivenMeta(meta, stats = []) {
  if (!meta || !Array.isArray(meta.combos) || !meta.combos.length) return null;
  const buffTags = new Set(stats.filter((s) => !s.isCurse).map((s) => s.tag));
  const curseTags = stats.filter((s) => s.isCurse).map((s) => s.tag);
  const scored = meta.combos.map((combo) => {
    const mandatoryHits = combo.mandatory.filter((u) => unitTags(u).some((t) => buffTags.has(t)));
    const poolHits = (combo.pool || []).filter((u) => unitTags(u).some((t) => buffTags.has(t)));
    return { combo, mandatoryHits: mandatoryHits.length, mandatoryTotal: combo.mandatory.length, poolHits: poolHits.length, mandatoryOk: mandatoryHits.length === combo.mandatory.length };
  });
  scored.sort((a, b) => (b.mandatoryOk - a.mandatoryOk) || (b.mandatoryHits - a.mandatoryHits) || (b.poolHits - a.poolHits));
  const best = scored[0];
  const goodCurse = curseTags.length ? curseTags.some((t) => (meta.badCurses || []).includes(t)) : null; // null = pas de malédiction saisie
  // 4 paliers (≠ juste RNG, cf. riven-grade.mjs) : mandatory satisfait + curse pas mauvaise = déjà
  // "good" ; en plus une stat de POOL présente = "excellent" (le meilleur cas possible, tout coche).
  const fit = best.mandatoryOk && goodCurse !== false;
  const verdict = fit ? (best.poolHits > 0 ? 'excellent' : 'good') : (best.mandatoryHits > 0 || best.poolHits > 0) ? 'partial' : 'off-meta';
  return {
    combo: best.combo, mandatoryOk: best.mandatoryOk, mandatoryHits: best.mandatoryHits, mandatoryTotal: best.mandatoryTotal, poolHits: best.poolHits,
    goodCurse,
    verdict,
  };
}

// Étiquette chaque stat saisie : 'mandatory' | 'pool' | 'off-meta' | 'good-curse' | 'bad-curse'
// (contre le MEILLEUR combo trouvé par matchRivenMeta). null si pas de meta pour cette arme.
export function annotateStats(meta, stats = []) {
  const m = matchRivenMeta(meta, stats);
  if (!m) return stats.map((s) => ({ ...s, role: null }));
  // Mandatory/pool checkés sur TOUS les combos, pas juste le "meilleur" (celui utilisé pour le
  // score global) : un combo à mandatory VIDE ("any of these stats") gagne trivialement le
  // classement (0/0 = satisfait) dès qu'aucun autre combo n'a la totalité de son mandatory rempli
  // — un stat mandatory ailleurs (ex. Critical Damage) se retrouvait alors étiqueté "pool" au lieu
  // de "mandatory", contredisant visuellement le panneau Best Attributes qui montre bien ce stat
  // coché en mandatory sur SON combo (signalé, capture Dual Ether). Mandatory est le signal le
  // plus fort et rare → il prime dès qu'il matche N'IMPORTE quel combo de l'arme.
  const inAny = (tag, key) => (meta.combos || []).some((c) => (c[key] || []).some((u) => unitTags(u).includes(tag)));
  return stats.map((s) => {
    if (s.isCurse) return { ...s, role: (meta.badCurses || []).includes(s.tag) ? 'good-curse' : 'bad-curse' };
    if (inAny(s.tag, 'mandatory')) return { ...s, role: 'mandatory' };
    if (inAny(s.tag, 'pool')) return { ...s, role: 'pool' };
    return { ...s, role: 'off-meta' };
  });
}
