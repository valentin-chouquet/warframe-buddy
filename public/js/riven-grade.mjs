// Grading de Riven (module PUR, testé). Porte l'algorithme du parseur riven autoritaire
// (calamity-inc / browse.wf rivencalc, dérivé de l'export DE) et l'expose en helpers orientés
// « note ». Les `value` par tag + atténuations viennent de src/riven-data.mjs.
//
// Modèle du jeu : chaque roll a une QUALITÉ q ∈ [0,1] (rerollée à chaque kuva). La valeur
// affichée = base(tag) × 1.5 × disposition × 10 × lerp(0.9,1.1,q) × attenNbStats × (rang+1),
// pondérée par la présence de malédictions. On ne stocke jamais q : le joueur lit la valeur
// AFFICHÉE en jeu → on l'INVERSE pour retrouver q, et q → lettre (S..F) = la note du roll.

import { RIVEN_TAGS, NUM_BUFFS_ATTEN, NUM_BUFFS_CURSE_ATTEN, TAG_META, tagName, tagUnit } from './riven-data.mjs';
import { parseModEffects, emptyEffects } from './buildstats.mjs';
// NB : module PUR partagé front↔serveur (public/js/, comme buildstats/router). Le front l'importe
// directement ; routes/rivens.mjs l'importe via ../public/js/. Source unique, aucun miroir.
// Import de buildstats.mjs (lui-même « zéro import ») : ne casse pas l'invariant, buildstats reste
// la feuille pure du graphe — c'est CE module qui en dépend, pas l'inverse (cf. rivenModText).

const SPECIFIC_FIT_ATTENUATION = 1.5;
const RIVEN_BASE_DRAIN_FACTOR = 10; // getBaseDrain(RIVEN_BASE_DRAIN)
export const MAX_RANK = 8; // riven rang 8 = lvl du jeu ; (lvl+1)=9 sur les valeurs affichées

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;

// Décode l'entier 32 bits OBFUSQUÉ que le jeu stocke pour chaque buff/curse d'un riven dans son
// fingerprint brut (UpgradeFingerprint.buffs[].Value, tel que trouvé dans un dump d'inventaire
// authentifié — cf. src/inventory-import.mjs) en la "quality" ∈ [0,1] que buffRaw/curseRaw
// attendent. Porté verbatim de RivenParser.js (calamity-inc) : la normalisation utilise le même
// dénominateur que le jeu lui-même, pas une valeur inventée. Contrairement à qualityFromDisplay
// (inversion depuis une valeur AFFICHÉE, saisie/OCRisée), ceci part de la donnée BRUTE du jeu —
// les deux convergent vers le même usage (alimenter buffRaw/curseRaw) par des chemins différents.
const RIVEN_RAW_MAX = 0x3FFFFFFF; // 1073741823
export function rivenIntToFloat(i) {
  const f = i / RIVEN_RAW_MAX;
  return (f >= 0 && f <= 1) ? f : 0;
}

const tagValue = (rivenType, tag) => {
  const e = (RIVEN_TAGS[rivenType] || []).find((x) => x.tag === tag);
  return e ? e.value : null;
};

// Conversion valeur affichée ⇄ valeur brute (« raw ») utilisée par le calcul. Voir TAG_META :
// pct = affichée est raw×100 (faction damage comprise, choix assumé) ; flat = affichée = raw.
export const rawFromDisplay = (tag, display) => (tagUnit(tag) === 'flat' ? display : display / 100);
export const displayFromRaw = (tag, raw) => (tagUnit(tag) === 'flat' ? raw : raw * 100);

// Atténuation commune (indépendante de la qualité et du tag).
const baseAtten = (disposition) => SPECIFIC_FIT_ATTENUATION * disposition * RIVEN_BASE_DRAIN_FACTOR;

// Valeur BRUTE d'un buff à une qualité donnée (forward, = parseRiven pour un buff).
export function buffRaw({ rivenType, disposition, tag, numBuffs, numCurses, lvl = MAX_RANK, quality }) {
  const base = tagValue(rivenType, tag);
  if (base == null) return null;
  const curseAtten = Math.pow(1.25, numCurses);
  let v = base * baseAtten(disposition) * curseAtten;
  v *= lerp(0.9, 1.1, clamp01(quality));
  v *= NUM_BUFFS_ATTEN[Math.min(numBuffs, NUM_BUFFS_ATTEN.length - 1)];
  v *= lvl + 1;
  return v;
}

// Valeur BRUTE d'une malédiction à une qualité donnée (forward, = parseRiven pour un curse).
export function curseRaw({ rivenType, disposition, tag, numBuffs, numCurses, lvl = MAX_RANK, quality }) {
  const base = tagValue(rivenType, tag);
  if (base == null) return null;
  let v = base * -1 * baseAtten(disposition);
  v *= lerp(0.9, 1.1, clamp01(quality));
  v *= NUM_BUFFS_CURSE_ATTEN[Math.min(numBuffs, NUM_BUFFS_CURSE_ATTEN.length - 1)];
  v *= NUM_BUFFS_ATTEN[Math.min(numCurses, NUM_BUFFS_ATTEN.length - 1)];
  v *= lvl + 1;
  return v;
}

// Qualité q ∈ [0,1] retrouvée depuis une valeur AFFICHÉE (inversion, = unparseBuff/unparseCurse).
// Renvoie null si le tag est inconnu du type.
export function qualityFromDisplay({ rivenType, disposition, tag, isCurse, numBuffs, numCurses, lvl = MAX_RANK, displayValue }) {
  const base = tagValue(rivenType, tag);
  if (base == null) return null;
  let v = rawFromDisplay(tag, displayValue);
  v /= lvl + 1;
  if (isCurse) {
    v /= NUM_BUFFS_ATTEN[Math.min(numCurses, NUM_BUFFS_ATTEN.length - 1)];
    v /= NUM_BUFFS_CURSE_ATTEN[Math.min(numBuffs, NUM_BUFFS_CURSE_ATTEN.length - 1)];
    v /= baseAtten(disposition);
    v /= base;
    v /= -1;
  } else {
    v /= NUM_BUFFS_ATTEN[Math.min(numBuffs, NUM_BUFFS_ATTEN.length - 1)];
    v /= Math.pow(1.25, numCurses);
    v /= baseAtten(disposition);
    v /= base;
  }
  v -= 0.9; // 0.9..1.1 -> 0..0.2
  v /= 0.2; // 0..0.2 -> 0..1
  return v;
}

// Lettre S..F depuis une qualité q ∈ [0,1] (X = hors bande, valeur incohérente).
export function floatToGrade(q) {
  const value = lerp(-10, 10, q);
  if (value >= -11.5 && value <= 11.5) {
    if (value >= 9.5) return 'S';
    if (value >= 7.5) return 'A+';
    if (value >= 5.5) return 'A';
    if (value >= 3.5) return 'A-';
    if (value >= 1.5) return 'B+';
    if (value >= -1.5) return 'B';
    if (value >= -3.5) return 'B-';
    if (value >= -5.5) return 'C+';
    if (value >= -7.5) return 'C';
    if (value >= -9.5) return 'C-';
    return 'F';
  }
  return 'X';
}

// Plage affichée [pire roll q=0, meilleur roll q=1] d'un stat dans une config donnée.
export function statRange({ rivenType, disposition, tag, isCurse, numBuffs, numCurses, lvl = MAX_RANK }) {
  const fn = isCurse ? curseRaw : buffRaw;
  const lo = fn({ rivenType, disposition, tag, numBuffs, numCurses, lvl, quality: 0 });
  const hi = fn({ rivenType, disposition, tag, numBuffs, numCurses, lvl, quality: 1 });
  if (lo == null || hi == null) return null;
  return { min: displayFromRaw(tag, lo), max: displayFromRaw(tag, hi) };
}

// La carte n'affiche qu'1 décimale (« +0,5 », « +13,8% ») : la valeur RÉELLE peut différer de ±0,05
// (demi-pas d'arrondi) de ce qui est tapé/OCR. Sur une stat à bande ÉTROITE (Punch Through, ~0,1
// unité de large à bas rang) cette imprécision suffit à faire sortir un roll par ailleurs valide de
// sa bande — vu en vrai (Flux Rifle Croninok, rang 0 réel : Punch Through +0,5 tombait à 0,018 sous
// le minimum de sa bande, grade 'X' affiché pour un roll par ailleurs correct). Utilisé aux 2
// endroits où une valeur tapée est comparée à une bande : `gradeRiven` (grade affiché par stat) ET
// `detectRivenRank` (candidature d'un rang, plus bas).
const DISPLAY_ROUND_TOL = 0.05;

// Grade complet d'un riven saisi. `stats` = [{ tag, displayValue, isCurse }].
// Renvoie par-stat { tag, name, unit, displayValue, isCurse, quality, rollPct, grade, min, max }
// + note globale (moyenne des qualités des BUFFS ; les malédictions ont leur note à part).
export function gradeRiven({ rivenType, disposition, lvl = MAX_RANK, stats = [] }) {
  const numBuffs = stats.filter((s) => !s.isCurse).length;
  const numCurses = stats.filter((s) => s.isCurse).length;
  const rows = stats.map((s) => {
    const range = statRange({ rivenType, disposition, tag: s.tag, isCurse: !!s.isCurse, numBuffs, numCurses, lvl });
    // Une valeur juste HORS bande de moins d'un demi-pas d'arrondi est traitée comme collée au bord
    // de la bande (grade F/S extrême) plutôt que rejetée en 'X' — l'écart est indiscernable d'une
    // simple perte de précision d'affichage, pas d'une vraie valeur aberrante.
    let dv = s.displayValue;
    if (range && Number.isFinite(dv)) {
      const lo = Math.min(range.min, range.max), hi = Math.max(range.min, range.max);
      if (dv < lo && dv >= lo - DISPLAY_ROUND_TOL) dv = lo;
      else if (dv > hi && dv <= hi + DISPLAY_ROUND_TOL) dv = hi;
    }
    const q = qualityFromDisplay({ rivenType, disposition, tag: s.tag, isCurse: !!s.isCurse, numBuffs, numCurses, lvl, displayValue: dv });
    // Une malédiction PLUS FORTE = un roll RNG de "meilleure" qualité (même formule que les buffs :
    // le multiplicateur 0.9..1.1 amplifie le curse aussi) — mais c'est l'INVERSE de ce que le joueur
    // veut (un curse doux est préférable). Le grade/roll% AFFICHÉS pour une malédiction sont donc
    // l'INVERSE (1-q) de la qualité RNG brute (= désirabilité), pour matcher la lecture communautaire
    // (browse.wf/rivencalc, AlecaFrame — vérifié sur capture réelle : leur bande affiche pire→doux
    // gauche→droite, grade bas pour un curse fort). `quality` reste la valeur RNG BRUTE (référence
    // interne, ex. detectRivenRank) ; seuls rollPct/grade/min/max (affichage) sont inversés/permutés.
    const dq = s.isCurse && q != null ? 1 - q : q; // PAS clamp01 avant l'inversion : casserait la détection hors-bande ('X')
    return {
      tag: s.tag,
      name: tagName(s.tag, rivenType),
      unit: tagUnit(s.tag),
      displayValue: s.displayValue,
      isCurse: !!s.isCurse,
      quality: q,
      rollPct: dq == null ? null : Math.round(clamp01(dq) * 1000) / 10, // position dans la bande 90–110 (désirabilité pour un curse)
      grade: dq == null ? '?' : floatToGrade(dq),
      min: s.isCurse && range ? range.max : range?.min ?? null, // curse : pire (q=1) affiché en premier
      max: s.isCurse && range ? range.min : range?.max ?? null, // curse : plus doux (q=0) affiché en second
    };
  });
  const buffQ = rows.filter((r) => !r.isCurse && r.quality != null).map((r) => clamp01(r.quality));
  const avg = buffQ.length ? buffQ.reduce((a, b) => a + b, 0) / buffQ.length : null;
  return {
    stats: rows,
    numBuffs,
    numCurses,
    quality: avg,
    rollPct: avg == null ? null : Math.round(avg * 1000) / 10,
    grade: avg == null ? '?' : floatToGrade(avg),
  };
}

// Auto-détection du RANG (0..8) depuis les valeurs affichées, sans lire aucun pip/glyphe : la
// carte de riven ne montre le rang nulle part en chiffres (contrairement à un mod normal), donc
// l'OCR ne peut pas le lire. Mais le rang est un simple facteur multiplicatif (rang+1) commun à
// TOUTES les stats d'un même riven → au MAUVAIS rang supposé, l'inversion de qualité sort de la
// bande [0,1] pour CHAQUE stat à la fois (grade 'X') ; au BON rang, chaque stat retombe dans la
// bande (à des positions différentes : la qualité est bien indépendante par stat, cf. .rv-meter).
// On teste donc les 9 rangs et on ne garde que ceux où AUCUNE stat n'est hors bande.
// Un stat passe à `lvl` si sa valeur TELLE QUE TAPÉE grade valablement, OU si l'ajout/retrait du
// demi-pas d'arrondi la fait rentrer dans sa bande (les AUTRES stats gardent leur valeur exacte —
// seul CE stat est perturbé à chaque test, pour ne pas fausser numBuffs/numCurses ni les autres
// qualités, indépendantes entre elles).
function statPassesAtLvl(usable, idx, lvl, rivenType, disposition) {
  return [0, DISPLAY_ROUND_TOL, -DISPLAY_ROUND_TOL].some((d) => {
    const trial = usable.map((s, i) => (i === idx ? { ...s, displayValue: s.displayValue + d } : s));
    const grade = gradeRiven({ rivenType, disposition, lvl, stats: trial }).stats[idx]?.grade;
    return grade && grade !== 'X' && grade !== '?';
  });
}
export function detectRivenRank({ rivenType, disposition, stats = [] }) {
  if (!rivenType || disposition == null) return null;
  const usable = stats.filter((s) => Number.isFinite(s.displayValue));
  if (usable.length < 2) return null; // 1 seule stat : trop de rangs plausibles, pas fiable
  const candidates = [];
  for (let lvl = 0; lvl <= MAX_RANK; lvl++) {
    if (usable.every((_, idx) => statPassesAtLvl(usable, idx, lvl, rivenType, disposition))) candidates.push(lvl);
  }
  if (candidates.length === 1) return { rank: candidates[0], ambiguous: false, candidates };
  if (candidates.length > 1) return { rank: null, ambiguous: true, candidates };
  return { rank: null, ambiguous: false, candidates: [] };
}

// Godroll : valeur affichée IDÉALE (q=1) de chaque stat désiré, pour une config buffs/curses
// donnée. `buffs`/`curses` = listes de tags. Sert l'onglet « stats cibles ».
export function godroll({ rivenType, disposition, buffs = [], curses = [], lvl = MAX_RANK }) {
  const numBuffs = buffs.length;
  const numCurses = curses.length;
  const out = [];
  for (const tag of buffs) {
    const raw = buffRaw({ rivenType, disposition, tag, numBuffs, numCurses, lvl, quality: 1 });
    if (raw != null) out.push({ tag, name: tagName(tag, rivenType), unit: tagUnit(tag), isCurse: false, ideal: displayFromRaw(tag, raw) });
  }
  for (const tag of curses) {
    const raw = curseRaw({ rivenType, disposition, tag, numBuffs, numCurses, lvl, quality: 1 });
    if (raw != null) out.push({ tag, name: tagName(tag, rivenType), unit: tagUnit(tag), isCurse: true, ideal: displayFromRaw(tag, raw) });
  }
  return out;
}

// ---------- Équiper un riven dans le build creator (2026-08-31, demandé) ----------
// Un riven gradé peut occuper un slot GÉNÉRAL du rack (jamais Aura/Stance/Exilus/Posture — un
// riven n'est ni l'un ni l'autre en jeu), exactement comme un mod. `rivenModText` traduit son
// grade en texte « effet au rang max » façon WFCD (une ligne par stat, même grammaire que
// `mod.max_stats`) — consommé TEL QUEL par `modEffectText`/`parseModEffects` (buildstats.mjs),
// donc l'intégralité du calcul déjà vérifié du build creator (combinaison élémentaire, crit,
// statut, multishot, dégât de faction…) s'applique sans nouvelle mécanique de calcul. Un curse
// devient naturellement une ligne NÉGATIVE (même signe que `displayValue`, déjà correct — cf.
// gradeRiven) → « ce que le riven RETIRE » est absorbé par les mêmes formules soustractives que
// n'importe quel malus de mod.
//
// Coût de capacité (RIVEN_BASE_DRAIN) : réutilise la formule GÉNÉRIQUE `modDrain` (+1 par rang,
// cf. src/mod-compat.mjs/core.mjs) avec `base_drain=6, fusion_limit=8` plutôt qu'une progression
// dédiée — la vraie courbe en jeu (6 à rang 0, 18 à rang 8, sourcée par recoupement communautaire,
// PAS un tableau par rang vérifié wiki) n'est pas assez précisément confirmée pour justifier une
// 2ᵉ formule de coût à maintenir ; l'approximation reste cohérente avec le reste de l'app (même
// mécanique que tout mod) et l'écart au rang max (14 au lieu de 18) est assumé, pas caché — cf.
// docs/build-creator.md.
export const RIVEN_BASE_DRAIN = 6;
export const RIVEN_MAX_RANK = MAX_RANK;

// Une ligne « +50% Puncture » / « x1.55 Damage to Grineer » / « +7.5s Combo Duration » — la même
// grammaire que le texte WFCD d'un vrai mod. Dégâts de faction en forme MULTIPLICATIVE (seul
// format que `parseModEffects` reconnaît pour eux, cf. CLAUDE.md « x0,68 Damage to Infested »).
function rivenStatLine(stat, rivenType) {
  const name = tagName(stat.tag, rivenType);
  const unit = tagUnit(stat.tag);
  const v = Math.round((stat.displayValue ?? 0) * 100) / 100;
  if (/^Damage to /.test(name)) return `x${(1 + v / 100).toFixed(2)} ${name}`;
  const sign = v >= 0 ? '+' : '';
  if (unit === 'flat') return name === 'Combo Duration' ? `${sign}${v}s ${name}` : `${sign}${v} ${name}`;
  return `${sign}${v}% ${name}`;
}

// Texte complet (une ligne par stat), injecté tel quel comme `max_stats` du pseudo-mod riven.
// Normalise les stats d'un riven RÉSOLU (`resolveRiven`, routes/rivens.mjs) en tableau
// {tag,displayValue,isCurse} — qu'il soit GRADÉ (`riven.grade.stats`, valeurs déjà passées par
// gradeRiven) ou SANS grade (`riven.stats` bruts, cf. UNGRADED_RIVEN_TYPES/riven-data.mjs — armes
// de sentinelle : aucune table de valeurs vérifiée, mais la valeur AFFICHÉE reste celle saisie,
// telle quelle). Source commune pour équiper un riven dans le rack, gradé ou non : un riven de
// sentinelle doit quand même alimenter le build creator avec CE qu'il donne, juste sans lettre.
export function rivenDisplayStats(riven) {
  if (riven?.grade?.stats) return riven.grade.stats;
  // `riven.stats` (resolveRiven, routes/rivens.mjs) porte déjà `name`/`unit` (tagName/tagUnit) —
  // préservés ici pour que le consommateur (ex. la section « Riven — other stats » du readout)
  // n'ait pas besoin de les recalculer pour un riven sans grade.
  return (riven?.stats || []).map((s) => ({ tag: s.tag, name: s.name, unit: s.unit, displayValue: s.value, isCurse: !!s.curse }));
}

export function rivenModText(stats, rivenType) {
  return (stats || []).map((s) => rivenStatLine(s, rivenType)).join('\n');
}

// Stats du riven qu'AUCUNE formule de buildstats.mjs n'absorbe (Zoom, Ammo Maximum, Recoil, Punch
// Through, Slide Attack Critical Chance…) : détecté en PROBANT chaque ligne, seule, à travers le
// MÊME parseur plutôt qu'une liste tenue à la main — un futur ajout de stat modélisée côté
// buildstats.mjs (si Punch Through devient calculable un jour, par ex.) se répercute ici tout
// seul, sans oubli possible. Sert à peupler la section « Riven — other stats » du readout (ajout
// d'une ligne quand la stat n'a pas déjà la sienne, cf. CLAUDE.md).
// `unmodeled` (buildstats.mjs, 2026-09-05, cf. otherEffectsHTML) ignoré des DEUX côtés de la
// comparaison : c'est désormais LE MÊME signal que cette fonction traque à sa façon depuis avant
// (bug réel évité en l'écrivant — sans ce retrait, `unmodeled` non-vide ferait toujours DIVERGER
// la comparaison JSON, cassant la détection pour EXACTEMENT les stats qu'elle doit repérer).
const EMPTY_EFFECTS_JSON = JSON.stringify({ ...emptyEffects(), unmodeled: [] });
export function rivenUnmodeledStats(stats, rivenType) {
  return (stats || []).filter((s) =>
    JSON.stringify({ ...parseModEffects(rivenStatLine(s, rivenType)), unmodeled: [] }) === EMPTY_EFFECTS_JSON);
}
