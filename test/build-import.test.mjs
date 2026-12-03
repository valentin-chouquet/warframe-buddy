import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normText, matchWordsToCandidates, flattenWordTokens, computeRowPitch,
  parseItemHeader, dHash72, hammingDistance, bestHashMatch,
  helmRowRegionFromAnchor, helmSegmentRect, findHelmAnchorBbox,
} from '../public/js/build-import.mjs';

// Fabrique une liste de mots avec bbox à partir d'un texte "un mot par item", positionnés
// séquentiellement (x croissant, même y) — assez pour tester le comportement de fenêtre glissante
// sans dépendre de vraies coordonnées tesseract.
function wordsFrom(...texts) {
  return texts.map((t, i) => ({ text: t, bbox: { x0: i * 10, y0: 0, x1: i * 10 + 8, y1: 5 } }));
}

test('normText — accents, casse, ponctuation', () => {
  assert.equal(normText('Umbral Intensify'), 'umbral intensify');
  assert.equal(normText('  Amalgam  Serration!! '), 'amalgam serration');
  assert.equal(normText('Prime\nSelezar'), 'prime selezar');
});

// --- computeRowPitch : reproduit les 2 mesures RÉELLES (2026-09-02, cf. docs/build-creator.md)
// qui ont servi à recalibrer MOD_PIP_RATIO/ARC_PIP_RATIO après le bug de rang jamais détecté.
test('computeRowPitch — médiane des écarts entre rangées, capture réelle Chroma Prime', () => {
  // y0 des mods détectés (3 rangées : aura/exilus ~337, généraux ~517, généraux ~699) — fallback
  // réaliste (~180, sert aussi de tolérance de clustering) : un fallback absurde casserait le
  // regroupement en rangées lui-même (tolérance = fallback×0.5).
  const bboxes = [337, 337, 517, 519, 514, 699, 700, 697].map((y0) => ({ y0, y1: y0 + 30 }));
  const pitch = computeRowPitch(bboxes, 181);
  assert.ok(pitch > 170 && pitch < 190, `pitch=${pitch} attendu ~180`);
});

test('computeRowPitch — repli sur `fallback` si une seule rangée (rien à mesurer)', () => {
  const bboxes = [{ y0: 400, y1: 430 }, { y0: 405, y1: 435 }]; // même rangée, écart < tolérance
  assert.equal(computeRowPitch(bboxes, 181), 181);
  assert.equal(computeRowPitch([{ y0: 0, y1: 10 }], 181), 181); // <2 bbox
  assert.equal(computeRowPitch([], 181), 181);
});

test('parseItemHeader — extrait le nom, ignore le niveau entre crochets', () => {
  assert.equal(parseItemHeader('UPGRADES/BURSTON PRIME [30] MR5'), 'BURSTON PRIME');
  assert.equal(parseItemHeader('UPGRADES / CHROMA PRIME [30]'), 'CHROMA PRIME');
  assert.equal(parseItemHeader('CAPACITY 8/60'), null);
});

test('dHash72 — identique pour 2 images identiques, différent pour un dégradé inversé', () => {
  const flat = new Array(72).fill(128);
  const h1 = dHash72(flat);
  const h2 = dHash72(flat);
  assert.equal(h1, h2);
  assert.equal(hammingDistance(h1, h2), 0);
  // Dégradé croissant gauche->droite sur chaque ligne : tous les bits "1" (gauche < droite).
  const grad = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 9; col++) grad.push(col * 25);
  const h3 = dHash72(grad);
  assert.equal(h3, '1'.repeat(64));
  assert.equal(hammingDistance(h1, h3), 64); // opposé total (plat vs dégradé strictement croissant)
});

test('dHash72 — rejette une taille invalide', () => {
  assert.throws(() => dHash72([1, 2, 3]));
});

test('bestHashMatch — plus petite distance de Hamming gagne', () => {
  const target = '1'.repeat(64);
  const candidates = [
    { id: 'far', hash: '0'.repeat(64) },
    { id: 'close', hash: '1'.repeat(60) + '0000' },
    { id: 'exact', hash: '1'.repeat(64) },
  ];
  const m = bestHashMatch(target, candidates);
  assert.equal(m.candidate.id, 'exact');
  assert.equal(m.distance, 0);
});

test('bestHashMatch — liste vide -> null', () => {
  assert.equal(bestHashMatch('1'.repeat(64), []), null);
});

test('helmRowRegionFromAnchor — déborde le texte des 2 côtés, calibré sur capture réelle', () => {
  const bbox = { x0: 720, y0: 706, x1: 978, y1: 734 }; // "RANK BONUSES", mesuré 2026-09-02
  const row = helmRowRegionFromAnchor(bbox);
  assert.ok(row.x0 < bbox.x0, 'la rangée déborde à gauche du texte');
  assert.ok(row.x1 > bbox.x1, 'la rangée déborde à droite du texte');
  assert.ok(row.y0 > bbox.y1, 'la rangée est sous le texte');
});

test('helmSegmentRect — 5 segments égaux, contigus, dans l\'ordre', () => {
  const row = { x0: 0, x1: 500, y0: 10, y1: 30 };
  const segs = [0, 1, 2, 3, 4].map((i) => helmSegmentRect(row, i));
  for (const s of segs) assert.equal(s.x1 - s.x0, 100);
  assert.equal(segs[0].x0, 0);
  assert.equal(segs[4].x1, 500);
  assert.equal(segs[2].x0, segs[1].x1); // contigus
});

// --- matchWordsToCandidates : reproduit le cas RÉEL trouvé en test live (2026-09-02) où
// tesseract regroupe TOUTE une rangée de mods sur une seule "ligne" détectée : "Fortitude Shock
// Trooper Blind Rage Umbral Intensify" — un matching PAR LIGNE (matchLineToCandidate) n'en retenait
// qu'UN (le plus long nom). matchWordsToCandidates doit tous les retrouver, chacun avec SA PROPRE
// bbox (pas le bbox de la ligne entière).
test('matchWordsToCandidates — retrouve PLUSIEURS mods sur la même "ligne" fusionnée', () => {
  const words = wordsFrom('Fortitude', 'Shock', 'Trooper', 'Blind', 'Rage', 'Umbral', 'Intensify');
  const candidates = [
    { id: 1, name: 'Fortitude' }, { id: 2, name: 'Shock Trooper' },
    { id: 3, name: 'Blind Rage' }, { id: 4, name: 'Umbral Intensify' },
  ];
  const found = matchWordsToCandidates(words, candidates);
  const ids = found.map((f) => f.candidate.id).sort();
  assert.deepEqual(ids, [1, 2, 3, 4]);
});

test('matchWordsToCandidates — nom composé prioritaire sur un sous-mot d\'un autre candidat à une AUTRE position', () => {
  // "Transient Fortitude" (2 mots) et "Fortitude" (1 mot, mod DIFFÉRENT) apparaissent à 2 endroits
  // distincts du flux de mots — les deux doivent être retrouvés, sans que "Fortitude" ne vole le
  // mot de "Transient Fortitude" ni l'inverse.
  const words = wordsFrom('Shock', 'Trooper', 'Fortitude', 'Transient', 'Fortitude');
  const candidates = [{ id: 1, name: 'Fortitude' }, { id: 2, name: 'Transient Fortitude' }, { id: 3, name: 'Shock Trooper' }];
  const found = matchWordsToCandidates(words, candidates);
  const ids = found.map((f) => f.candidate.id).sort();
  assert.deepEqual(ids, [1, 2, 3]);
  const transient = found.find((f) => f.candidate.id === 2);
  assert.equal(transient.bbox.x0, 30); // débute au mot "Transient" (index 3 * 10)
});

test('matchWordsToCandidates — bbox du match = union des mots consommés (pas la ligne entière)', () => {
  const words = wordsFrom('Umbral', 'Intensify');
  const found = matchWordsToCandidates(words, [{ id: 1, name: 'Umbral Intensify' }]);
  assert.equal(found.length, 1);
  assert.equal(found[0].bbox.x0, 0);
  assert.equal(found[0].bbox.x1, 18); // fin du 2e mot (10+8)
});

test('matchWordsToCandidates — un candidat n\'est retenu qu\'une fois', () => {
  const words = wordsFrom('Fortitude', 'Fortitude');
  const found = matchWordsToCandidates(words, [{ id: 1, name: 'Fortitude' }]);
  assert.equal(found.length, 1);
});

// Bug réel corrigé (2026-09-02, 2 passes OCR fusionnées) : le MÊME texte-écran lu par 2 passes
// différentes produit 2 occurrences quasi identiques (même bbox) de « Archon »+« Intensify » — la
// 1ʳᵉ est consommée par « Archon Intensify », la 2ᵉ ne doit PAS être récupérée par le candidat
// plus court « Intensify » (mod réel distinct mais absent de cette capture), même si son nom est
// un sous-ensemble de mots du 1er — détecté par recouvrement de bbox (même région d'écran), pas
// par simple contenu de mots (cf. test « à une AUTRE position » juste au-dessus, qui doit lui
// rester retrouvé car à une position ÉCRAN différente).
test('matchWordsToCandidates — rejette un sous-mod dont la bbox recouvre un match déjà retenu (doublon de 2 passes OCR)', () => {
  const pass1 = wordsFrom('Archon', 'Intensify');
  const pass2 = pass1.map((w) => ({ ...w })); // MÊME bbox que la passe 1 — même texte-écran relu
  const words = [...pass1, ...pass2];
  const candidates = [{ id: 1, name: 'Archon Intensify' }, { id: 2, name: 'Intensify' }];
  const found = matchWordsToCandidates(words, candidates);
  const ids = found.map((f) => f.candidate.id).sort();
  assert.deepEqual(ids, [1]); // « Intensify » seul rejeté, doublon de la même région
});

// Bug réel corrigé (2026-09-02, capture réelle Hildryn Prime, signalé « manque Boreal's Hatred »)
// : une passe OCR lit « Boreal's Hated » (lettre manquante en fin), l'autre « Oreal's Hatred »
// (lettre manquante en début) — 2 erreurs DIFFÉRENTES, la fusion des 2 passes ne produit donc
// JAMAIS le mot exact. Tolérance d'1 caractère (≥5 lettres) sur chaque variante prise séparément.
test('matchWordsToCandidates — tolère 1 caractère d\'erreur OCR par mot (≥5 lettres), 2 lectures différentes du MÊME mot', () => {
  const candidates = [{ id: 1, name: "Boreal's Hatred" }]; // normText → ['boreal','hatred'] (« 's » retiré)
  const passEnd = flattenWordTokens(wordsFrom("Boreal's", 'Hated')); // « Hatred » lu « Hated » (1 lettre manquante en fin)
  const passStart = flattenWordTokens(wordsFrom("Oreal's", 'Hatred')); // « Boreal's » lu « Oreal's » (1 lettre manquante en début)
  assert.deepEqual(matchWordsToCandidates(passEnd, candidates).map((f) => f.candidate.id), [1]);
  assert.deepEqual(matchWordsToCandidates(passStart, candidates).map((f) => f.candidate.id), [1]);
});

// Bug réel corrigé (2026-09-02, capture réelle Uriel, re-signalé après le fix Hildryn ci-dessus —
// l'aura « Summoner's Wrath » manquait toujours) : le « 's » possessif peut ressortir de l'OCR sous
// 3 formes — jeton séparé propre (Hildryn, déjà géré), collé SANS apostrophe, ou ENTIÈREMENT
// ABSENT (« Summoner wath », aucune trace du « s » nulle part) — cette 3ᵉ forme désynchronisait le
// nombre de mots attendu (candidat à 3 parts « summoner »/« s »/« wrath » contre 2 tokens OCR réels)
// et aucune tolérance par mot ne peut réconcilier un DÉCALAGE de position. `normText` retire
// désormais le « 's » AVANT découpage, des 2 côtés de la comparaison — les 3 formes convergent.
test('matchWordsToCandidates — « \'s » possessif ENTIÈREMENT ABSENT de l\'OCR (pas juste mal lu)', () => {
  const candidates = [{ id: 1, name: "Summoner's Wrath" }];
  const words = flattenWordTokens(wordsFrom('Summoner', 'wath')); // « 's » et le « r » de Wrath tous deux absents
  assert.deepEqual(matchWordsToCandidates(words, candidates).map((f) => f.candidate.id), [1]);
});

test('matchWordsToCandidates — ne tolère PAS d\'erreur sur un mot COURT (<5 lettres, trop permissif)', () => {
  const words = wordsFrom('An', 'Rage'); // "An" au lieu de "Of" — ne doit jamais matcher "Of Rage"
  const candidates = [{ id: 1, name: 'Of Rage' }];
  assert.deepEqual(matchWordsToCandidates(words, candidates), []);
});

test('findHelmAnchorBbox — trouve "RANK" + "BONUS(ES)" même séparés par un mot parasite', () => {
  const words = wordsFrom('CAPACITY', 'RANK', 'BONUSES', 'Umbral');
  const bbox = findHelmAnchorBbox(words);
  assert.ok(bbox);
  assert.equal(bbox.x0, 10); // mot "RANK"
  assert.equal(bbox.x1, 28); // fin du mot "BONUSES"
});

test('findHelmAnchorBbox — absent si aucun "RANK BONUS" dans les mots', () => {
  assert.equal(findHelmAnchorBbox(wordsFrom('CAPACITY', '8', '60')), null);
});

// --- flattenWordTokens : reproduit le bug RÉEL trouvé en test live (2026-09-02) — un chiffre de
// coût de capacité collé au mot suivant par tesseract (« 2-Sure » au lieu de « 2 » + « Sure »)
// faisait échouer le match de "Sure Footed" (comparaison mot-à-mot stricte sur un mot brut soudé).
test('flattenWordTokens — explose un mot souci (chiffre+tiret+mot) en tokens séparés', () => {
  const words = wordsFrom('2-Sure', 'Footed');
  const tokens = flattenWordTokens(words);
  assert.deepEqual(tokens.map((t) => t.text), ['2', 'sure', 'footed']);
  // Les sous-tokens d'un même mot OCR héritent tous du bbox DE CE MOT (seule bbox disponible).
  assert.deepEqual(tokens[0].bbox, words[0].bbox);
  assert.deepEqual(tokens[1].bbox, words[0].bbox);
});

test('flattenWordTokens + matchWordsToCandidates — retrouve "Sure Footed" malgré le chiffre soudé', () => {
  const words = wordsFrom('2-Sure', 'Footed');
  const tokens = flattenWordTokens(words);
  const found = matchWordsToCandidates(tokens, [{ id: 1, name: 'Sure Footed' }]);
  assert.equal(found.length, 1);
  assert.equal(found[0].candidate.id, 1);
});

test('flattenWordTokens — mot propre inchangé (un seul token)', () => {
  const tokens = flattenWordTokens(wordsFrom('Fortitude'));
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].text, 'fortitude');
});
