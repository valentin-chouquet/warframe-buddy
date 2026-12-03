// src/duviri-map.mjs — module PUR (testé test/duviri-map.test.mjs) : normalise la page de données
// `Map:Duviri` du wiki (extension de cartes interactives, `?action=raw` = JSON) en une structure
// plate exploitable par le front.
//
// Source : https://wiki.warframe.com/index.php?title=Map:Duviri&action=raw
//   { mapImage, mapBounds:[[0,0],[4000,4000]], origin:"bottom-left", coordinateOrder:"xy",
//     categories:[{id,name,color,symbol,symbolColor,icon}],
//     markers:[{id, categoryId, position:[x,y], popup:{title,description,link:{url,label},image}}] }
//
// C'est la SEULE source structurée des points d'intérêt de Duviri : ni l'export DE ni WFCD
// n'exposent la géographie d'un open world (aucun `Module:` Lua Duviri non plus — vérifié).
//
// Trois transformations, toutes ici (le front ne recalcule rien) :
//   1. ORIGINE. Le wiki compte en `bottom-left` ; le DOM compte du haut → `y` est retourné
//      (`h - y`) et les deux axes sont exprimés en POURCENTAGE des bornes, donc indépendants
//      de la résolution de l'image servie (on sert une vignette 2048px d'un original 4000px).
//   2. COLLECTIBLES. Le marqueur pseudo « settings » (position 0,0) porte la config de la carte,
//      dont `collectibleCategories` = les catégories cochables (fragments, somachord, tablettes).
//      C'est de là que vient le suivi de collection par compte — on le remonte en drapeau de
//      catégorie et on jette le marqueur lui-même (ce n'est pas un lieu).
//   3. HUMEURS. Une partie des ressources ne pousse que sous certaines humeurs de la Spirale ;
//      l'info n'existe QUE dans la prose du popup (« only available during Joy, Envy, and Sorrow
//      mood spirals »). On l'extrait en liste de clés d'humeur pour croiser avec le cycle live.

// Les 5 humeurs de la Spirale (mêmes clés que le cycle `duviri` du serveur / CYCLE_META du front).
export const MOODS = ['joy', 'anger', 'envy', 'sorrow', 'fear'];

// Catégories du wiki qui ne sont pas des lieux (config de la carte).
const SKIP_CATEGORIES = new Set(['settings']);

// « File:UeymagMarker.png » → « UeymagMarker.png » (le proxy /img/ prend un nom de fichier nu).
function fileName(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  const bare = s.replace(/^File:/i, '').replace(/_/g, ' ').trim();
  return /\.(png|jpe?g|webp|gif)$/i.test(bare) ? bare : null;
}

// Prose d'un popup → humeurs pendant lesquelles le point est disponible, ou null (= toujours).
// Deux tournures rencontrées : « available during all moods » (→ null) et « only available
// during Joy, Envy, and Sorrow mood spirals » (→ ['joy','envy','sorrow']). On n'accepte la
// restriction que si la phrase dit explicitement « only » : une simple mention d'humeur
// ailleurs dans la prose (ex. « Appears when current Spiral is not Envy ») n'est pas une
// disponibilité — l'inverse produirait des faux positifs.
export function moodsFromText(text) {
  const s = String(text || '');
  if (!/only\s+available\s+during/i.test(s)) return null;
  const tail = s.slice(s.search(/only\s+available\s+during/i));
  const found = MOODS.filter((m) => new RegExp(`\\b${m}\\b`, 'i').test(tail));
  return found.length ? found : null;
}

// Nettoie un titre de popup : le wiki double parfois les espaces (« We are not what we were  Fragment N 1 »)
// et écrit les numéros « N 4 » (= n°4).
function cleanTitle(t) {
  return String(t || '').replace(/\s+/g, ' ').replace(/\bN\s+(\d+)\b/, '#$1').trim();
}

export function parseDuviriMap(raw) {
  const src = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!src || typeof src !== 'object') throw new Error('bad map payload');

  const bounds = Array.isArray(src.mapBounds) ? src.mapBounds : [[0, 0], [1, 1]];
  const [x0, y0] = bounds[0] || [0, 0];
  const [x1, y1] = bounds[1] || [1, 1];
  const w = (Number(x1) - Number(x0)) || 1;
  const h = (Number(y1) - Number(y0)) || 1;
  const flipY = String(src.origin || 'bottom-left') !== 'top-left';

  const markersRaw = Array.isArray(src.markers) ? src.markers : [];

  // Config de la carte : portée par le marqueur pseudo « settings ».
  const cfg = markersRaw.find((m) => m?.config)?.config || {};
  const collectible = new Set(Array.isArray(cfg.collectibleCategories) ? cfg.collectibleCategories : []);

  const catsRaw = Array.isArray(src.categories) ? src.categories : [];
  const catById = new Map();
  const categories = [];
  for (const c of catsRaw) {
    const id = String(c?.id || '').trim();
    if (!id || SKIP_CATEGORIES.has(id)) continue;
    const cat = {
      id,
      name: String(c.name || id).trim(),
      color: String(c.color || '').trim() || null,
      symbol: String(c.symbol || '').trim() || null,
      icon: fileName(c.icon),
      collectible: collectible.has(id),
      count: 0,
    };
    catById.set(id, cat);
    categories.push(cat);
  }

  const markers = [];
  for (const m of markersRaw) {
    const cat = String(m?.categoryId || '').trim();
    if (!cat || SKIP_CATEGORIES.has(cat) || !catById.has(cat)) continue;
    const pos = Array.isArray(m.position) ? m.position : null;
    if (!pos || pos.length < 2) continue;
    const px = Number(pos[0]);
    const py = Number(pos[1]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;

    const popup = m.popup || {};
    const desc = String(popup.description || '').replace(/\s+/g, ' ').trim();
    const linkUrl = String(popup.link?.url || '').trim();

    markers.push({
      // Clé STABLE de suivi de collection : `cat:id`. Les ids du wiki sont uniques par carte
      // mais numériques ; on les préfixe pour rester lisibles côté DB et immunes à un
      // renumérotage partiel d'une seule catégorie.
      key: `${cat}:${String(m.id ?? markers.length)}`,
      cat,
      // Pourcentages [0..100] depuis le coin HAUT-GAUCHE (indépendants de la taille d'image servie).
      x: ((px - Number(x0)) / w) * 100,
      y: (((flipY ? h - (py - Number(y0)) : py - Number(y0))) / h) * 100,
      title: cleanTitle(popup.title) || catById.get(cat).name,
      desc: desc || null,
      // Lien wiki : le champ est un TITRE de page (« Yao Shrub »), pas une URL.
      wiki: linkUrl || null,
      // Capture d'écran d'indice (fragments, entrées de grotte) — servie par le proxy /img/.
      img: fileName(popup.image),
      moods: moodsFromText(desc),
    });
    catById.get(cat).count++;
  }

  // Catégorie sans aucun marqueur = bruit du wiki (ex. « Tombstones » déclarée, jamais posée).
  const kept = categories.filter((c) => c.count > 0);

  return {
    image: String(src.mapImage || '').trim() || null,
    width: w,
    height: h,
    categories: kept,
    markers,
    collectibleTotal: markers.filter((m) => catById.get(m.cat)?.collectible).length,
  };
}

// Largeur de la vignette servie pour le PREMIER rendu du fond de carte. L'original du wiki fait
// 4000×4000 pour 7,7 Mo ; 2048px tombe à ~2,5 Mo. Le proxy /img/ reconnaît ce nom de vignette et
// va le chercher côté wiki (cf. THUMB_RE / WIKI_THUMB dans server.mjs).
export const MAP_THUMB_WIDTH = 2048;

// Vignette HAUTE définition, chargée À LA DEMANDE par le front au premier zoom appuyé (~1,8×) :
// à 8× sur un plateau de ~830 px, 2048 px c'est 3× d'agrandissement = bouillie visible. 3000px
// pèse 4,9 Mo (le wiki REFUSE 4000px : une vignette ne peut pas égaler l'original, HTTP 500).
export const MAP_THUMB_HI = 3000;

// « Duviri map with caves.png » → « 2048px-Duviri_map_with_caves.png » (nom de fichier à demander
// au proxy /img/). Le chemin de vignette MediaWiki est en underscores.
export function mapThumbName(image, width = MAP_THUMB_WIDTH) {
  const s = String(image || '').trim();
  return s ? `${width}px-${s.replace(/\s+/g, '_')}` : null;
}

// Vrai si le point est récoltable sous l'humeur donnée (pas de restriction = toujours).
export function availableUnder(marker, mood) {
  if (!marker?.moods || !marker.moods.length) return true;
  if (!mood) return true;
  return marker.moods.includes(String(mood).toLowerCase());
}
