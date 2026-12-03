// public/js/build-import.mjs — import d'un screenshot de l'écran « Upgrades » (Arsenal) pour
// pré-remplir un build : nom de config, mods, arcanes, aptitude Helminth. PARTIE PURE (testable,
// ce fichier) + orchestration navigateur (Canvas, tesseract.js) appelée depuis app.js — même
// découpage que riven-ocr.mjs/riven-grade.mjs (parsing pur, câblage dans la feuille/app.js).
//
// MÉTHODE (zéro coût, zéro dépendance — cf. décision utilisateur, pas d'API IA payante) :
//  1) OCR (tesseract.js, déjà vendorisé pour les rivens) lit les noms de mods/arcanes/config EN
//     TEXTE — fiable, c'est la partie « lecture » classique.
//  2) Le RANG (pips) et la POLARITÉ ne sont PAS du texte (pixels/icônes) → analyse d'image PURE
//     JS (Canvas.getImageData, zéro lib) : la barre de pips d'un mod (points cyan) / les losanges
//     d'une arcane (or) sont localisés en PROPORTION de la hauteur du bbox du nom (donné par
//     tesseract), pas en pixels absolus — robuste au zoom/résolution du screenshot. Ratios
//     calibrés le 2026-09-02 sur 2 captures réelles (scan ligne par ligne, cf. docs/build-creator.md)
//     — PREMIER JET, à affiner avec d'autres captures (annoncé à l'utilisateur, pas garanti parfait).
//  3) Helminth : la rangée d'icônes sous le texte « RANK BONUSES » (Warframe seulement) est
//     comparée par HACHAGE PERCEPTUEL (dHash maison) à l'icône native de la frame à cette position
//     ET à toutes les aptitudes Helminth POSSÉDÉES (state.ownedHelminth) — le meilleur match dit
//     si l'aptitude a été remplacée, et par quoi. Jamais d'OCR sur les icônes (pas de texte dessus).
//
// Rien n'est appliqué à l'aveugle : le résultat alimente un écran de vérification (même esprit que
// tout autre import du site — scan → revue → application), l'utilisateur corrige/valide.

// ---------- Normalisation & correspondance de texte (esprit riven-ocr.mjs) ----------
// Le « 's » possessif (« Boreal's Hatred », « Summoner's Wrath ») ressort de l'OCR sous 3 FORMES
// DIFFÉRENTES selon la capture (bug réel corrigé 2026-09-02, capture Uriel « Summoner's Wrath »
// toujours manquante après le fix Hildryn « Boreal's Hatred ») : jeton séparé propre (« 's » lu
// comme mot « s » à part, cas Hildryn — déjà géré par le split générique), collé au mot précédent
// SANS l'apostrophe (« Boreals »), ou ENTIÈREMENT ABSENT (« Summoner wath », aucune trace du « s »
// nulle part — cas Uriel, la 3ᵉ forme, jamais couverte avant). Un split générique produit tantôt 2
// tantôt 3 « mots » candidats selon la forme rencontrée, désynchronisant la comparaison position par
// position avec `matchWordsToCandidates`. Fix : le « 's » est retiré AVANT le découpage en mots —
// appliqué IDENTIQUEMENT au nom candidat ET au texte OCR (`normText` sert aux deux), les 3 formes
// convergent vers la MÊME normalisation (« boreal hatred », jamais « boreal s hatred »).
export const normText = (s) => (s || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/'s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Sous-découpe chaque « mot » OCR en tokens normalisés — un mot tesseract peut souder un chiffre
// parasite (coût de capacité, glyphe décoratif mal lu) au vrai mot : « 2-Sure » (vérifié sur
// capture réelle 2026-09-02, cf. docs/build-creator.md) au lieu de « Sure » séparé, ce qui aurait
// fait échouer une comparaison mot-à-mot stricte pour « Sure Footed ». `normText` explose déjà tout
// séparateur (y compris le tiret collé) en espace ; on récupère donc « 2 sure » → 2 tokens séparés,
// chacun hérite du bbox du mot OCR d'origine (approximation raisonnable : les sous-tokens d'un même
// mot sont visuellement adjacents dans SA boîte). Un mot voisin normal ne produit qu'un seul token.
export function flattenWordTokens(words) {
  const tokens = [];
  for (const w of words) {
    for (const p of normText(w.text).split(' ').filter(Boolean)) tokens.push({ text: p, bbox: w.bbox });
  }
  return tokens;
}

// Correspondance par TOKENS avec bbox (pas par ligne, ni par mot brut) — nécessaire car tesseract
// regroupe souvent PLUSIEURS tuiles voisines (même hauteur, ex. toute une rangée de mods) sur une
// seule « ligne » détectée, ET peut souder un caractère parasite à un mot (cf. flattenWordTokens
// ci-dessus) : une correspondance par ligne OU par mot brut ratait certains mods dans ces 2 cas.
// `words` = déjà PASSÉS PAR flattenWordTokens par l'appelant (build-import navigateur) — chaque
// entrée est un token normalisé unique, dans l'ordre de lecture.
// Fenêtre glissante par nombre de mots du nom candidat, candidats aux noms les PLUS LONGS
// (en mots) essayés en premier pour qu'un nom composé ne soit pas anticipé par un sous-mot d'un
// autre candidat plus court partageant un mot. Chaque MOT n'est consommé qu'une fois (une plage de
// mots déjà utilisée par un match ne peut pas en former un second) ; chaque CANDIDAT n'est retenu
// qu'une fois (pas 2 exemplaires du même mod dans un scan). bbox du match = union des bbox des mots
// consommés → région pip PRÉCISE même quand plusieurs mods partagent la même « ligne » tesseract.
// Fraction de recouvrement de 2 bbox (aire d'intersection / aire de la PLUS PETITE) — 0 si aucun
// recouvrement, 1 si l'une contient totalement l'autre.
function bboxOverlapFrac(a, b) {
  const ix0 = Math.max(a.x0, b.x0), iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1), iy1 = Math.min(a.y1, b.y1);
  const iw = Math.max(0, ix1 - ix0), ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0));
  const areaB = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
  return inter / Math.min(areaA, areaB);
}

// Distance de Levenshtein (édition) entre 2 mots courts — jamais des phrases entières, coût
// négligeable à cette échelle (un mot OCR contre un mot candidat).
function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const row = new Array(n + 1);
  for (let j = 0; j <= n; j++) row[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[n];
}

// Un mot OCR colle-t-il à un mot candidat ? EXACT toujours ; tolérance d'1 caractère (insertion/
// suppression/substitution) SEULEMENT si le mot candidat fait ≥5 lettres — bug réel corrigé
// (2026-09-02, capture réelle Hildryn Prime) : « Boreal's Hatred » lu « Boreal's Hated » (1 lettre
// manquante) par une passe OCR et « Oreal's Hatred » (1 lettre manquante à l'AUTRE bout) par
// l'autre — aucune des 2 lectures n'est exacte (donc jamais matché malgré la fusion des 2 passes,
// chacune ayant sa PROPRE erreur), mais chacune n'est qu'à 1 caractère du vrai mot. Sur un mot
// COURT (≤4 lettres) une tolérance d'1 caractère est bien trop permissive (« of » matcherait
// « on »/« or »/…) → exact seulement en dessous de 5 lettres.
function wordMatches(ocr, part) {
  if (ocr === part) return true;
  if (part.length < 5) return false;
  return levenshtein(ocr, part) <= 1;
}

export function matchWordsToCandidates(words, candidates) {
  const normWords = words.map((w) => normText(w.text));
  const used = new Array(words.length).fill(false);
  const prepared = candidates
    .map((c) => ({ c, parts: normText(c.name).split(' ').filter(Boolean) }))
    .filter((p) => p.parts.length && p.parts.join('').length >= 3)
    .sort((a, b) => b.parts.length - a.parts.length);

  const results = [];
  // Bbox déjà acceptées, pour rejeter un « sous-mod » qui n'est en fait qu'une 2ᵉ LECTURE du MÊME
  // texte physique — bug réel corrigé (2026-09-02, 2 passes OCR fusionnées, cf. biRunOcr) : le
  // même texte-écran lu 2 fois (une fois par passe) laisse une 2ᵉ occurrence inutilisée de
  // « Archon »+« Intensify » dans le tableau fusionné une fois la 1ʳᵉ consommée par le candidat
  // « Archon Intensify » — le candidat plus court « Intensify » (mod RÉEL et DISTINCT, mais absent
  // de cette capture) la trouvait alors et se faisait matcher à tort. Détecté par RECOUVREMENT DE
  // BBOX (même région d'écran), PAS par contenu de mots seul — un « Fortitude » standalone et un
  // « Transient Fortitude » à une position ÉCRAN DIFFÉRENTE restent 2 mods légitimes distincts.
  for (const { c, parts } of prepared) {
    const n = parts.length;
    let matched = false;
    for (let i = 0; i + n <= words.length && !matched; i++) {
      let clash = false;
      for (let k = 0; k < n && !clash; k++) if (used[i + k]) clash = true;
      if (clash) continue;
      let ok = true;
      for (let k = 0; k < n; k++) if (!wordMatches(normWords[i + k], parts[k])) { ok = false; break; }
      if (!ok) continue;
      const span = words.slice(i, i + n).map((w) => w.bbox);
      const bbox = {
        x0: Math.min(...span.map((b) => b.x0)), y0: Math.min(...span.map((b) => b.y0)),
        x1: Math.max(...span.map((b) => b.x1)), y1: Math.max(...span.map((b) => b.y1)),
      };
      if (results.some((r) => bboxOverlapFrac(bbox, r.bbox) > 0.5)) continue; // même région déjà retenue par un autre candidat → doublon de lecture
      for (let k = 0; k < n; k++) used[i + k] = true;
      results.push({ candidate: c, bbox });
      matched = true;
    }
  }
  return results;
}

// ---------- Pas de rangée (garde une utilité : ordre de lecture, cf. sortMatchesReadingOrder) ----------
// Le rang de mod/arcane N'EST PLUS LU au pixel (retiré 2026-09-02, demandé « ne cherche pas à lire
// le niveau des mods et arcanes, mets-les au max, éditable avant confirmation ») — malgré plusieurs
// passes de calibration au pixel réel (pas de rangée, comptage de pics de luminosité par maxima
// locaux…), la mesure restait imprécise sur certaines captures compressées/anti-aliasées (cf.
// historique détaillé dans docs/build-creator.md, plafond de fiabilité documenté). `computeRowPitch`
// reste nécessaire pour une autre raison : ordonner les correspondances mod/arcane dans l'ordre de
// lecture de la capture avant de les poser dans les slots (cf. sortMatchesReadingOrder ci-dessous).
// Repli du pas de rangée quand une seule rangée est visible dans le scan (rien à mesurer
// directement) — fraction de la HAUTEUR de l'image, vérifiée cohérente sur les 2 captures réelles
// disponibles (mods : 181/840 et 179/840 ; arcanes : un seul point de mesure, 280/840 — repli
// moins fiable faute d'une 2ᵉ capture à 2 arcanes pour confirmer, à surveiller aux prochains tests).
export const MOD_ROW_PITCH_FRACTION = 0.2155;
export const ARC_ROW_PITCH_FRACTION = 0.3333;

// Pas vertical entre rangées de cartes, mesuré depuis les bbox RÉELLEMENT détectés dans CE scan
// (se recalibre à chaque capture, contrairement à une constante fixe) : regroupe les centres Y des
// bbox en rangées (tolérance = moitié du repli — reste dans le bon ordre de grandeur tant que le
// repli n'est pas complètement faux), renvoie la MÉDIANE des écarts consécutifs entre rangées.
// Repli sur `fallback` si moins de 2 rangées détectées (impossible de mesurer un pas avec une
// seule rangée de mods/arcanes visible).
export function computeRowPitch(bboxes, fallback) {
  if (bboxes.length < 2) return fallback;
  const centers = bboxes.map((b) => (b.y0 + b.y1) / 2).sort((a, b) => a - b);
  const rows = [];
  let cluster = [centers[0]];
  for (let i = 1; i < centers.length; i++) {
    if (centers[i] - cluster[cluster.length - 1] < fallback * 0.5) cluster.push(centers[i]);
    else { rows.push(cluster.reduce((a, b) => a + b, 0) / cluster.length); cluster = [centers[i]]; }
  }
  rows.push(cluster.reduce((a, b) => a + b, 0) / cluster.length);
  if (rows.length < 2) return fallback;
  const deltas = [];
  for (let i = 1; i < rows.length; i++) deltas.push(rows[i] - rows[i - 1]);
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}

// Trie des correspondances DANS L'ORDRE DE LECTURE de la capture (rangée haut→bas, puis
// x gauche→droite DANS la rangée) — matchWordsToCandidates rend dans l'ordre du POOL de candidats
// (nom le plus long d'abord, pour la priorité de matching), sans rapport avec la position visuelle
// réelle sur l'écran. Sans ce tri, « le prochain slot général vide » posait les mods dans un ordre
// arbitraire au lieu de suivre la capture (signalé « pas le bon ordre de mods »). Même tolérance de
// clustering que `computeRowPitch` (moitié du pas de rangée) pour rester cohérent avec elle.
export function sortMatchesReadingOrder(matches, pitch) {
  if (matches.length < 2) return matches.slice();
  const withPos = matches.map((m) => ({ m, cy: (m.bbox.y0 + m.bbox.y1) / 2, x0: m.bbox.x0 }));
  withPos.sort((a, b) => a.cy - b.cy);
  withPos[0].row = 0;
  let row = 0;
  for (let i = 1; i < withPos.length; i++) {
    withPos[i].row = (withPos[i].cy - withPos[i - 1].cy < pitch * 0.5) ? withPos[i - 1].row : ++row;
  }
  withPos.sort((a, b) => a.row - b.row || a.x0 - b.x0);
  return withPos.map((w) => w.m);
}

// Rangée d'icônes Helminth (passive + 4 aptitudes) sous le texte « RANK BONUSES » — ratios MESURÉS
// au scan de pixels (pas à l'œil, cf. docs/build-creator.md) sur la capture réelle du 2026-09-02 :
// la rangée déborde largement le texte des 2 côtés (5 icônes plus larges que les lettres qui les
// annoncent). `top`/`bottom` × hauteur du bbox du texte (depuis son BAS) ; `left`/`right` × largeur
// du bbox (depuis son bord GAUCHE, `left` négatif car la rangée déborde à gauche du texte).
export const HELM_ROW_Y_RATIO = { top: 1.0, bottom: 2.9 };
export const HELM_ROW_X_RATIO = { left: -0.6, right: 1.55 };

// Région réelle de la rangée d'icônes Helminth à partir du bbox du texte-ancre « RANK BONUSES ».
export function helmRowRegionFromAnchor(bbox) {
  const w = Math.max(1, bbox.x1 - bbox.x0);
  const h = Math.max(1, bbox.y1 - bbox.y0);
  return {
    x0: bbox.x0 + HELM_ROW_X_RATIO.left * w, x1: bbox.x0 + HELM_ROW_X_RATIO.right * w,
    y0: bbox.y1 + HELM_ROW_Y_RATIO.top * h, y1: bbox.y1 + HELM_ROW_Y_RATIO.bottom * h,
  };
}

// Découpe la rangée en 5 segments égaux (passive puis 4 aptitudes, ordre fixe in-game) et renvoie
// le rectangle du segment d'index `idx` (0=passive, 1..4=aptitudes).
export function helmSegmentRect(row, idx) {
  const segW = (row.x1 - row.x0) / 5;
  return { x0: row.x0 + idx * segW, y0: row.y0, x1: row.x0 + (idx + 1) * segW, y1: row.y1 };
}

// Ancre « RANK BONUS(ES) » trouvée par MOTS (pas par ligne, cf. matchWordsToCandidates) : tesseract
// regroupe souvent ce texte avec le mod voisin sur la même « ligne » (vérifié réel) → le bbox de la
// LIGNE entière serait bien trop large et ferait rater helmRowRegionFromAnchor. On cherche le mot
// « RANK » suivi de près (2 mots max d'écart, tolère un mot parasite OCR entre les deux) d'un mot
// commençant par « BONUS », et renvoie l'union de leurs 2 bbox — juste le texte-ancre, rien d'autre.
export function findHelmAnchorBbox(words) {
  for (let i = 0; i < words.length; i++) {
    if (!/^rank$/i.test(normText(words[i].text))) continue;
    for (let j = i + 1; j <= i + 3 && j < words.length; j++) {
      if (/^bonus/i.test(normText(words[j].text))) {
        const a = words[i].bbox, b = words[j].bbox;
        return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
      }
    }
  }
  return null;
}

// ---------- En-tête d'item (« UPGRADES/BURSTON PRIME [30] ») ----------
// Nom de l'item affiché en haut à gauche — informatif seulement (jamais utilisé pour rediriger
// l'utilisateur ailleurs sans confirmation) : sert à avertir si le screenshot semble être celui
// d'un AUTRE objet que celui actuellement ouvert dans l'éditeur.
export function parseItemHeader(text) {
  const m = text.match(/UPGRADES\s*\/\s*([A-Z0-9][A-Z0-9 '&\-]{2,40})(?:\s*\[\d+\])?/i);
  return m ? m[1].trim() : null;
}

// ---------- Hachage perceptuel (dHash 8×8, maison — zéro dépendance) ----------
// `gray` = tableau PLAT de 9×8=72 valeurs de gris (0-255), déjà réduit par l'appelant (Canvas,
// drawImage avec lissage, cf. build-import navigateur). dHash compare chaque pixel à son voisin de
// DROITE (differential hash) : robuste aux variations de luminosité globale (contrairement à un
// hash moyenne), ce qui compte ici — l'icône capturée dans un screenshot n'a jamais exactement la
// même exposition/compression que l'icône de référence chargée depuis le catalogue.
export function dHash72(gray) {
  if (gray.length !== 72) throw new Error('dHash72 attend 72 valeurs (9x8)');
  let bits = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = gray[row * 9 + col];
      const right = gray[row * 9 + col + 1];
      bits += left < right ? '1' : '0';
    }
  }
  return bits;
}

export function hammingDistance(hashA, hashB) {
  if (hashA.length !== hashB.length) return Infinity;
  let d = 0;
  for (let i = 0; i < hashA.length; i++) if (hashA[i] !== hashB[i]) d++;
  return d;
}

// Meilleur candidat par distance de Hamming minimale (hash 64 bits dHash72) — `candidates` =
// [{...,hash}]. Renvoie {candidate, distance} ou null si la liste est vide. Un plus petit `distance`
// = meilleur match ; l'appelant décide du seuil de confiance (aucun seuil ici, jugement PUR).
export function bestHashMatch(targetHash, candidates) {
  let best = null; let bestDist = Infinity;
  for (const c of candidates) {
    if (!c.hash) continue;
    const d = hammingDistance(targetHash, c.hash);
    if (d < bestDist) { bestDist = d; best = c; }
  }
  return best ? { candidate: best, distance: bestDist } : null;
}
