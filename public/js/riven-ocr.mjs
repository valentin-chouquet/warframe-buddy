// public/js/riven-ocr.mjs — parseur PUR du texte OCR d'une capture de riven (testable, sans
// tesseract). L'appelant (rivens.mjs) fait tourner l'OCR (eng+fra) et passe le texte brut ici avec
// le catalogue de dispositions ; on en tire l'arme + les stats {tag,value,curse}. Bilingue EN/FR.
//
// 2 partis pris ROBUSTES à l'OCR (vérifiés sur cartes réelles) :
//  1) SEGMENTATION PAR VALEUR, pas par ligne : sur la carte, un intitulé long (« Chances de
//     Critique ») est coupé sur 2 lignes → une stat = un NOMBRE + tout le texte jusqu'au nombre
//     SUIVANT (sauts de ligne inclus). Lire ligne par ligne perdait la moitié du nom.
//  2) MATCH PAR RACINES de mots (pas par intitulé exact) : l'OCR fait des fautes (« Critigue »,
//     accents perdus). Une stat matche si sa/ses racine(s) sont présentes (« criti »+« chanc »).
//     Le motif le PLUS SPÉCIFIQUE (le plus de racines) gagne → « criti+degat » (Crit Damage)
//     l'emporte sur « degat » seul (Damage).

import { tagsForType, TAG_META } from './riven-data.mjs';

// Normalise : retire accents (é→e), casse, tout non-alphanumérique.
const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Motifs par tag : chaque motif = racines qui doivent TOUTES être présentes (EN + FR mêlés,
// normalisées sans accent). Racines choisies pour survivre à l'OCR (« criti » couvre
// critical/critique ; « chanc » couvre chance/chances ; « degat » couvre dégât/dégâts).
const STAT_PATTERNS = {
  WeaponDamageAmountMod: [['damage'], ['degat']],
  WeaponMeleeDamageMod: [['melee', 'damage'], ['degat', 'mele']],
  WeaponCritChanceMod: [['criti', 'chanc']],
  WeaponCritDamageMod: [['criti', 'damage'], ['criti', 'degat']],
  WeaponFireRateMod: [['fire', 'rate'], ['cadence'], ['attack', 'speed'], ['vitesse', 'attaq']],
  WeaponFireIterationsMod: [['multishot'], ['multico'], ['multit']],
  WeaponStunChanceMod: [['status', 'chanc'], ['statut', 'chanc']],
  WeaponProcTimeMod: [['status', 'durat'], ['duree', 'statut'], ['statut', 'duree']],
  WeaponClipMaxMod: [['magazine'], ['chargeur'], ['charge']],
  WeaponAmmoMaxMod: [['ammo'], ['munition']],
  WeaponReloadSpeedMod: [['reload'], ['recharge']],
  WeaponRecoilReductionMod: [['recoil'], ['recul']],
  WeaponZoomFovMod: [['zoom']],
  WeaponProjectileSpeedMod: [['projectile', 'speed'], ['projectile', 'vitesse'], ['vitesse', 'projectile']],
  WeaponPunctureDepthMod: [['punch', 'through'], ['penetr'], ['travers']],
  WeaponArmorPiercingDamageMod: [['puncture'], ['perforat']],
  WeaponImpactDamageMod: [['impact']],
  WeaponSlashDamageMod: [['slash'], ['tranchant']],
  WeaponFireDamageMod: [['heat'], ['chaleur']],
  WeaponFreezeDamageMod: [['cold'], ['froid']],
  WeaponElectricityDamageMod: [['electri']],
  WeaponToxinDamageMod: [['toxin']],
  WeaponFactionDamageGrineer: [['grineer']],
  WeaponFactionDamageCorpus: [['corpus']],
  WeaponFactionDamageInfested: [['infest']],
  WeaponMeleeFactionDamageGrineer: [['grineer']],
  WeaponMeleeFactionDamageCorpus: [['corpus']],
  WeaponMeleeFactionDamageInfested: [['infest']],
  ComboDurationMod: [['combo', 'durat'], ['combo', 'duree'], ['duree', 'combo']],
  SlideAttackCritChanceMod: [['slide', 'criti'], ['glissade'], ['criti', 'glissad']],
  WeaponMeleeRangeIncMod: [['range'], ['portee']],
  WeaponMeleeFinisherDamageMod: [['finisher'], ['finish'], ['execution']],
  WeaponMeleeComboEfficiencyMod: [['heavy', 'effic'], ['attaque', 'lourde'], ['lourde']],
  WeaponMeleeComboInitialBonusMod: [['initial', 'combo']],
  WeaponMeleeComboPointsOnHitMod: [['combo', 'count'], ['compteur', 'combo']],
  WeaponMeleeComboBonusOnHitMod: [['gain', 'combo']],
};

// Détecte l'arme : le nom (normalisé) le PLUS LONG contenu dans le texte OCR → « Soma Prime »
// l'emporte sur « Soma », un nom coupé sur 2 lignes reste trouvé (recherche dans tout le texte).
// `norm()` détruit TOUS les séparateurs (espaces/sauts de ligne compris) → sur le texte aplati,
// un caractère parasite adjacent (glyphe décoratif mal OCR, fin d'un mot précédent) peut souder un
// nom courtl à un nom PLUS LONG d'une autre arme réelle (« Furis » → « ...aFuris... » matché comme
// « Afuris »). Priorité à un match qui tombe sur une frontière de mot dans le texte ESPACÉ (nom
// entouré de séparateurs) ; repli sur le blob aplati si aucun match de frontière n'existe (nom
// coupé sur 2 lignes sans espace, cas déjà couvert avant ce correctif).
const normSpaced = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function detectWeapon(text, weapons) {
  const all = norm(text);
  const spaced = ` ${normSpaced(text)} `;
  let best = null; let len = 0;
  let bestBoundary = null; let lenBoundary = 0;
  for (const w of weapons) {
    const n = norm(w.name);
    if (n.length < 4 || !all.includes(n)) continue;
    if (n.length > len) { best = w; len = n.length; }
    const nSpaced = ` ${normSpaced(w.name)} `;
    if (spaced.includes(nSpaced) && n.length > lenBoundary) { bestBoundary = w; lenBoundary = n.length; }
  }
  return bestBoundary || best;
}

// MR requis (8-16). RECALIBRÉ sur OCR réel : le bandeau haut (MR + polarité) sort en BOUILLIE sur
// beaucoup de cartes (bordure décorative) → on ancre sur le token TEXTE « MR16 »/« MR 16 » quand il
// existe, sinon sur un bandeau haut PROPRE et court « 18 V » (chiffre collé au glyphe). Hors [8,16]
// = rejeté (ce n'est pas un MR de riven).
function detectMR(text) {
  let m = text.match(/\bMR\s*[:.]?\s*(\d{1,2})\b/i);
  if (!m) {
    for (const l of text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 2)) {
      if (l.length <= 8) { const mm = l.match(/(\d{1,2})\s*[VvDd]\b/); if (mm) { m = mm; break; } }
    }
  }
  if (m) { const n = +m[1]; if (n >= 8 && n <= 16) return n; }
  return null;
}

// Polarité — CONSERVATRICE (vérifié sur 3 cartes réelles : le glyphe est une ICÔNE stylisée, pas du
// texte → l'OCR du bandeau haut donne de la bouillie et un scan naïf produisait de FAUX madurai).
// On ne renvoie une polarité que sur un signal PROPRE : V/D collé à un token « MR<n> », ou un
// bandeau haut court « 18 V ». Sinon null (mieux vaut vide que faux — l'utilisateur choisit).
// Naramon (barre) ne produit AUCUN caractère fiable → jamais auto-détecté.
function detectPolarity(text) {
  let m = text.match(/\bMR\s*\d{1,2}\s*([VvDd])\b/i) || text.match(/\b([VvDd])\s*MR\s*\d{1,2}\b/i);
  if (!m) {
    for (const l of text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 2)) {
      if (l.length <= 8) { const mm = l.match(/\d{1,2}\s*([VvDd])\b/); if (mm) { m = mm; break; } }
    }
  }
  if (!m) return null;
  const t = m[1].toLowerCase();
  return t === 'v' ? 'madurai' : t === 'd' ? 'vazarin' : null;
}

// Rerolls. RECALIBRÉ : le ↻ sort souvent en lettre (« O10 » = ↻10). Priorité au nombre qui SUIT le
// token MR sur la même ligne d'info (« MR16 O10 » → 10), puis au glyphe ↻, puis au dernier entier
// de la ligne d'info du bas (« PM 8 ↻ 39 » → 39).
function detectRerolls(text) {
  const near = text.match(/\bMR\s*\d{1,2}\D{1,4}(\d{1,4})\b/i);
  if (near) return +near[1];
  const g = text.match(/[↻⟳↺⟲⭮⭯]\s*(\d{1,4})/);
  if (g) return +g[1];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  if (/%/.test(last)) return null;
  const ints = [...last.matchAll(/\b(\d{1,4})\b/g)].map((x) => +x[1]);
  return ints.length >= 2 ? ints[ints.length - 1] : null;
}

// Nom grammatical du riven : les mots de la ligne d'arme MOINS le nom d'arme (« Nukor Critaata » →
// « Critaata »). Ligne d'arme = celle qui contient le nom d'arme, sans %.
function detectRivenName(text, weapon) {
  if (!weapon) return null;
  const wn = norm(weapon.name);
  const wnWords = new Set(weapon.name.split(/\s+/).map(norm).filter(Boolean));
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || /%/.test(line) || !norm(line).includes(wn)) continue;
    let name = line.split(/\s+/).filter((w) => { const n = norm(w); return n && !wnWords.has(n); })
      .join(' ').replace(/[^A-Za-z' -]/g, '').replace(/\s+/g, ' ').trim();
    // Nom grammatical COUPÉ sur la ligne suivante (« Ampi-\nlexidex ») → recoller la suite.
    if (name.endsWith('-') && lines[i + 1] && !/[%\d]/.test(lines[i + 1])) {
      const cont = lines[i + 1].replace(/[^A-Za-z-]/g, '').trim();
      if (cont) name += cont;
    }
    return (name.length >= 2 && name.length <= 40) ? name : null;
  }
  return null;
}

// Meilleur tag pour un intitulé : motif le plus SPÉCIFIQUE (plus de racines, puis plus long).
// « Damage »/« Dégât » seul (WeaponDamageAmountMod) est le motif le PLUS générique — son unique
// racine se retrouve aussi DANS le libellé de toute stat de dégât élémentaire/faction/mêlée captée
// via segmentation-par-valeur (« Damage to Infested » contient « damage » ET « infest »). Sur
// une racine unique de MÊME longueur (« damage »=6=« corpus »/« infest »=6), le score de base était
// à égalité → gagnait par ordre d'insertion, pas par pertinence (constaté : « Damage to Infested »
// mal tagué en simple « Damage »). Pénalisé pour ne gagner que si rien de plus spécifique ne matche.
function matchStat(labelNorm, opts) {
  let best = null; let bestScore = 0;
  for (const o of opts) {
    for (const pat of o.patterns) {
      if (pat.every((r) => labelNorm.includes(r))) {
        let score = pat.length * 1000 + pat.join('').length;
        if (pat.length === 1 && (pat[0] === 'damage' || pat[0] === 'degat')) score -= 900;
        if (score > bestScore) { bestScore = score; best = o; }
      }
    }
  }
  return best;
}

export function parseRivenScan(text, weapons = []) {
  const weapon = detectWeapon(text, weapons);
  const rivenType = weapon?.riven_type || null;
  const stats = [];
  const meta = { mastery_req: detectMR(text), polarity: detectPolarity(text), rerolls: detectRerolls(text), riven_name: detectRivenName(text, weapon) };
  if (!rivenType) return { weapon, riven_type: null, stats, ...meta };

  const opts = tagsForType(rivenType)
    .map((tag) => ({ tag, unit: TAG_META[tag]?.unit || 'pct', negBase: !!TAG_META[tag]?.negBase, patterns: STAT_PATTERNS[tag] || [] }))
    .filter((o) => o.patterns.length);

  // Tous les nombres signés du texte, avec leur position. Une stat = un nombre + le texte jusqu'au
  // nombre suivant (couvre les intitulés coupés sur plusieurs lignes). Certaines stats (faction
  // damage) s'affichent en jeu au format MULTIPLICATIF « x1,56 »/« x0,68 » plutôt qu'en delta
  // signé — un multiplicateur >1 est un buff, <1 une malédiction ; converti en delta % équivalent
  // ((mult-1)×100) pour rejoindre le même pipeline que le format « +N% ». Le « x » doit être
  // COLLÉ à un chiffre et non précédé d'une lettre (lookbehind) pour ne pas happer un « x » de fin
  // de mot ordinaire (« Max 8 »).
  const valRe = /([+\-−–]?)\s*((?<![A-Za-z])x)?\s*(\d+(?:[.,]\d+)?)\s*%?/gi;
  const nums = [];
  let m;
  while ((m = valRe.exec(text)) !== null) {
    const num = parseFloat(m[3].replace(',', '.'));
    if (!Number.isFinite(num)) continue;
    const value = m[2] ? (num - 1) * 100 : (/[-−–]/.test(m[1]) ? -1 : 1) * num;
    nums.push({ value, start: m.index, end: m.index + m[0].length });
  }
  for (let i = 0; i < nums.length; i++) {
    const label = norm(text.slice(nums[i].end, i + 1 < nums.length ? nums[i + 1].start : text.length));
    if (label.length < 3) continue;
    const best = matchStat(label, opts);
    if (!best || stats.some((s) => s.tag === best.tag)) continue;
    let val = nums[i].value;
    // Garde anti-chiffre parasite : l'OCR colle parfois un « 1 » devant (« 1284,4 » au lieu de
    // « 284,4 »). Aucune stat pct de riven n'atteint 1000% → on retire les centaines-mille en trop.
    if (best.unit === 'pct' && Math.abs(val) >= 1000) val = Math.sign(val) * (Math.abs(val) % 1000);
    // Malédiction : perdue par l'OCR (ni couleur ni section) → déduite du SIGNE.
    let curse;
    if (best.negBase) curse = val > 0;
    else curse = val < 0;
    stats.push({ tag: best.tag, value: Math.round(val * 100) / 100, curse });
    if (stats.length >= 4) break;
  }
  return { weapon, riven_type: rivenType, stats, ...meta };
}
