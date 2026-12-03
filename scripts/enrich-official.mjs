// scripts/enrich-official.mjs — Variante : enrichit la base DIRECTEMENT depuis le
// CDN officiel de Digital Extremes (content.warframe.com/PublicExport), exactement
// comme décrit sur WARFRAME_Wiki:Porting_PublicExport.
//
// Procédé officiel :
//   1. Récupérer l'index : /PublicExport/index_en.txt.lzma  (compressé LZMA)
//   2. Le décompresser -> liste des manifestes du build courant, sous la forme
//      "ExportWarframes_en.json!<hash>" (le hash change à chaque mise à jour).
//   3. Pour chaque manifeste utile, récupérer
//      /PublicExport/Manifest/<nom_complet_avec_hash> (JSON brut, non compressé)
//      et le parser (après nettoyage des caractères de contrôle parasites, défaut
//      connu de l'export officiel).
//
// PRÉREQUIS particuliers :
//   - Accès réseau à content.warframe.com (ouvert depuis une machine grand public ;
//     il peut être bloqué dans certains environnements d'exécution).
//   - Un décompresseur LZMA en JS : `npm i lzma` (uniquement pour CE script ;
//     l'application elle-même ne dépend de rien).
//
// Les VERSIONS du jeu ne figurent PAS dans le Public Export officiel : on réutilise
// donc la liste des patchlogs WFCD pour cet onglet (seule source structurée connue).
//
// Lancement : npm i lzma && node --experimental-sqlite scripts/enrich-official.mjs

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getDb, setMeta } from '../src/db.mjs';
import { partSlotOf, kitgunGripClass } from '../src/modular.mjs';
import { RJ_ARM_SLOTS, RJ_HOUSES } from '../src/railjack.mjs';
import { rjArmamentRows, parseComponentTiers, parseComponentTraits, parsePlexusMods, resolveRjArmamentUniqueNames } from '../src/railjack-wiki.mjs';
import { stripDeTags, cleanName, modMaxStats, modLevelStats, pickCanonicalMods } from '../src/wfcd-mods.mjs';
import { parseMissionsData, farmLocationsFromWiki } from '../src/wiki-farm.mjs';
import { parseProximaNodes, proximaLabel } from '../src/proxima-nodes.mjs';
import {
  COSMETIC_KINDS, parseCosmeticsLua, parseSigilsLua, buildFrameCodenameMap, frameFromInternalName,
  operatorTarget, petSpeciesTarget, parseCosmeticAcquisitionTable, classifyCosmeticAcquisition,
  normalizeCosmeticName,
} from '../src/cosmetics.mjs';
import { parseDuviriMap } from '../src/duviri-map.mjs';
import { parseGlyphsWfcd } from '../src/glyphs.mjs';
import { parseHonoriaLua } from '../src/honoria.mjs';
import { parseWeaponPassivesWiki } from '../src/weapon-passives.mjs';
import { extractPassiveSection, passiveTranscludeTarget, resolveWarframePassive, warframePassivePage } from '../src/warframe-passives.mjs';
import { resolveSigilRealNames, normalizeFlavourText } from '../src/de-flavour-resolve.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CDN = 'https://content.warframe.com/PublicExport';
const INDEX = `${CDN}/index_en.txt.lzma`;
const MANIFEST = `${CDN}/Manifest`;
const PATCHLOGS = 'https://raw.githubusercontent.com/WFCD/warframe-patchlogs/master/data/patchlogs.json';
const WFCD_ITEMS = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json';
const SOLNODES = 'https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/solNodes.json';
// Catégories WFCD à charger pour construire le map uniqueName -> imageName
const WFCD_CATEGORIES = ['Warframes', 'Primary', 'Secondary', 'Melee', 'Sentinels', 'Pets', 'Archwing', 'Arch-Gun', 'Arch-Melee', 'SentinelWeapons', 'Misc'];

// productCategory (officiel) -> (catégorie normalisée, regroupement "slot").
// Les valeurs non listées sont ignorées (mods, ressources, etc.).
const PRODUCT_CATEGORY = {
  Suits:           { category: 'Warframe',  slot: 'Warframe'  }, // warframes
  MechSuits:       { category: 'Necramech', slot: 'Necramech' }, // Necramechs (Voidrig, Bonewidow)
  SpaceSuits:      { category: 'Archwing',  slot: 'Archwing'  }, // archwings
  LongGuns:        { category: 'Primary',   slot: 'Weapon'    },
  Pistols:         { category: 'Secondary', slot: 'Weapon'    },
  Melee:           { category: 'Melee',     slot: 'Weapon'    },
  SpaceGuns:       { category: 'Archwing',  slot: 'Weapon'    }, // armes archwing
  SpaceMelee:      { category: 'Archwing',  slot: 'Weapon'    },
  SentinelWeapons: { category: 'Sentinel',  slot: 'Weapon'    },
  Sentinels:       { category: 'Sentinel',  slot: 'Companion' },
  KubrowPets:      { category: 'Pet',       slot: 'Companion' }, // kubrows / kavats / moas...
  OperatorAmps:    { category: 'Amp',       slot: 'Amp'       }, // Sirocco (amp Drifter, WitW)
};

// Manifestes à télécharger (préfixes). On ne prend que ce qui nous intéresse.
const WANTED_MANIFESTS = ['ExportWarframes', 'ExportWeapons', 'ExportSentinels', 'ExportAbilities'];

// --- Wiki communautaire (wiki.warframe.com) : SECOURS D'IMAGE UNIQUEMENT ---
// L'export officiel de DE est désormais republié rapidement (il contient tous les
// items du jour) : il est la SOURCE UNIQUE du catalogue. On NE complète plus la liste
// des items depuis le wiki. On le garde seulement comme secours pour les VIGNETTES :
// le jour d'une mise à jour, l'image d'un item neuf n'est pas encore servie par le CDN
// alors qu'elle existe déjà sur le wiki. On parse donc ses modules de données Lua juste
// pour indexer les candidats d'image par nom (cf. étape 2c → backfill 2e).
const WIKI = 'https://wiki.warframe.com/w';
const WIKI_API = 'https://wiki.warframe.com/api.php';

// Nettoie le wikitext de la section « Acquisition » d'un mod en texte lisible.
function cleanWikitext(s) {
  let t = s;
  t = t.replace(/\{\{[Rr]ef\b[^{}]*\}\}/g, '');                            // refs (notes de bas de page) = bruit
  t = t.replace(/^\s*===+[^\n]*$/gm, '');                                  // sous-titres résiduels (=== … ===)
  t = t.replace(/\{\{BuildRequire(?:[^{}]|\{\{[^{}]*\}\})*\}\}/gi, '');     // boîte de recette (peut contenir 1 template imbriqué)
  t = t.replace(/\{\{[^{}]*=[^{}]*\}\}/g, '');                             // autres boîtes à params nommés = bruit
  t = t.replace(/\{\{(?:clr|-)\}\}/gi, '');                                // templates de mise en page
  t = t.replace(/\[\[File:[^\]]*\]\]/gi, '');                              // images inline
  t = t.replace(/^\*\*\s?/gm, '   – ').replace(/^\*\s?/gm, '• ');          // puces
  // Monnaies : {{cc|N}}=crédits, {{dc|N}}=ducats, {{pc|N}}=platine → « N⟦cr⟧/⟦du⟧/⟦pl⟧ »
  // (marqueurs remplacés par l'icône côté front). À FAIRE avant la règle générique.
  t = t.replace(/\{\{cc\|([^}|]+)\}\}/gi, '$1⟦cr⟧').replace(/\{\{dc\|([^}|]+)\}\}/gi, '$1⟦du⟧')
       .replace(/\{\{pc\|([^}|]+)\}\}/gi, '$1⟦pl⟧');
  // {{Resource|Nom|Libellé}} → « Libellé⟦ic:Nom⟧ » : garde le libellé + marqueur d'icône
  // (le front résout /img/<Nom sans espaces>.png via le proxy ; onerror → retire si absente).
  // Nom de fichier d'icône = nom de la ressource SANS espaces, mais on GARDE la ponctuation
  // (le wiki nomme « Kullervo'sBane.png » avec l'apostrophe ; tout retirer donnait un 404).
  t = t.replace(/\{\{Resource\|([^}|]+)(?:\|([^}|]+))?[^}]*\}\}/gi, (_m, base, disp) => (disp || base) + '⟦ic:' + base.replace(/\s+/g, '') + '⟧');
  t = t.replace(/\{\{(?:Faction|Icon|M|Weapon|Mod|Item)\|([^}|]+)(?:\|[^}]*)?\}\}/gi, '$1');
  t = t.replace(/\{\{[^{}|]*\|([^{}|]+)(?:\|[^{}]*)?\}\}/g, '$1');           // {{tpl|arg|…}} → 1er arg
  t = t.replace(/\{\{([^}|]+)\}\}/g, '$1');                                  // {{tpl}} → tpl
  t = t.replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1').replace(/\[https?:\/\/\S+\]/g, ''); // liens externes
  t = t.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1'); // liens wiki
  t = t.replace(/'''?/g, '').replace(/<[^>]+>/g, '');                        // gras/italique, html
  t = t.replace(/\.\s+(Note (?:however|that)\b)/gi, '.\n$1');                // caveat « Note… » à la ligne
  t = t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
  return t;
}
// Borne une note à ~max caractères, coupée à une fin de phrase/ligne (jamais en plein mot).
function capNote(t, max) {
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('\n'));
  return (stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.trimEnd() + '…').trim();
}
// Extrait le corps d'un template wiki `{{<name>|...}}` par appariement d'accolades (gère
// l'imbrication `{{}}`/`[[]]`). Beaucoup de pages frames portent l'acquisition dans
// `{{Acquisition|name=X|<prose>}}` (param positionnel) plutôt qu'un titre `== Acquisition ==`.
// On jette les params NOMMÉS (`clé=…`) et joint les params positionnels restants.
function extractTemplate(wt, name) {
  const re = new RegExp('\\{\\{\\s*' + name + '\\b', 'i'); const mm = re.exec(wt); if (!mm) return null;
  let i = mm.index + 2, j = i, depth = 1;
  while (j < wt.length && depth > 0) {
    if (wt.startsWith('{{', j)) { depth++; j += 2; continue; }
    if (wt.startsWith('}}', j)) { depth--; j += 2; continue; }
    j++;
  }
  const inner = wt.slice(i, j - 2);
  const parts = []; let cur = '', d = 0;
  for (let k = 0; k < inner.length; k++) {
    if (inner.startsWith('{{', k) || inner.startsWith('[[', k)) { d++; cur += inner.substr(k, 2); k++; continue; }
    if (inner.startsWith('}}', k) || inner.startsWith(']]', k)) { d--; cur += inner.substr(k, 2); k++; continue; }
    if (inner[k] === '|' && d === 0) { parts.push(cur); cur = ''; continue; }
    cur += inner[k];
  }
  parts.push(cur);
  const body = parts.slice(1).filter((p) => !/^\s*[A-Za-z0-9_]+\s*=/.test(p)).join('\n').trim();
  return body || null;
}
// Gunblades (Redeemer/Redeemer Prime/Sarpa/Vastilok/Stropha) : le tir alt-fire a un
// multishot/punch-through INNÉS (pas des mods) — absents de tout export DE/WFCD structuré
// (vérifié : ni ExportWeapons officiel ni warframe-items n'exposent ces champs pour les
// mêlées). Seule source : prose wiki de CHAQUE page arme (« Innate multishot of N pellets »,
// variantes « firing out N pellets/bullets » — Redeemer/Sarpa n'énoncent que le nombre de
// pellets, jamais un punch-through chiffré ; Stropha tire un choc unique, aucun nombre écrit
// nulle part → laissé absent plutôt que supposé 1). Scrapé ici plutôt que codé en dur pour
// rester correct si le wiki est mis à jour (nerf/buff) sans retouche du script.
// Les 5 pages sont récupérées en UN batch (fetchWikitextBatch, mémoïsé au 1er appel) au lieu de
// 5 requêtes `action=parse` séquentielles — même hôte wiki déjà sollicité par les notes
// d'acquisition juste avant, chaque requête évitée compte contre le rate-limit 429.
let _gunbladeWts = null; // Promise<Map(titre → wikitext)>
async function fetchGunbladeInnate(pageTitle) {
  try {
    _gunbladeWts ||= fetchWikitextBatch([...GUNBLADE_NAMES]).catch(() => new Map());
    const wt = (await _gunbladeWts).get(pageTitle) || '';
    if (!wt) return null;
    let multishot = null;
    let m = wt.match(/[Ii]nnate\s*\[\[multishot\]\]\s*of\s*(\d+)\s*pellets/);
    if (!m) m = wt.match(/firing\s+(?:out\s+)?(\d+)\s+pellets/i);
    if (!m) m = wt.match(/firing\s+out\s+(\d+)\s+bullets/i);
    if (m) multishot = Number(m[1]);
    let punchThrough = null;
    const pt = wt.match(/[Ii]nnate\s*(\d+(?:\.\d+)?)\s*meters?\s*\[\[punch through\]\]/);
    if (pt) punchThrough = Number(pt[1]);
    return multishot || punchThrough ? { multishot, punchThrough } : null;
  } catch { return null; }
}
// Section « Acquisition » d'un wikitext → note nettoyée ou null (parse PUR ; le fetch est
// batché via fetchWikitextBatch, cf. les deux boucles de notes d'acquisition dans main()).
function acqNoteFromWikitext(wt) {
  if (!wt) return null;
  // On s'arrête au PREMIER titre suivant — y compris un sous-titre `=== Historical ===`
  // (`\n==` couvre `==` ET `===…`) : le bloc « Historical/Notes/Trivia » est du bruit.
  // Repli sur le template `{{Acquisition|...}}` (forme employée par beaucoup de frames).
  const m = wt.match(/==\s*Acquisition\s*==([\s\S]*?)(?:\n==|$)/);
  const body = m ? m[1] : extractTemplate(wt, 'Acquisition');
  if (!body) return null;
  const txt = cleanWikitext(body);
  return txt && txt.length > 3 ? capNote(txt, 700) : null;
}

// --- Coûts en standing des offres de syndicat (onglet Syndicates → plat/rep) ---
// L'export officiel de DE N'EXPOSE PAS les boutiques de syndicat (aucun ExportSyndicates dans
// l'index public). Le wiki, lui, décrit chaque offre via le template `{{SynOfferBox|image|Nom|
// libellé|Coût|Rang…}}` : le 2e param = nom de l'item (= notre `name` de mod/arcane), le 4e =
// coût en STANDING. On scrape donc les 17 pages de syndicat + les pages VENDEUR qu'elles
// transcluent (`{{Transclude|Cavalero#Offerings}}` pour les arcanes des Holdfasts/Quills/Vox…),
// et on construit un index nom→coût. Le 2e param est parfois un NOM DE PAGE (underscore, ex. Bond
// mods de compagnon `Restorative_Bond`) → parseSynOfferBoxes ramène `_` à l'espace. Le reste NULL
// (là où le wiki n'a aucun SynOfferBox du bon nom, ex. mod « Hunt ») → « p/rep » masqué côté front.
const SYNDICATE_WIKI_PAGES = [
  'Steel Meridian', 'Arbiters of Hexis', 'Cephalon Suda', 'The Perrin Sequence', 'Red Veil',
  'New Loka', 'Cephalon Simaris', 'Conclave', 'Ostron', 'Solaris United', 'Vox Solaris',
  'The Quills', 'The Holdfasts', 'Entrati', 'Necraloid', 'Ventkids', "Kahl's Garrison",
];
// Pages vendeur additionnelles : certaines offres d'arcane ne sont pas atteignables par transclude
// depuis la page de syndicat (Little Duck pour Vox Solaris, etc.) → scrapées directement aussi.
const SYNDICATE_VENDOR_PAGES = ['Little Duck', 'Onkko', 'Cavalero', 'Archimedean Yonta', 'Hombask'];

// Récupère le wikitext brut d'une page (via l'API MediaWiki, backoff partagé fetchWikiJson).
async function fetchWikitext(pageTitle) {
  const enc = pageTitle.split('/').map(encodeURIComponent).join('/');
  const u = `${WIKI_API}?action=parse&page=${enc}&prop=wikitext&format=json&formatversion=2`;
  const d = await fetchWikiJson(u);
  return d?.parse?.wikitext || '';
}
// Ajoute au Map(nom minuscule → coût) toutes les offres `{{SynOfferBox|img|Nom|libellé|Coût|…}}`
// d'un wikitext (2e param = nom, 4e = coût en standing). Nom normalisé (casse/espaces/underscore)
// pour matcher notre catalogue quelle que soit la casse (« Path Of Statues » ↔ « Path of Statues »)
// — le 2e param est parfois un NOM DE PAGE wiki (underscore, ex. Bond mods `Restorative_Bond`),
// sinon `restorative_bond` ne matchait pas `Restorative Bond` et le p/rep restait masqué.
// `names` (Set optionnel) reçoit TOUS les noms offerts, indépendamment de l'unité du coût : sert
// la LISTE-BLANCHE « réellement vendu » (écarte le bruit de drop WFCD côté groupSyndicateWares).
// Le coût, lui, n'est retenu que s'il est en STANDING (via le choix des pages appelantes : Chipper
// = Vosfor → passé en names-seuls, pas dans la map de coûts).
function parseSynOfferBoxes(wt, into, names) {
  const re = /\{\{SynOfferBox\|([^}]*)\}\}/g;
  let m;
  while ((m = re.exec(wt))) {
    const p = m[1].split('|').map((s) => s.trim());
    const name = (p[1] || '').replace(/\[\[|\]\]/g, '').replace(/[\s_]+/g, ' ').trim().toLowerCase();
    if (!name) continue;
    names?.add(name);
    const cost = Number((p[3] || '').replace(/[, ]/g, ''));
    if (into && cost > 0) into.set(name, cost);
  }
}
// Pages VENDEUR transcluses par un wikitext de syndicat (`{{Transclude|X#Offerings}}`).
function syndicateTranscludes(wt) {
  const tre = /\{\{Transclude\|([^#}|]+)#Offerings\}\}/g;
  const subs = []; let m;
  while ((m = tre.exec(wt))) subs.push(m[1].trim());
  return subs;
}
// Vendeurs dont les offres se paient dans une AUTRE monnaie que le standing (Kahl's Garrison =
// Vosfor via Chipper) : leur page n'est PAS agrégée dans les coûts (le « 40 » n'est pas du
// standing, un p/rep en sortirait faux), mais leurs noms comptent pour la liste-blanche (les mods
// Archon y sont réellement vendus → ne pas les traiter comme du bruit de drop).
const SYNDICATE_NAME_ONLY_PAGES = ['Chipper'];

// Scrape en une passe : { costs (nom→standing), offered (Set de noms réellement vendus, toutes
// monnaies confondues, pour la liste-blanche anti-bruit) }.
async function fetchSyndicateOfferings() {
  const costs = new Map();
  const offered = new Set();
  try {
    // 2 phases BATCHÉES (fetchWikitextBatch) : pages de 1er niveau, puis les pages vendeur
    // qu'elles transcluent (jamais vues en phase 1). ~25 requêtes séquentielles → 2.
    // Les pages NAME_ONLY (Chipper=Vosfor) n'alimentent QUE la liste-blanche, pas les coûts.
    const nameOnly = new Set(SYNDICATE_NAME_ONLY_PAGES);
    const lvl1 = [...SYNDICATE_WIKI_PAGES, ...SYNDICATE_VENDOR_PAGES, ...SYNDICATE_NAME_ONLY_PAGES];
    const wts1 = await fetchWikitextBatch(lvl1);
    const seen = new Set(lvl1);
    const subs = []; // [titre, coûts oui/non]
    for (const p of lvl1) {
      const wt = wts1.get(p);
      if (!wt) continue;
      parseSynOfferBoxes(wt, nameOnly.has(p) ? null : costs, offered);
      for (const s of syndicateTranscludes(wt)) {
        if (seen.has(s)) continue;
        seen.add(s);
        subs.push([s, !nameOnly.has(p)]);
      }
    }
    const wts2 = await fetchWikitextBatch(subs.map(([s]) => s));
    for (const [s, withCosts] of subs) {
      const wt = wts2.get(s);
      if (wt) parseSynOfferBoxes(wt, withCosts ? costs : null, offered);
    }
  } catch { /* non bloquant */ }
  return { costs, offered };
}

// --- Offres de syndicat, source DONNÉES (browse.wf, warframe-public-export-plus) ---
// `ExportSyndicates.json` (extraction du client DE servie par browse.wf — même famille que les
// ExportRegions/ExportChallenges déjà utilisés côté serveur pour les bounties) expose la boutique
// RÉELLE de chaque syndicat : `favours[] = { storeItem, standingCost, requiredLevel }`.
// `storeItem` = unique_name préfixé `/StoreItems/` → appariement par **unique_name** (exact,
// insensible aux homonymes/renommages — le talon d'Achille de l'appariement par nom du scrape
// wiki). Vérifié contre le scrape wiki (2026-07-18) : 0 divergence de coût sur les items communs,
// +39 coûts que le wiki n'avait pas (23 mods, 16 arcanes). `ExportVendors.json` complète la
// LISTE-BLANCHE seule (vendeurs en monnaie non-standing, ex. Chipper/Vosfor → mods Archon) :
// `items[].storeItem`, aucun coût standing à en tirer (itemPrices = KahlCreds/Vosfor…).
// Le scrape wiki (fetchSyndicateOfferings) reste en COMPLÉMENT : coûts appliqués seulement là où
// l'export n'a rien donné (ex. Health Conversion, dont l'unique_name WFCD retenu est la variante
// Tau `/Lotus/Upgrades/Tau/…`, absente des favours), et UNION des listes-blanches.
const PE_EXPORT_BASE = 'https://browse.wf/warframe-public-export-plus/';
async function fetchExportSyndicateOfferings() {
  const costs = new Map(); // unique_name → coût standing
  const offered = [];      // unique_names offerts (toutes monnaies confondues)
  const strip = (s) => String(s || '').replace('/StoreItems/', '/');
  try {
    const r = await fetch(PE_EXPORT_BASE + 'ExportSyndicates.json', { signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      for (const s of Object.values(await r.json())) {
        for (const f of s.favours || []) {
          const un = strip(f.storeItem);
          if (!un) continue;
          offered.push(un);
          if (f.standingCost > 0 && !costs.has(un)) costs.set(un, f.standingCost);
        }
      }
    }
  } catch { /* non bloquant : le scrape wiki reste en repli complet */ }
  try {
    const r = await fetch(PE_EXPORT_BASE + 'ExportVendors.json', { signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      for (const v of Object.values(await r.json())) {
        for (const it of v.items || []) {
          const un = strip(it.storeItem);
          if (un) offered.push(un); // liste-blanche seule — jamais de coût (autre monnaie)
        }
      }
    }
  } catch { /* idem */ }
  return { costs, offered };
}

// Noms de mods éligibles au slot Exilus (Warframe ET arme), scrapés du wiki : WFCD `isExilus`
// (Mods.json) ne flagge QUE des mods de Warframe (34) — les mods Exilus d'arme (Ammo Mutation,
// Stabilizer, Aerial Ace…, convertis en Exilus-only à l'introduction du slot arme) n'ont AUCUN
// champ dédié côté WFCD, d'où ce scrape (catégories wiki dédiées, vérifiées : 158 + 74 membres,
// signalé par l'utilisateur — Acceltra montrait exactement les mêmes mods dans Exilus et dans un
// slot général, is_exilus=1 (WFCD) n'ayant jamais couvert que les mods de Warframe).
// Le wiki communautaire renvoie 429 (rate-limit) si trop de requêtes lui arrivent d'affilée —
// déjà probable à ce stade de l'enrich (390 notes d'acquisition d'items + 232 de mods juste
// avant/après sollicitent le même hôte). Retry avec backoff court (500ms/1500ms) avant d'abandonner
// — sans ça, `fetchExilusModNames`/`fetchPveConclaveModNames` retombaient silencieusement sur un
// résultat vide un run sur deux (piège vérifié : 0 correspondance malgré une logique juste,
// confirmé en isolant les mêmes requêtes hors contexte d'enrich où elles réussissaient).
async function fetchWikiJson(url) {
  // Backoff plus long/plus de tentatives que le premier essai (500/1500ms, insuffisant : un run
  // réel a re-429 malgré ce retry, remis à 0 mod Exilus d'arme silencieusement — cf. commentaire
  // fetchExilusModNames). Respecte l'en-tête `Retry-After` du wiki quand fourni.
  for (const delay of [0, 1000, 2500, 5000, 9000]) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (r.ok) return await r.json();
      if (r.status !== 429) return null;
      const ra = Number(r.headers.get('retry-after'));
      if (ra > 0) await new Promise((res) => setTimeout(res, Math.min(ra * 1000, 15000)));
    } catch { /* retry */ }
  }
  return null;
}
// --- Récupération BATCHÉE de wikitext : l'API MediaWiki accepte jusqu'à 50 titres par requête
// (`action=query&prop=revisions&rvslots=main`). Remplace les anciennes boucles « 1 page = 1
// requête + pause » (~850 requêtes wiki par enrich, la moitié du temps total) par ~30 requêtes.
// `&redirects=1` : suit les redirections (l'ancien `action=parse&page=` ne le faisait pas → une
// page-redirection rendait `#REDIRECT [[X]]` et la note était perdue ; ici on la GAGNE).
// Renvoie Map(titre demandé → wikitext | null si page absente). Le mapping réponse→demande
// passe par `normalized` (underscores/casse) puis `redirects`, chaînés (3 sauts max).
const WIKI_BATCH = 50;
async function fetchWikitextBatch(titles) {
  const out = new Map();
  const uniq = [...new Set(titles)].filter(Boolean);
  for (let i = 0; i < uniq.length; i += WIKI_BATCH) {
    const chunk = uniq.slice(i, i + WIKI_BATCH);
    if (i) await new Promise((r) => setTimeout(r, 250)); // courtoisie entre lots
    const u = `${WIKI_API}?action=query&prop=revisions&rvslots=main&rvprop=content&redirects=1` +
      `&format=json&formatversion=2&titles=${encodeURIComponent(chunk.join('|'))}`;
    const d = await fetchWikiJson(u);
    if (!d?.query) { for (const t of chunk) out.set(t, null); continue; }
    const fwd = new Map((d.query.normalized || []).map((n) => [n.from, n.to]));
    const redir = new Map((d.query.redirects || []).map((r) => [r.from, r.to]));
    const byTitle = new Map();
    for (const p of d.query.pages || []) {
      byTitle.set(p.title, p.missing ? null : (p.revisions?.[0]?.slots?.main?.content ?? null));
    }
    for (const t of chunk) {
      let k = fwd.get(t) ?? t;
      for (let hop = 0; hop < 3 && redir.has(k); hop++) k = redir.get(k);
      out.set(t, byTitle.get(k) ?? null);
    }
  }
  return out;
}
async function fetchExilusModNames() {
  const names = new Set();
  for (const cat of ['Exilus Mods', 'Exilus Weapon Mods']) {
    const u = `${WIKI_API}?action=query&list=categorymembers&cmtitle=${encodeURIComponent('Category:' + cat)}&cmlimit=500&format=json`;
    const d = await fetchWikiJson(u);
    for (const m of d?.query?.categorymembers || []) {
      const t = m.title || '';
      if (/^(Category|File|User):/.test(t) || t === 'Exilus Mods' || t === 'Drift Mods') continue;
      names.add(t.toLowerCase());
    }
  }
  return names;
}
// --- Incarnon (tracking des armes Incarnon) ---
// Deux familles : (1) GENESIS = adaptateur posé sur une arme classique (pages wiki « <Arme>
// Incarnon Genesis », catégorie Category:Incarnon ; l'intro liste les ARMES concernées via
// {{Weapon|Nom}}, variantes Prime/Vandal/Mk1/Prisma incluses). (2) INNÉ = arme à Incarnon
// intégré (Zariman/Sanctum/Isleweaver : Laetum, Phenmor, Felarx, Innodem, Praedos, Onos…),
// dont la table d'évolution est sur SA PROPRE page. Dans les deux cas : table « ===Evolutions=== »
// → par palier EVOn, les CHOIX de perk { n: nom, e: effet }. La liste des innés est lue sur la
// page « Incarnon » (sous-sections de « ==Incarnon Weapons== » dont le titre n'est PAS « Genesis »).

// Nom de perk placeholder d'une page wiki BROUILLON : « EVO2-1 »… → jamais stocké.
const INC_STUB_NAME = /^EVO\s*\d+\s*[-–]\s*\d+$/i;
// Texte d'effet d'un perk → une ligne lisible (tooltip front) : templates/liens/gras nettoyés.
function cleanPerkEffect(s) {
  let t = (s || '').replace(/<!--[\s\S]*?-->/g, '');
  t = t.replace(/\{\{(?:D|A|M|WF|W|Weapon|Mod|DR|Icon)\|([^}|]+)(?:\|([^}]*))?\}\}/gi, (_m, a, b) => b || a);
  t = t.replace(/\{\{[^{}|]*\|([^{}|]+)(?:\|[^{}]*)?\}\}/g, '$1').replace(/\{\{([^{}]+)\}\}/g, '$1');
  t = t.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1');
  t = t.replace(/'''?/g, '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
  t = t.split(/\n+/).map((x) => x.replace(/^[\s*:#]+/, '').trim()).filter(Boolean).join(' · ');
  t = t.replace(/\s+/g, ' ').trim();
  return t.length > 240 ? t.slice(0, 237).trimEnd() + '…' : t;
}
// Découpe une ligne de table wiki en cellules (séparées par \n| ou \n!), attributs « style=…| » retirés.
function incRowCells(row) {
  const parts = ('\n' + row).split(/\n[|!]/).slice(1);
  return parts.map((p) => {
    const idx = p.indexOf('|');
    if (idx >= 0) { const before = p.slice(0, idx); if (/=/.test(before) && !/[[{*]/.test(before) && !/\n/.test(before)) p = p.slice(idx + 1); }
    return p.replace(/^\s+/, '').replace(/\s+$/, '');
  });
}
// Parse la table « ===Evolutions=== » → [{tier:'EVO1', options:[{n:'nom', e:'effet'}]}, …].
// Par option (1 ligne de table) : la cellule de NOM porte l'icône [[File:…64px…]], l'EFFET est la
// cellule suivante (puces). [] si page brouillon (icônes commentées / noms placeholder EVO2-1).
function parseIncarnonEvolutions(wt) {
  wt = wt.replace(/<!--[\s\S]*?-->/g, ''); // retire les commentaires HTML (icônes commentées des brouillons)
  let i = wt.search(/===?\s*Evolutions?\s*===?/i); if (i < 0) return null;
  let s = wt.indexOf('{|', i); if (s < 0) return null;
  let e = wt.indexOf('\n|}', s);
  const tbl = wt.slice(s, e < 0 ? wt.length : e);
  const rows = tbl.split(/\n\|-/);
  const tiers = []; let cur = null;
  for (const row of rows) {
    if (/Evolution(?:\s+\w+)?\s+Challenge/i.test(row)) continue; // « Evolution Challenge » / « Evolution II Challenge »
    const hm = row.match(/!\s*(?:rowspan="?\d+"?\s*\|?\s*)?\s*(EVO\d)/i);
    if (hm) { cur = { tier: hm[1].toUpperCase(), options: [] }; tiers.push(cur); }
    if (!cur) continue;
    const cells = incRowCells(row);
    const ni = cells.findIndex((c) => /\[\[\s*File:[^\]]*?(?:64px|center)/i.test(c) && /[A-Za-z]/.test(c.replace(/\[\[[^\]]*\]\]/g, '')));
    if (ni < 0) continue;
    let name = cells[ni].split(/\[\[\s*File:/i)[0].replace(/'''/g, '').replace(/^\W+|\W+$/g, '').replace(/\s+/g, ' ').trim();
    if (!name || INC_STUB_NAME.test(name) || !/[A-Za-z]/.test(name)) continue;
    const eff = cleanPerkEffect(cells[ni + 1] || '');
    if (!cur.options.some((o) => o.n === name)) cur.options.push({ n: name, e: eff });
  }
  return tiers.filter((t) => t.options.length);
}
// Armes concernées par une page GENESIS (intro) : {{Weapon|Nom}} ou {{Weapon|1=Nom}}.
function incarnonWeaponsFromIntro(wt, page) {
  const head = wt.slice(0, 700);
  const set = new Set(); let m;
  const re = /\{\{\s*Weapon\s*\|\s*(?:\d+\s*=\s*)?([^}|]+?)\s*(?:\|[^}]*)?\}\}/gi;
  while ((m = re.exec(head))) set.add(m[1].trim());
  if (!set.size) set.add(page.replace(/\s+Incarnon Genesis$/i, '').trim()); // repli : nom de la page
  return [...set];
}
// Pages GENESIS listées dans la galerie de la page « Incarnon » elle-même (sous-sections
// « ===Incarnon Genesis <Type>=== », une ligne par adaptateur : `…|link=<Arme> Incarnon
// Genesis|…`) — SUPPLÉMENT à `Category:Incarnon` (2026-09-01, signalé « Strun manque » : la page
// « Strun Incarnon Genesis » existe bel et bien mais n'est simplement PAS taguée dans la
// catégorie, un oubli éditorial du wiki, pas une absence réelle — vérifié via `action=opensearch`).
// Cette galerie n'a jamais ce défaut de tag (elle EST la liste de référence de la page hub), donc
// l'union des deux sources couvre un futur oubli de catégorie similaire sans rien coder en dur.
function genesisPagesFromGallery(mainWt) {
  const out = new Set();
  const re = /link=([^|\n]+?\sIncarnon Genesis)\s*\|/gi;
  let m; while ((m = re.exec(mainWt))) out.add(m[1].trim());
  return [...out];
}
// Armes INNÉES : sous-sections non-Genesis de « ==Incarnon Weapons== » (Zariman/Sanctum/Isleweaver…).
function innateIncarnonWeapons(mainWt) {
  const a = mainWt.search(/==\s*Incarnon Weapons\s*==/i), b = mainWt.search(/==\s*Incarnon Checklist\s*==/i);
  if (a < 0) return [];
  const sec = mainWt.slice(a, b < 0 ? a + 9000 : b);
  const out = new Set();
  for (const blk of sec.split(/\n===/)) {
    const head = (blk.match(/^=*\s*([^=\n]+?)\s*=*\n/) || [])[1] || '';
    if (/Genesis/i.test(head)) continue; // les sous-sections « Incarnon Genesis * » sont les adaptateurs
    let m; const re = /\{\{\s*Weapon\s*\|\s*(?:\d+\s*=\s*)?([^}|]+?)\s*(?:\|[^}]*)?\}\}/gi;
    while ((m = re.exec(blk))) out.add(m[1].trim());
  }
  return [...out];
}
// Récupère TOUT le catalogue Incarnon : Map<nom d'arme lc → {perks: JSON|null, innate: 0|1}>.
// GENESIS via la catégorie + INNÉS via la page « Incarnon ». perks=null = page brouillon
// (l'arme reste marquée Incarnon ; l'éditeur affichera « perks non documentés »).
// Non bloquant (renvoie une map vide / partielle si le wiki échoue). Pages récupérées en
// BATCH (fetchWikitextBatch, 50/requête) : ~52 requêtes throttlées → 3-4.
async function fetchIncarnonCatalog() {
  const out = new Map();
  try {
    // 0) Page hub « Incarnon » (sert aux 2 étapes : galerie Genesis en supplément de la catégorie,
    // ET sous-sections innées) — un seul fetch, réutilisé.
    const mainWt = (await fetchWikitextBatch(['Incarnon'])).get('Incarnon');

    // 1) GENESIS — catégorie Category:Incarnon UNION galerie de la page hub (cf.
    // genesisPagesFromGallery : couvre une page existante mais oubliée de la catégorie).
    const cu = `${WIKI_API}?action=query&list=categorymembers&cmtitle=${encodeURIComponent('Category:Incarnon')}&cmlimit=500&format=json`;
    const cr = await fetch(cu, { signal: AbortSignal.timeout(10000) });
    const catPages = cr.ok ? (((await cr.json())?.query?.categorymembers) || []).map((x) => x.title).filter((t) => /\sIncarnon Genesis$/i.test(t)) : [];
    const galleryPages = mainWt != null ? genesisPagesFromGallery(mainWt) : [];
    const pages = [...new Set([...catPages, ...galleryPages])];
    const genesisWts = await fetchWikitextBatch(pages);
    for (const page of pages) {
      const wt = genesisWts.get(page);
      if (wt == null) continue;
      const tiers = parseIncarnonEvolutions(wt);
      const perks = tiers && tiers.length ? JSON.stringify(tiers) : null;
      for (const w of incarnonWeaponsFromIntro(wt, page)) out.set(w.toLowerCase(), { perks, innate: 0 });
    }
    // 2) INNÉS — page « Incarnon » → sous-sections non-Genesis → page propre de chaque arme
    if (mainWt != null) {
      const weapons = innateIncarnonWeapons(mainWt);
      const wts = await fetchWikitextBatch(weapons);
      for (const w of weapons) {
        const wt = wts.get(w);
        const tiers = wt != null ? parseIncarnonEvolutions(wt) : null;
        out.set(w.toLowerCase(), { perks: tiers && tiers.length ? JSON.stringify(tiers) : null, innate: 1 });
      }
    }
  } catch {}
  return out;
}

// Groupes du module Warframes/data parcourus pour l'index d'images.
const WIKI_FRAME_GROUPS = { Warframes: 1, Archwings: 1, Necramechs: 1 };
// Sous-modules Weapons/data/<x> parcourus pour l'index d'images.
const WIKI_WEAPON_MODULES = { primary: 1, secondary: 1, melee: 1, archwing: 1, companion: 1 };

async function loadLzma() {
  try {
    const mod = await import('lzma');
    return mod.default || mod;
  } catch {
    console.error(
      "\n✘ Module 'lzma' introuvable.\n" +
      "  Ce script lit l'index officiel, compressé en LZMA.\n" +
      "  Installez-le d'abord :  npm i lzma\n" +
      "  (ou utilisez scripts/enrich.mjs, qui n'en a pas besoin.)\n"
    );
    process.exit(1);
  }
}

function lzmaDecompress(lzma, bytes) {
  // L'API pure-JS `lzma` expose decompress(data, cb) ; on la promisifie.
  return new Promise((resolve, reject) => {
    try {
      lzma.decompress(bytes, (result, err) => {
        if (err) return reject(err);
        resolve(typeof result === 'string' ? result : Buffer.from(result).toString('utf8'));
      });
    } catch (e) { reject(e); }
  });
}

async function getBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} pour ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function getJsonSanitized(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} pour ${url}`);
  let txt = await res.text();
  // L'export officiel contient parfois des caractères de contrôle bruts au sein
  // des chaînes (retours à la ligne dans les descriptions) qui cassent JSON.parse.
  // On les retire : la structure JSON n'a pas besoin de ces caractères.
  txt = txt.replace(/[\u0000-\u001F]/g, '');
  return JSON.parse(txt);
}

// Certains items (SpaceMelee, SpaceGuns…) ont un préfixe balise dans leur nom,
// ex: "<ARCHWING> Centaur". On le retire pour obtenir le nom propre.
function baseName(name) {
  return cleanName(name).replace(/\s+Prime\b/i, '').trim();
}

// --- Acquisition (onglet Acquisition) ---
// Suffixe de raffinement d'une RELIQUE Void (ex. « Axi R1 Relic (Radiant) »). On le
// retire pour regrouper les 4 raffinements d'une même relique en UNE entrée (sinon un
// Prime liste ~40 lignes quasi identiques). N.B. les exigences de rang de SYNDICAT
// (« New Loka, Flawless ») n'ont PAS de parenthèses → non touchées par cette regex.
const RELIC_REFINE = /\s*\((Intact|Exceptional|Flawless|Radiant)\)\s*$/i;
// Normalise une table de drops WFCD ({location,type,rarity,chance}) en source compacte :
// regroupe par lieu (raffinements de relique fusionnés, meilleure chance gardée), trie
// par chance décroissante, borne la liste (un composant peut avoir des centaines de
// lignes). On ne garde que ce qui sert à l'affichage « où farmer ».
function normalizeDrops(drops, proximaSet) {
  const byLoc = new Map();
  for (const d of drops || []) {
    const loc = proximaLabel((d.location || '').replace(RELIC_REFINE, '').trim(), proximaSet);
    if (!loc) continue;
    const chance = typeof d.chance === 'number' ? d.chance : null;
    const prev = byLoc.get(loc);
    if (!prev || (chance != null && (prev.chance == null || chance > prev.chance))) {
      byLoc.set(loc, { location: loc, rarity: d.rarity || null, chance });
    }
  }
  return [...byLoc.values()]
    .sort((a, b) => (b.chance || 0) - (a.chance || 0))
    .slice(0, 50);
}

// Contenu d'une relique (forme Intact) → [{name,rarity,chance}] trié par chance décroissante.
// La rareté WFCD des récompenses de relique est fausse (estampille « Uncommon » partout) :
// on la dérive de la chance Intact (3 Common @25.33 · 2 Uncommon @11 · 1 Rare @2).
function relicRewardTier(chance) {
  if (chance == null) return null;
  if (chance >= 20) return 'Common';
  if (chance >= 8) return 'Uncommon';
  return 'Rare';
}
// `ducatsBySlug` (Map slug→ducats, cf. fetchDucatsBySlug) valorise chaque récompense pour l'onglet
// Relics : `slug` = urlName warframe.market de la pièce (fourni par WFCD, sert AUSSI de clé de prix
// plat) ; `ducats` = valeur Baro fixe (statique, indépendante du marché). Absents (Forma/Kuva) → null.
function normalizeRelicRewards(rewards, ducatsBySlug) {
  return (rewards || [])
    .filter((r) => r && r.item && r.item.name)
    .map((r) => {
      const slug = (r.item.warframeMarket && r.item.warframeMarket.urlName) || null;
      const ducats = (slug && ducatsBySlug && ducatsBySlug.get(slug)) || null;
      return { name: cleanName(r.item.name), rarity: relicRewardTier(r.chance), chance: typeof r.chance === 'number' ? r.chance : null, slug, ducats };
    })
    .sort((a, b) => (b.chance || 0) - (a.chance || 0));
}

// Valeur en ducats (jeton Baro) de chaque pièce Prime, indexée par slug warframe.market. La liste
// d'items v2 porte `ducats` ET `slug` d'un coup → une seule requête suffit pour toute la table.
// Non bloquant : échec / API HS → Map vide, les récompenses gardent `ducats:null` (repli silencieux).
async function fetchDucatsBySlug() {
  const m = new Map();
  try {
    const j = await (await fetch('https://api.warframe.market/v2/items', { headers: { Language: 'en' } })).json();
    for (const it of j.data || []) if (it.slug && typeof it.ducats === 'number') m.set(it.slug, it.ducats);
  } catch (e) { console.log(`  ducats warframe.market ignorés (${e.message})`); }
  return m;
}

// Construit l'objet d'acquisition d'un item d'arsenal depuis ses données WFCD :
// coût/temps de craft, prix marché, recette (composants) avec sources de drop. On
// distingue une VRAIE PARTIE (un drop dont le `type` contient le nom de base de l'item,
// ex. « Rhino Chassis ») d'une RESSOURCE de craft partagée (Neurodes, Plastids… : drops
// non listés, car farmables partout = bruit). Renvoie null si rien d'exploitable.
function buildAcquisition(item, bn, recipes, proximaSet) {
  const acq = {};
  const mkc = marketCreditPrice(item.name);
  if (mkc != null) acq.marketCredits = mkc;          // acheté tel quel au marché (crédits)
  if (item.buildPrice) acq.buildPrice = item.buildPrice;
  if (item.buildTime) acq.buildTime = item.buildTime;
  if (item.marketCost != null) acq.marketCost = item.marketCost;
  if (item.buildQuantity && item.buildQuantity !== 1) acq.buildQuantity = item.buildQuantity;
  const needle = (bn || '').toLowerCase();
  const parts = [];
  for (const c of item.components || []) {
    const drops = Array.isArray(c.drops) ? c.drops : [];
    const isPart = !!needle && drops.some((d) => (d.type || '').toLowerCase().includes(needle));
    const entry = { name: c.name, itemCount: c.itemCount || 1 };
    // Recette de fabrication de CETTE pièce (matériaux + coût), depuis l'export officiel
    // (ExportRecipes, clé = uniqueName de la pièce). WFCD n'expose pas les sous-recettes.
    // On se limite aux composants À FABRIQUER (`/Recipes/`) : une ressource brute (Orokin
    // Cell…) a aussi une recette « buildable » qu'on NE veut PAS montrer (elle se farme).
    const rcp = recipes && c.uniqueName && c.uniqueName.includes('/Recipes/')
      && recipes.recipeByResult.get(c.uniqueName);
    if (rcp && Array.isArray(rcp.ingredients)) {
      const ings = rcp.ingredients
        .filter((g) => g.ItemType && g.ItemCount)
        .map((g) => ({ name: recipes.ingredientName(g.ItemType), itemCount: g.ItemCount }));
      if (ings.length) {
        entry.recipe = { ingredients: ings };
        if (rcp.buildPrice) entry.recipe.buildPrice = rcp.buildPrice;
        if (rcp.buildTime) entry.recipe.buildTime = rcp.buildTime;
      }
    }
    if (isPart) {                                             // pièce farmable (drops listés)
      // Vrai nom in-game de la pièce (« Rhino Prime Systems Blueprint ») : tous les drops
      // d'un composant partagent ce `type`. On le garde comme libellé ET pour rendre la
      // pièce cherchable par son nom complet (le blob acquisition est balayé par LIKE).
      const t = drops.find((d) => d.type)?.type;
      if (t) entry.part = t;
      entry.drops = normalizeDrops(drops, proximaSet);
    } else if (/^blueprint$/i.test(c.name)) entry.blueprint = true; // plan principal (marché/crédits)
    else entry.resource = true;                                // ressource de craft (Neurodes…)
    parts.push(entry);
  }
  if (parts.length) acq.components = parts;
  if (Array.isArray(item.drops) && item.drops.length) {
    const d = normalizeDrops(item.drops, proximaSet);
    if (d.length) acq.drops = d;
  }
  return Object.keys(acq).length ? acq : null;
}

// Mods à ÉCARTER de l'onglet Acquisition (bruit) : variantes Conclave/PvP EXCLUSIVES, placeholders
// Riven (pas de vraie source), nœuds d'écoles Focus (≠ mods d'arsenal), sorties de
// transmutation. Tout le reste est conservé (même sans drop : mods de marché/boss/syndicat).
// `pveDualNames` (optionnel, cf. fetchPveConclaveModNames) : sous-ensemble des mods `/PvPMods/`
// en réalité UTILISABLES EN PVE (« Agile Aim », « Tactical Reload »… — signalé par l'utilisateur,
// vérifié wiki : leur page dit explicitement « usable in both PvE and Conclave », contrairement
// aux vrais exclusifs Conclave type « Adept Surge » qui n'ont AUCUNE mention PvE) — ceux-là ne
// sont PAS écartés malgré leur chemin `/PvPMods/` (repli : absent de `pveDualNames` = écarté,
// comportement identique à avant si le scrape échoue).
// Mods WFCD présents dans l'export mais introuvables/jamais sortis en jeu (vérifié wiki
// individuellement, PAS par heuristique drops/description — cf. docs/technical-notes.md) OU
// réellement retirés du jeu (page wiki confirmée : « Succeeded by »/« Retrieved Content, no way
// to obtain »). Sans cette liste ils reviennent au prochain `npm run enrich` (rebuild complet
// de `mod`, DELETE+INSERT plus bas).
const GHOST_MOD_NAMES = new Set([
  'Primed Electrified Barrel', 'Primed Blunderbuss', 'Primed Fast Deflection',
  'Augmented Sonar', 'Fizzbang Flourish', 'Necramech Stamina', 'Soaring Truth',
  'Helminth Ferocity', // succeeded by Proboscis since Update 20.0
  'Resilient Focus', // Retrieved Content — sorti par bug (post U10.6), retiré depuis, no way to obtain
]);

function skipMod(m, pveDualNames) {
  const u = m.uniqueName || '';
  const t = m.type || '';
  const isPvpExclusive = u.includes('/PvPMods/') && !(pveDualNames && pveDualNames.has((m.name || '').toLowerCase()));
  // « Unfused Artifact » = ~43 entrées homonymes (vieux mods de raid sans identité) = bruit pur.
  // « Mod Set Mod » = pseudo-mod décrivant le BONUS de set (Augur/Gladiator/Vigilante…),
  // non obtenable et sans drop ; les vrais mods du set (Augur Secrets…) existent à part.
  return isPvpExclusive || /Riven/i.test(t) || t === 'Focus Way' ||
         t === 'Transmutation Mod' || t === 'Mod Set Mod' ||
         m.name === 'Unfused Artifact' || m.name === 'Sampleantiqueupgrade' || // placeholder de test
         GHOST_MOD_NAMES.has(m.name);
}
// Scrape wiki : parmi les mods `/PvPMods/` (WFCD), lesquels sont RÉELLEMENT utilisables en PvE
// (cf. skipMod ci-dessus). Vérifié : la phrase d'intro de leur page wiki mentionne toujours
// « PvE » quand c'est le cas (« usable in both PvE and Conclave », « is a PvE and Conclave...
// mod »...) et JAMAIS sinon (les vrais exclusifs Conclave n'ont que « Conclave-exclusive » ou
// « in Conclave », zéro mention PvE) — testé sur l'intégralité des 131 mods `/PvPMods/` de
// l'export WFCD courant, 21 dual-purpose identifiés sans faux positif/négatif. On s'arrête au
// premier `==` (titre de section suivant, ex. `== Stats ==`) pour ignorer les mentions PvE
// hors-sujet plus bas dans la page (ex. section « See Also » pointant vers l'équivalent PvE
// d'un mod cosmétique Conclave-exclusif — piège vérifié sur « Searing Leap »/« Venomous Rise »).
async function fetchPveConclaveModNames(names) {
  // BATCHÉ : TextExtracts accepte 20 titres/requête avec `exintro` (l'ancienne boucle 1 page =
  // 1 requête + 60ms se faisait ~131 requêtes ; ~7 désormais). `exintro` = l'intro seule, ce que
  // l'ancien code obtenait déjà en coupant l'extrait complet au premier titre (`split('==')[0]`)
  // → même texte testé, même règle /\bpve\b/. Mapping réponse→demande via `normalized`+`redirects`
  // (formatversion=2), même logique que fetchWikitextBatch.
  const dual = new Set();
  const uniq = [...new Set(names)];
  for (let i = 0; i < uniq.length; i += 20) {
    const chunk = uniq.slice(i, i + 20);
    if (i) await new Promise((r) => setTimeout(r, 250));
    const u = `${WIKI_API}?action=query&prop=extracts&exintro=1&explaintext=1&exlimit=20&redirects=1` +
      `&format=json&formatversion=2&titles=${encodeURIComponent(chunk.join('|'))}`;
    const d = await fetchWikiJson(u);
    if (!d?.query) continue;
    const fwd = new Map((d.query.normalized || []).map((n) => [n.from, n.to]));
    const redir = new Map((d.query.redirects || []).map((r) => [r.from, r.to]));
    const byTitle = new Map((d.query.pages || []).map((p) => [p.title, p.extract || '']));
    for (const name of chunk) {
      let k = fwd.get(name) ?? name;
      for (let hop = 0; hop < 3 && redir.has(k); hop++) k = redir.get(k);
      if (/\bpve\b/i.test(byTitle.get(k) || '')) dual.add(name.toLowerCase());
    }
  }
  return dual;
}

// WFCD encode les couleurs/mises en forme du jeu en balises littérales sans fermeture
// (<DT_PUNCTURE_COLOR>, <LOWER_IS_BETTER>, <ENERGY>…) — inertes hors du client DE, donc
// affichées telles quelles si non retirées. <LINE_SEPARATOR> vaut retour à la ligne, les
// autres sont juste retirées (le texte qu'elles colorent reste, seule la balise disparaît).
// Effet au rang max d'un mod = dernier palier de levelStats (une ligne PAR stat, contrairement
// aux arcanes où stats[0] contient tout) → jointure par retour-ligne, « \n » littéraux rétablis.
// Repli sur la description WFCD (mods utilitaires sans levelStats). Texte de la carte composite
// du build creator (`mod.max_stats`).
// modMaxStats / modLevelStats / tierText / pickCanonicalMods / stripDeTags / cleanName vivent
// dans src/wfcd-mods.mjs (module PUR partagé avec scripts/backfill-level-stats.mjs) — importés en
// tête de fichier. Ne PAS en refaire une copie locale : `max_stats` et `level_stats` doivent venir
// de la même entrée WFCD, dédupliquée par la même règle (cf. commentaire du module).

// Stats de base RANG 30 d'un objet WFCD → item.base_stats (panneau de stats de build en direct,
// public/js/buildstats.mjs). WFCD stocke les frames à RANG 0 → on ajoute ici les bonus plats de
// montée en niveau (cf. branche frame) pour stocker directement le rang 30 (l'app assume
// l'objet fini partout) ; les armes ne scalent pas avec le rang, valeurs WFCD telles quelles.
// Trois formes : « frame » (a un champ health, pas de damage : Warframe/Archwing/Sentinelle/
// Pet/Necramech), « melee » (arme SANS chargeur avec champs mêlée — les exaltées de Misc n'ont
// pas de catégorie fiable, seule la forme des champs discrimine), « gun » (le reste des armes).
const GUNBLADE_NAMES = new Set(['Redeemer', 'Redeemer Prime', 'Sarpa', 'Vastilok', 'Stropha']);
async function wfcdBaseStats(x) {
  const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : null);
  const r4 = (v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : 0);
  if (typeof x.health === 'number' && !x.damage) {
    // WFCD stocke les stats de frame à RANG 0. Monter rang 30 ajoute des bonus PLATS — vérifié
    // wiki : +100 vie, +100 bouclier, +50 énergie (Excalibur 270→370, Umbra énergie 175→225) —
    // et les mods multiplient la valeur RANG 30 (vérifié Overframe/HUD : Primed Flow +185 % sur
    // 150 → 427.5). On stocke donc directement le rang 30 (l'app assume l'objet fini partout).
    // Warframes jouables seulement (catégorie WFCD Warframes, hors Necramech) : le scaling de rang
    // des sentinelles/pets/archwings/mechs n'est pas vérifié → valeurs WFCD brutes pour eux.
    // `category` (PAS `productCategory`) : une frame à double forme (Sirius & Orion) a sa forme
    // JUMELLE en `productCategory='SpecialItems'` (écartée de l'officiel, cf. altFormMap plus bas)
    // mais reste une VRAIE Warframe jouable, donc doit recevoir le même bonus rang 30 — vérifié
    // `category==='Warframes'` couvre les 2 formes (contrairement à `productCategory`).
    const isFrame = x.category === 'Warframes' && !(x.uniqueName || '').includes('EntratiMech');
    // Compagnon (2026-08-31, demandé « même système de stats que pour les kubrows ») : WFCD range
    // Kubrow/Kavat/Predasite/Vulpaphyla ET Sentinelles sous ce MÊME bloc `health`+`!damage` (aucun
    // `damage` sur un compagnon), mais avec `x.category` = 'Pets'/'Sentinels' — jamais 'Warframes'.
    // Restaient mislabelés `kind:'frame'` (bug latent, jamais exploité par l'UI jusqu'ici : aucun
    // panneau de stats n'était câblé pour un compagnon avant ce jour) → `kind:'companion'` dédié,
    // Health/Shield/Armor SEULS (`energy`/`sprint` retirés : aucun compagnon n'a de pool d'énergie
    // ni de `sprintSpeed` chez WFCD — les auraient affichés à 0/valeur WFCD sans rapport, un readout
    // honnête n'affiche que ce qui est vérifié). Necramech (category='Warframes' aussi chez WFCD,
    // cf. `isFrame` ci-dessus) N'EST PAS un compagnon → reste `kind:'frame'`, panneau Warframe complet
    // (Duration/Efficiency/Range/Strength affectent réellement ses aptitudes, contrairement à un pet).
    if (x.category === 'Pets' || x.category === 'Sentinels') {
      return { kind: 'companion', health: x.health || 0, shield: x.shield || 0, armor: x.armor || 0 };
    }
    return {
      kind: 'frame',
      health: (x.health || 0) + (isFrame ? 100 : 0),
      shield: (x.shield || 0) + (isFrame ? 100 : 0),
      armor: x.armor || 0,
      energy: (x.power || 0) + (isFrame ? 50 : 0),
      sprint: r2(x.sprintSpeed) || 0,
    };
  }
  // Balefire Charger/Prime (Hildryn, 2026-09-06 signalé « les stats ne sont pas affichées » — les
  // autres exaltées, Titania/Mesa/…, étaient déjà correctes) : SEULE arme exaltée du catalogue
  // (2 sur 36, vérifié en scannant TOUTES les entrées `productCategory=SpecialItems`) sans `damage`
  // sommaire top-level — ses dégâts sont 100% dépendants de la charge, `damagePerShot`/
  // `totalDamage` toujours à 0 côté WFCD (source jamais renseignée pour ce cas précis).
  // `x.attacks[]` reste la seule donnée utilisable : « Charged Shot » (dégâts pleins) devient le
  // `damage` de base — MÊME convention que toute autre arme à charge du catalogue (Opticor/Lanka/
  // Staticor/Epitaph : leur `damage` top-level correspond TOUJOURS au tir PLEINEMENT CHARGÉ,
  // jamais l'uncharged, vérifié directement sur l'entrée Opticor). crit/critMult/status/fireRate/
  // multishot/trigger/noise/accuracy restent lus normalement plus bas : DÉJÀ présents et corrects
  // au niveau racine de l'objet (identiques à ceux de `attacks[].Charged Shot`, vérifié), seul
  // `damage` manquait. `pickGunAttack`/`pickAoEAoEPair` (plus bas) exigent un VRAI `damage.total`
  // pour leur calcul de proximité — absent ici par construction — donc ne matchent jamais rien
  // pour cette arme (`picked` reste `null`, sans effet de bord : `gun.dmg` garde la valeur injectée
  // ici). L'altFire « Uncharged Shot » est ajouté séparément plus bas (`balefireUnchargedAltFire`,
  // même bloc que `miterScaledDamage` — le mécanisme générique `pickAltFireModes` ne peut pas non
  // plus s'appliquer sans `damage.total`). « Alt Fire Shot » (l'augment Aegis Gale) est OMIS —
  // conditionné à un mod spécifique jamais modélisé ainsi ailleurs sur le site.
  if (!x.damage && /^Balefire Charger/.test(x.name || '') && Array.isArray(x.attacks)) {
    const charged = x.attacks.find((a) => a.name === 'Charged Shot' && a.damage);
    if (charged) x = { ...x, damage: { ...charged.damage } };
  }
  if (!x.damage || typeof x.damage !== 'object') return null;
  const dmg = {};
  for (const [k, v] of Object.entries(x.damage)) if (k !== 'total' && typeof v === 'number' && v > 0) dmg[k] = r2(v);
  if (!Object.keys(dmg).length) return null;
  const common = { dmg, crit: r4(x.criticalChance), critMult: r2(x.criticalMultiplier) || 0, status: r4(x.procChance) };
  // Riven disposition : `disposition` WFCD = palier 1-5 (compte de pastilles affiché en jeu),
  // `omegaAttenuation` = la valeur NUMÉRIQUE réelle (0.5-1.55) qui pilote les rolls de stats du
  // riven — vérifiée wiki : Soma Prime disposition 3 / 1.10, Ack & Brunt 5 / 1.35. Absent des
  // objets sans riven (sentinelles, exaltées) → riven reste null, ligne masquée au rendu.
  // **Bug réel corrigé (2026-09-06, signalé « moins de riven mods sur le site qu'en jeu » après un
  // import)** : `x.disposition` (le PALIER, affichage seul) exigé en plus de `omegaAttenuation`
  // (la valeur qui pilote RÉELLEMENT le calcul du riven) faisait perdre TOUTE la disposition d'un
  // objet dès que WFCD n'a que l'un des deux champs — trouvé en confrontant Sporelacer/Vermisplicer
  // (parts Kitgun, cf. bloc jumeau plus bas) au JSON brut WFCD réel : `omegaAttenuation` présent
  // (0.60/1.15) mais AUCUN champ `disposition` du tout → l'ancien code perdait la valeur ENTIÈRE,
  // rendant ces armes non-rivenables sur le site alors qu'elles le sont bien en jeu. Découplé : le
  // palier (affichage, `dispositionTier`) reste `null` s'il manque (repli honnête, pas de pastilles
  // affichées), mais la valeur RÉELLE (`riven`) est capturée dès que `omegaAttenuation` existe seul.
  const riven = typeof x.omegaAttenuation === 'number'
    ? { dispositionTier: typeof x.disposition === 'number' ? x.disposition : null, riven: r2(x.omegaAttenuation) } : {};
  if (x.magazineSize == null && (x.windUp != null || x.comboDuration != null || x.slideAttack != null)) {
    const melee = {
      kind: 'melee', ...common, ...riven, speed: r2(x.fireRate) || 0, range: r2(x.range),
      slide: r2(x.slideAttack), heavy: r2(x.heavyAttackDamage), slam: r2(x.slamAttack),
      combo: x.comboDuration ?? null, followThrough: r2(x.followThrough), windUp: r2(x.windUp), blockAngle: x.blockingAngle ?? null,
    };
    // Même bug WFCD slash/puncture inversé que les guns (cf. pickGunAttack plus bas), vérifié sur
    // Redeemer Prime : x.damage dit puncture 148.4/slash 42.4, x.attacks[0] "Normal Attack" (relevé
    // wiki, fiable) dit slash 148.4/puncture 42.4 — total identique (212), juste les deux composantes
    // physiques échangées. `pickMeleeAttack` retrouve la vraie attaque de combo (exclut Slam/Heavy
    // Slam en AoE, Ranged Attack rejeté de lui-même car son total ne colle pas au total DE) ; sans
    // candidat fiable (écart >25%), on garde x.damage tel quel (comportement inchangé).
    const clean = (t) => {
      const o = {};
      for (const [k, v] of Object.entries(t)) if (typeof v === 'number' && v > 0) o[k] = r2(v);
      return o;
    };
    const picked = pickMeleeAttack(x);
    if (picked) {
      const direct = clean(picked.attack.damage);
      if (Object.keys(direct).length) melee.dmg = direct;
    }
    // Gunblades (Redeemer/Redeemer Prime/Sarpa/Vastilok/Stropha) : mode alt-fire projectile,
    // repéré par l'entrée `attacks` nommée « Ranged Attack » (marqueur structurel fiable, présent
    // sur les 5 — `shot_type` diffère selon l'arme : Hit-Scan pour les 4 premières, Projectile
    // pour Stropha, cf. commentaire enrich). Crit/crit mult PARTAGÉS avec le combo (vérifié WFCD :
    // identiques sur les 5), seuls dégâts/status/falloff diffèrent → seuls ceux-ci stockés, le
    // reste réutilise `melee.crit`/`melee.critMult` au calcul (cf. computeWeaponStats).
    const ranged = Array.isArray(x.attacks) ? x.attacks.find((a) => a.name === 'Ranged Attack') : null;
    if (ranged && ranged.damage) {
      const dmg = clean(ranged.damage);
      if (Object.keys(dmg).length) {
        melee.ranged = {
          dmg, status: r4((ranged.status_chance || 0) / 100),
          falloff: ranged.falloff ? { start: ranged.falloff.start, end: ranged.falloff.end, reduction: r2(ranged.falloff.reduction) } : null,
        };
        // Multishot/punch-through innés du tir, jamais dans WFCD (cf. fetchGunbladeInnate) —
        // scrapé wiki plutôt que codé en dur, absent silencieusement si page sans chiffre exact.
        if (GUNBLADE_NAMES.has(x.name)) {
          const innate = await fetchGunbladeInnate(x.name);
          if (innate?.multishot) melee.ranged.multishot = innate.multishot;
          if (innate?.punchThrough) melee.ranged.punchThrough = innate.punchThrough;
        }
      }
    }
    // Glaives (Glaive/Glaive Prime/Halikar/Cerata/Falcor/Kestrel/Orvius/Pathocyst/Xoris/Wolf
    // Sledge…) : mode alt-fire Throw, repéré par l'entrée `attacks` nommée « Throw » (marqueur
    // structurel, présent sur les 13 glaives relevés — variante NON chargée, esprit `pickMeleeAttack`
    // qui garde aussi le combo NON chargé). Contrairement au gunblade, crit/crit mult/status PROPRES
    // (vérifié WFCD Glaive Prime : combo 22%/2.0×/30% vs Throw 24%/2.2×/32%, PAS partagés). Throw a
    // DEUX explosions distinctes, DIFFÉRENTES bases (vérifié wiki Cerata : Recall 666 Toxin sans
    // falloff vs Bounce 333 Toxin avec falloff 100%→70% — PAS un même mécanisme à combo/tier près) :
    // « Throw Recall Explosion » = détonation par Heavy Attack en vol (comportement PAR DÉFAUT,
    // radial/radius ci-dessous) ; « Throw Bounce Explosion » = déclenchée par les mods Volatile
    // Rebound/Volatile Quick Return (stockée séparément radialBounce/radiusBounce, sélectionnée à
    // l'exécution par buildstats.mjs si un de ces mods est équipé — cf. commentaire computeWeaponStats).
    const throwAttack = Array.isArray(x.attacks) ? x.attacks.find((a) => a.name === 'Throw') : null;
    if (throwAttack && throwAttack.damage) {
      const tDmg = clean(throwAttack.damage);
      if (Object.keys(tDmg).length) {
        const recall = x.attacks.find((a) => a.name === 'Throw Recall Explosion');
        const bounce = x.attacks.find((a) => a.name === 'Throw Bounce Explosion');
        melee.throw = {
          dmg: tDmg,
          crit: r4((throwAttack.crit_chance || 0) / 100), critMult: r2(throwAttack.crit_mult) || 0,
          status: r4((throwAttack.status_chance || 0) / 100),
          radial: recall && recall.damage ? clean(recall.damage) : null,
          radius: recall && recall.falloff ? recall.falloff.end : null,
          radialBounce: bounce && bounce.damage ? clean(bounce.damage) : null,
          radiusBounce: bounce && bounce.falloff ? bounce.falloff.end : null,
        };
      }
    }
    // Throw CHARGÉ (12/13 glaives — Wolf Sledge n'en a pas) : entrée `attacks` séparée « Charged
    // Throw » (vérifié wiki Glaive Prime : Throw 180/24%/2.2×/32% vs Charged Throw 360/26%/2.4×/34%
    // — pas un simple ×2 uniforme, vraie table à part, même schéma Bounce/Recall que le Throw normal).
    const chargedThrow = Array.isArray(x.attacks) ? x.attacks.find((a) => a.name === 'Charged Throw') : null;
    if (chargedThrow && chargedThrow.damage) {
      const tDmg = clean(chargedThrow.damage);
      if (Object.keys(tDmg).length) {
        const recallC = x.attacks.find((a) => a.name === 'Charged Throw Recall Explosion');
        const bounceC = x.attacks.find((a) => a.name === 'Charged Throw Bounce Explosion');
        melee.throwCharged = {
          dmg: tDmg,
          crit: r4((chargedThrow.crit_chance || 0) / 100), critMult: r2(chargedThrow.crit_mult) || 0,
          status: r4((chargedThrow.status_chance || 0) / 100),
          radial: recallC && recallC.damage ? clean(recallC.damage) : null,
          radius: recallC && recallC.falloff ? recallC.falloff.end : null,
          radialBounce: bounceC && bounceC.damage ? clean(bounceC.damage) : null,
          radiusBounce: bounceC && bounceC.falloff ? bounceC.falloff.end : null,
        };
      }
    }
    return melee;
  }
  const gun = {
    kind: 'gun', ...common, ...riven, fireRate: r2(x.fireRate) || 0, magazine: x.magazineSize ?? 0,
    reload: r2(x.reloadTime) ?? 0, multishot: x.multishot || 1, trigger: x.trigger || null,
    noise: x.noise || null, accuracy: r2(x.accuracy),
  };
  // Tables de dégâts par ATTAQUE (correction slash/puncture + part radiale) : la table fusionnée
  // WFCD `damage` a les composantes physiques INVERSÉES (slash↔puncture, bug WFCD vérifié —
  // Soma wiki slash 6/puncture 4.8, `damage` dit l'inverse) et des totaux parfois périmés
  // (Acceltra 70 vs wiki 79) ; `attacks` (relevé wiki) est correct. On remplace donc `dmg` par
  // le candidat retenu par pickGunAttack (ou son repli pickAoEAoEPair pour les armes du type
  // Stug, direct+explosion TOUTES DEUX taguées AoE côté WFCD) : direct + explosion fusionnés (le
  // panneau soustrait), `radial` = la part explosion seule (Zarr, Tenet Envoy, Bramma, Stug…).
  // Sans candidat fiable, `dmg` WFCD reste tel quel (Grattler Arch-Gun — aucune combinaison des
  // attaques ne colle au total DE avec assez de confiance, cf. docs/build-creator.md), sauf Miter
  // (`miterScaledDamage`, cas unique vérifié à part, cf. plus bas).
  // pickAoEAoEPair d'abord : match STRICT (2 %) sur exactement deux AoE consécutives, plus fiable
  // qu'un pick « AoE seule » à 25 % de tolérance qui gagnerait sinon à tort (Stug : Blob Explosion
  // seule à 5 % du total passait le seuil de pickGunAttack AVANT d'essayer le pairage exact avec
  // Blob Embed, perdant la radiale — vérifié en écrivant l'audit).
  const picked = pickAoEAoEPair(x) || pickGunAttack(x);
  if (picked) {
    const clean = (t) => {
      const o = {};
      for (const [k, v] of Object.entries(t)) if (typeof v === 'number' && v > 0) o[k] = r2(v);
      return o;
    };
    const direct = clean(picked.attack.damage);
    const radial = picked.aoe ? clean(picked.aoe.damage) : null;
    // Composante DoT du MÊME coup (Tysis/Coda Tysis — poison qui tique après l'impact physique,
    // PAS une explosion de zone) : fusionnée directement dans `direct`, jamais en `radial`.
    if (picked.dot) {
      const dotDmg = clean(picked.dot.damage);
      for (const [k, v] of Object.entries(dotDmg)) direct[k] = r2((direct[k] || 0) + v);
    }
    if (Object.keys(direct).length) {
      // Réconciliation avec le total DE autoritaire (`damage.total`) : WFCD `attacks` liste
      // parfois un coup DIRECT PÉRIMÉ qui gonfle le total (Acceltra : Rocket Impact 35 alors que
      // damage.total 70 − explosion 44 = 26 réel ; Kuva Grattler 94 vs 50 — l'explosion, elle,
      // est juste). Quand le total fusionné est PLUS PROCHE de (direct+radiale) que du direct seul,
      // la radiale EST comprise dedans → le vrai direct = total − radiale : on absorbe l'écart dans
      // le coup direct (échelle proportionnelle), la radiale de confiance inchangée. Les armes
      // type Sporothrix (total = direct seul, l'AoE est un proc séparé) sont épargnées par le test
      // de proximité. La sous-répartition physique impact/perf/tranchant peut rester approximative
      // mais ne change pas le total ni la combinaison élémentaire (physiques équivalents au calcul).
      const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
      if (radial && x.damage && x.damage.total) {
        const dTot = sum(direct), rTot = sum(radial), M = x.damage.total;
        if (dTot > 0 && Math.abs(M - (dTot + rTot)) < Math.abs(M - dTot)) {
          const target = M - rTot;
          if (target > 0 && Math.abs(target - dTot) > 0.01) {
            const k = target / dTot;
            for (const key of Object.keys(direct)) direct[key] = r2(direct[key] * k);
          }
        }
      }
      const merged = { ...direct };
      if (radial) for (const [k, v] of Object.entries(radial)) merged[k] = r2((merged[k] || 0) + v);
      gun.dmg = merged;
      if (radial && Object.keys(radial).length) gun.radial = radial;
    }
    // Modes de tir secondaires GÉNÉRIQUES (Alt-Fire, Quick/Uncharged Shot, Semi/Full-Auto,
    // Lock-On…) : armes avec un vrai second mode de tir en jeu, table de dégâts PROPRE dans
    // `attacks`, jusqu'ici totalement ignorées de `base_stats` (seuls gunblade/glaive avaient un
    // traitement dédié) — repéré par recoupement direct sur l'export WFCD (ex. Corinth Buckshot
    // vs Air Burst grenade, Convectrix Normal vs Alt-Fire, Kuva Zarr Cannon vs Cluster Bomb vs
    // Barrage, Argonak Semi- vs Full-Auto, Sepulcrum Primary-Fire vs Lock-On, Cernos/Paris/Opticor/
    // Lanka/Staticor/Epitaph Uncharged vs Charged). Toutes les attaques NON consommées par le pick
    // principal (`picked`), pairées avec leur AoE immédiate le cas échéant — même règle que
    // `pickGunAttack` — forment un mode. Crit/critMult/status PROPRES à chaque mode (vérifié :
    // varient réellement, ex. Argonak Semi-Auto 27%/2.3×/19% vs Full-Auto 9%/1.5×/27% — PAS
    // partagés avec le mode principal comme le gunblade). Repli silencieux si `picked` est null
    // (armes exotiques sans candidat fiable, ex. Opticor — pas de base sûre pour construire les
    // autres modes dessus).
    const altModes = pickAltFireModes(x, picked);
    if (altModes.length) {
      const sum = (o) => Object.values(o || {}).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
      const mainTotal = r2(sum(direct) + sum(radial || {}));
      const altFire = [];
      for (const mode of altModes) {
        const mDmg = clean(mode.attack.damage);
        if (!Object.keys(mDmg).length) continue;
        const mRadial = mode.aoe ? clean(mode.aoe.damage) : null;
        const crit = r4((mode.attack.crit_chance || 0) / 100);
        const critMult = r2(mode.attack.crit_mult) || 0;
        const status = r4((mode.attack.status_chance || 0) / 100);
        const modeTotal = r2(sum(mDmg) + sum(mRadial || {}));
        // Doublon exact du mode principal (ex. Tenet Diplos « Lock-on Mode » = mêmes chiffres que
        // « Normal Attack ») : rien de nouveau à montrer, on l'écarte.
        if (modeTotal === mainTotal && crit === gun.crit && critMult === gun.critMult && status === gun.status) continue;
        altFire.push({
          name: (mode.attack.name || '').replace(/\s+(projectile|explosion)$/i, '').trim(),
          dmg: mDmg, radial: mRadial,
          crit, critMult, status,
          falloff: mode.attack.falloff ? { start: mode.attack.falloff.start, end: mode.attack.falloff.end, reduction: r2(mode.attack.falloff.reduction) } : null,
        });
      }
      if (altFire.length) gun.altFire = altFire.slice(0, 4);
    }
  } else {
    const miter = miterScaledDamage(x);
    if (miter) gun.dmg = miter;
    const balefireAlt = balefireUnchargedAltFire(x);
    if (balefireAlt) gun.altFire = balefireAlt;
  }
  return gun;
}

// Attaque PRINCIPALE d'une arme à distance WFCD : chaque attaque non-AoE (formes Incarnon
// exclues) forme un candidat avec l'attaque AoE qui la SUIT immédiatement (l'explosion suit
// toujours son impact : Rocket Impact + Rocket Explosion ; les modes annexes — cluster bombs du
// Zarr, Alt-Fire, Charge — ne collent pas au total DE et sont écartés d'eux-mêmes). Gagnant =
// total (ou total×multishot, bows multi-flèches type Cernos Prime) le plus proche du total DE
// `damage.total` (= tir chargé pour les bows, d'où le scan de TOUS les candidats). Écart >25 %
// (merged très différent des attacks : Simulor, Kompressa…) → null, l'appelant garde la table
// fusionnée telle quelle.
// Seuil d'acceptation du candidat (25 %) testé sur DEUX lectures du total DE : direct+AoE forcés
// ensemble (splash comprise dans le total officiel, ex. Zarr/Bramma), OU direct SEUL (splash =
// proc séparé non compté dans le total officiel, esprit Sporothrix — cf. réconciliation dans
// `wfcdBaseStats` qui choisit ensuite, PAR ARME, si le direct doit être mis à l'échelle ou gardé
// tel quel). Avant ce deuxième test, une AoE immédiate qui gonflait le total au-delà du seuil
// faisait échouer le pick ENTIER (repli sur la table WFCD fusionnée brute, radiale perdue) alors
// que le direct seul collait EXACTEMENT (vérifié : Opticor Charged Shot 1000 = M, Ferrox Charged
// Shot 350 = M, Afentis/Afentis Prime/Trumna/Trumna Prime/Zhuge Prime/Castanas/Sancti Castanas/
// Proboscis Cernos/Zakti/Zakti Prime/Mausolon, tous d=0 en lecture seule — l'AoE reste attachée en
// `aoe` dans les DEUX cas, c'est la réconciliation en aval qui décide de son sort, pas ce choix).
// Armes SANS candidat non-AoE viable (l'attaque-résultat EST elle-même taguée AoE dans WFCD —
// Simulor/Synoid Simulor « Orb Explosion », Talons « Mid-Flight Detonation », Sonicor
// « Explosion ») : le total DE colle PILE à cette attaque prise SEULE (vérifié : Simulor 200,
// Synoid 240, Talons 120, Sonicor 50 — les autres entrées `attacks` du même tableau sont des
// états physiques annexes — Orb Launch/Merging = accumulation, pas un « coup » à part entière —
// ou un AUTRE mode déclenché différemment — Sonicor Projectile Impact = trajet avant explosion,
// wiki confirme que le total officiel ne compte QUE l'explosion ; Talons Embedded Detonation =
// bouton de tir alternatif, capturé en `altFire` par `pickAltFireModes` ci-dessous). Une attaque
// AoE peut donc désormais gagner le pick PRINCIPAL en lecture seule (jamais pairée avec une autre
// AoE qui la suit — ce cas, direct+radiale toutes deux AoE comme le Stug, est géré séparément).
function pickGunAttack(x) {
  if (!Array.isArray(x.attacks) || !x.attacks.length || !x.damage) return null;
  const tot = (o) => Object.values(o).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
  const M = x.damage.total || 0;
  const ms = x.multishot || 1;
  const dist = (t) => Math.min(Math.abs(t - M), Math.abs(t * ms - M)) / (M || 1);
  let best = null;
  for (let i = 0; i < x.attacks.length; i++) {
    const a = x.attacks[i];
    if (!a.damage || /incarnon/i.test(a.name || '')) continue;
    const tAlone = tot(a.damage);
    const dAlone = dist(tAlone);
    if (!best || dAlone < best.d) best = { d: dAlone, attack: a, aoe: null };
    if (a.shot_type === 'AoE') continue; // jamais point de départ d'un pairage direct+AoE/DoT
    const next = x.attacks[i + 1];
    if (next && next.damage && !/incarnon/i.test(next.name || '')) {
      if (next.shot_type === 'AoE') {
        const tPaired = tAlone + tot(next.damage);
        const dPaired = dist(tPaired);
        if (dPaired < best.d) best = { d: dPaired, attack: a, aoe: next };
      } else if (next.shot_type === 'DoT') {
        // Deux composantes du MÊME coup (physique + poison dans le temps), PAS un mode alternatif
        // — vérifié Tysis/Coda Tysis : Normal Attack 49/76 + Corrosive DoT 27/59 = total DE exact.
        // Fusionnées directement dans `dmg` (pas de section Radiale, ce n'est pas une zone d'effet).
        const tPaired = tAlone + tot(next.damage);
        const dPaired = dist(tPaired);
        if (dPaired < best.d) best = { d: dPaired, attack: a, aoe: null, dot: next };
      }
    }
  }
  return best && best.d <= 0.25 ? best : null;
}

// Stug (Blob Embed 4 + Blob Explosion 75, TOUTES DEUX taguées AoE — projectile collant qui
// s'incruste avant de détoner, pas de coup « direct » séparé de l'explosion) : cas rejeté par
// `pickGunAttack` (qui ne pair jamais deux entrées AoE consécutives, ambigu avec le cas Simulor/
// Talons où une SEULE AoE suffit). Vérifié total DE Stug 79 = 4+75 exact — direct+radiale comme
// un lanceur classique (Zarr/Bramma), juste les deux composantes taguées AoE côté WFCD.
function pickAoEAoEPair(x) {
  if (!Array.isArray(x.attacks) || x.attacks.length < 2 || !x.damage) return null;
  const tot = (o) => Object.values(o).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
  const M = x.damage.total || 0;
  for (let i = 0; i < x.attacks.length - 1; i++) {
    const a = x.attacks[i], b = x.attacks[i + 1];
    if (!a.damage || !b.damage || a.shot_type !== 'AoE' || b.shot_type !== 'AoE') continue;
    if (/incarnon/i.test(a.name || '') || /incarnon/i.test(b.name || '')) continue;
    const t = tot(a.damage) + tot(b.damage);
    if (M > 0 && Math.abs(t - M) / M <= 0.02) return { attack: a, aoe: b };
  }
  return null;
}

// Miter : la table WFCD fusionnée (`x.damage`) a slash/puncture INVERSÉS (même bug que Soma/
// Redeemer, cf. commentaire `wfcdBaseStats`) ET son total (250) est exactement la MOITIÉ du
// Charged Shot d'`attacks` (500) — vérifié : ratio slash 450/500=90% (Charged) = 225/250=90%
// (fusionné, une fois slash/puncture reswappés). Ni `pickGunAttack` (Charged seul à 100 % au-
// dessus de M, hors seuil 25 %) ni un pairage ne collent : cas UNIQUE nécessitant une mise à
// l'échelle explicite plutôt qu'un pick — la forme du Charged Shot (juste) réduite de moitié.
function miterScaledDamage(x) {
  if (x.name !== 'Miter' || !x.damage || !x.damage.total) return null;
  const charged = Array.isArray(x.attacks) ? x.attacks.find((a) => a.name === 'Charged Shot') : null;
  if (!charged || !charged.damage) return null;
  const tot = (o) => Object.values(o).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
  const t = tot(charged.damage);
  if (!t) return null;
  const k = x.damage.total / t;
  const out = {};
  for (const [key, v] of Object.entries(charged.damage)) if (typeof v === 'number' && v > 0) out[key] = Math.round(v * k * 100) / 100;
  return out;
}

// Balefire Charger/Prime : son « Uncharged Shot » (cf. patch `damage`=Charged Shot plus haut dans
// `wfcdBaseStats`) devient un altFire — même geste que Opticor/Lanka/Staticor pour leur propre
// Quick/Uncharged Shot, mais celui-ci ne peut pas passer par le mécanisme générique
// `pickAltFireModes` (qui exige `x.damage.total`, absent ici par construction, cf. commentaire
// plus haut). Cas UNIQUE, même famille que `miterScaledDamage` ci-dessus.
function balefireUnchargedAltFire(x) {
  if (!/^Balefire Charger/.test(x.name || '') || !Array.isArray(x.attacks)) return null;
  const a = x.attacks.find((at) => at.name === 'Uncharged Shot' && at.damage);
  if (!a) return null;
  const dmg = {};
  for (const [k, v] of Object.entries(a.damage)) if (typeof v === 'number' && v > 0) dmg[k] = Math.round(v * 100) / 100;
  if (!Object.keys(dmg).length) return null;
  return [{
    name: 'Uncharged Shot', dmg, radial: null,
    crit: Math.round(((a.crit_chance || 0) / 100) * 10000) / 10000,
    critMult: Math.round((a.crit_mult || 0) * 100) / 100,
    status: Math.round(((a.status_chance || 0) / 100) * 10000) / 10000,
    falloff: a.falloff ? { start: a.falloff.start, end: a.falloff.end, reduction: Math.round((a.falloff.reduction || 0) * 100) / 100 } : null,
  }];
}

// Modes de tir SECONDAIRES d'une arme à distance WFCD (esprit `pickGunAttack`, mais sur les
// attaques NON retenues par le pick principal) : chaque attaque non-AoE restante (Incarnon
// exclue) forme un mode avec l'AoE qui la suit immédiatement si non déjà consommée — même règle
// de pairage. Ne filtre PAS sur un total cible (il n'y a pas de « bon » total DE pour un mode
// annexe, contrairement au pick principal) : l'appelant écarte les doublons exacts du mode
// principal. `picked` peut être `null` (aucun pick principal fiable) → aucun mode secondaire
// construit, pas de base sûre pour distinguer « annexe » de « principal manqué ».
function pickAltFireModes(x, picked) {
  if (!Array.isArray(x.attacks) || !picked) return [];
  const used = new Set([x.attacks.indexOf(picked.attack)]);
  if (picked.aoe) used.add(x.attacks.indexOf(picked.aoe));
  if (picked.dot) used.add(x.attacks.indexOf(picked.dot));
  const modes = [];
  for (let i = 0; i < x.attacks.length; i++) {
    if (used.has(i)) continue;
    const a = x.attacks[i];
    if (!a.damage || /incarnon/i.test(a.name || '')) continue;
    // Une attaque AoE restante (Talons « Embedded Detonation » — bouton de tir alternatif, PAS
    // une explosion compagnon du mode principal déjà consommé) est un mode annexe COMPLET à elle
    // seule : jamais pairée plus loin (une AoE ne « précède » rien).
    if (a.shot_type === 'AoE') { used.add(i); modes.push({ attack: a, aoe: null }); continue; }
    const next = x.attacks[i + 1];
    const aoe = next && !used.has(i + 1) && next.shot_type === 'AoE' && next.damage && !/incarnon/i.test(next.name || '') ? next : null;
    used.add(i);
    if (aoe) used.add(i + 1);
    modes.push({ attack: a, aoe });
  }
  return modes;
}

// Attaque de combo PRINCIPALE d'une arme de mêlée WFCD (esprit pickGunAttack, cf. juste au-dessus) :
// exclut les attaques AoE (Slam/Heavy Slam, `shot_type==='AoE'`) et Incarnon, garde celle dont le
// total colle le mieux au total DE `damage.total` — une « Ranged Attack » annexe (ex. Ranged du
// gunblade Redeemer, tir chargé) reste candidate mais perd naturellement (son total ne colle pas).
// Écart >25% → null, l'appelant garde `x.damage` (table fusionnée, potentiellement slash/puncture
// inversés, cf. bug documenté sur pickGunAttack) telle quelle.
function pickMeleeAttack(x) {
  if (!Array.isArray(x.attacks) || !x.attacks.length || !x.damage) return null;
  const tot = (o) => Object.values(o).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
  const M = x.damage.total || 0;
  let best = null;
  for (const a of x.attacks) {
    if (!a.damage || a.shot_type === 'AoE' || /incarnon/i.test(a.name || '')) continue;
    const d = Math.abs(tot(a.damage) - M) / (M || 1);
    if (!best || d < best.d) best = { d, attack: a };
  }
  return best && best.d <= 0.25 ? best : null;
}

// Repli pour les rares mods sans drop ET dont la page wiki n'a pas de section « Acquisition »
// exploitable. ATTENTION : tous les « Primed » NE viennent PAS de Baro — ces 4 sont des
// Primed EXCLUSIFS au build chinois de Warframe (jamais sortis en global, page wiki en
// redirect/Retrieved Content). On les étiquette honnêtement au lieu d'inventer une source.
const CHINA_ONLY_NOTE =
  'Chinese-build exclusive — this Primed mod was only released in the Chinese version of Warframe and is not obtainable in the global build.';
const CHINA_ONLY_MODS = new Set([
  'Primed Blunderbuss', 'Primed Charged Chamber', 'Primed Fast Deflection', 'Primed Streamline',
]);
function modAcqFallback(name) {
  return CHINA_ONLY_MODS.has(name) ? CHINA_ONLY_NOTE : null;
}

// Armes achetées TELLES QUELLES au marché pour des crédits (pas de plan, pas de drop) :
// WFCD n'expose pas ce prix → règle fixe (vérifiée sur le wiki). Toutes les MK1 = 15 000 cr.
function marketCreditPrice(name) {
  if (/^MK1-/i.test(name || '')) return 15000;
  return null;
}

// Composants d'armes MODULAIRES qu'on NE veut PAS suivre (kitguns, zaws). L'export
// officiel les expose comme s'ils étaient des armes complètes, alors que ce sont
// des pièces individuelles (barillet, poignée, lame…) : rien à suivre dans
// l'arsenal. Certaines créent en plus des DOUBLONS, car la variante Conclave/PvP
// et la version normale portent le même nom (ex: Balla, Plague Kripath…).
// On les reconnaît par un marqueur de chemin propre à chaque famille — ces
// marqueurs n'attrapent AUCUNE vraie arme (p. ex. "Spectra Vandal", sous
// /Corpus/Pistols/CorpusModularPistol/, n'en fait pas partie).
//
// NB : les AMPS sont entièrement exclus du catalogue `item` (suivis en MODULAIRE,
// table modular_part). Voir isAmpPart plus bas.
const MODULAR_COMPONENT_MARKERS = [
  '/Weapons/SolarisUnited/',              // kitguns (Fortuna)
  '/Weapons/Ostron/Melee/ModularMelee',   // zaws (Cetus)
  '/Weapons/Infested/Pistols/InfKitGun/', // kitguns infestés (Deimos)
];
function isModularComponent(uniqueName) {
  const u = uniqueName || '';
  return MODULAR_COMPONENT_MARKERS.some((m) => u.includes(m));
}

// Amps (armes Operator) : toutes leurs pièces (prism/scaffold/brace, chemin
// /OperatorAmplifiers/) sont exclues du catalogue `item` — l'assemblage d'amp est
// géré comme un MODULAIRE (table modular_part). Sirocco (Drifter), seul amp non-pièce,
// est écarté à part via map.category === 'Amp'.
function isAmpPart(u) { return (u || '').includes('/OperatorAmplifiers/'); }

// Le CDN WFCD (cdn.warframestat.us/img/) attend des noms simples "Wyrm.png"
// (casse preservee, extension .png). L'export officiel ne fournit pas toujours
// ce champ ; dans ce cas on le construit depuis le nom nettoye de l'item.
function extractImageName(x, cleanedName) {
  const raw = x.textureLocation || x.imageName || null;
  if (raw && !raw.includes('/') && !raw.includes('\\')) {
    // Nom simple sans slash : format direct CDN
    return /\.(png|jpe?g|webp)$/i.test(raw) ? raw : raw + '.png';
  }
  // Fallback : "<Nom nettoye>.png" — format attendu par le CDN WFCD
  return cleanedName ? cleanedName + '.png' : null;
}

function parseVersion(name) {
  const m = (name || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return {
    version: m[3] != null ? `${m[1]}.${m[2]}.${m[3]}` : `${m[1]}.${m[2]}`,
    major: +m[1], minor: +m[2], patch: m[3] != null ? +m[3] : 0,
  };
}

// Parser Lua optionnel (comme lzma) : utilisé seulement par l'étape de complément
// wiki. Si absent, on saute proprement le complément sans faire échouer l'import.
async function loadLuaparse() {
  try {
    const mod = await import('luaparse');
    return mod.default || mod;
  } catch {
    console.log("(luaparse absent → complément wiki ignoré ; `npm i luaparse` pour l'activer)");
    return null;
  }
}

// Convertit un nœud AST luaparse (table Lua) en valeur JS. Les tables purement
// positionnelles deviennent des tableaux ; les autres, des objets.
function luaToJs(node) {
  switch (node.type) {
    case 'TableConstructorExpression': {
      const fs = node.fields;
      const allPos = fs.length > 0 && fs.every((f) => f.type === 'TableValue');
      if (allPos) return fs.map((f) => luaToJs(f.value));
      const o = {}; let i = 1;
      for (const f of fs) {
        if (f.type === 'TableValue') o[i++] = luaToJs(f.value);
        else if (f.type === 'TableKeyString') o[f.key.name] = luaToJs(f.value);
        else if (f.type === 'TableKey') o[luaToJs(f.key)] = luaToJs(f.value);
      }
      return o;
    }
    case 'StringLiteral': return node.value != null ? node.value : node.raw.slice(1, -1);
    case 'NumericLiteral': return node.value;
    case 'BooleanLiteral': return node.value;
    case 'NilLiteral': return null;
    case 'UnaryExpression': return node.operator === '-' ? -luaToJs(node.argument) : luaToJs(node.argument);
    default: return null;
  }
}

// Télécharge un module Lua du wiki (?action=raw), le parse et renvoie la valeur
// retournée par le module (la grande table de données). null si échec.
async function loadWikiModule(luaparse, title) {
  const r = await fetch(`${WIKI}/${encodeURIComponent(title)}?action=raw`);
  if (!r.ok) throw new Error(`HTTP ${r.status} pour ${title}`);
  const src = await r.text();
  const ast = luaparse.parse(src, { comments: false });
  const ret = ast.body.find((n) => n.type === 'ReturnStatement');
  if (!ret || !ret.arguments[0]) throw new Error(`pas de return dans ${title}`);
  return luaToJs(ret.arguments[0]);
}

// Télécharge le wikitexte BRUT d'une page/module (?action=raw) avec retry+backoff, sans dépendre
// de `luaparse` (optionnel) — utile pour un parseur regex léger (`matchLuaRecords`, cf.
// src/honoria.mjs/src/cosmetics.mjs) plutôt qu'un AST complet. '' si les 3 tentatives échouent
// (repli honnête, jamais une exception qui ferait avorter tout l'enrich pour 1 page). Extrait
// (2026-09-22) d'une closure locale au bloc Cosmetics — désormais partagé avec le bloc Honoria,
// qui a le même besoin (fetch fiable d'une page unique, plutôt qu'une boucle de sous-modules).
async function fetchLuaAt(path) {
  for (const delay of [0, 1000, 2500]) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    try {
      const r = await fetch(`${WIKI}/${path}?action=raw`, { signal: AbortSignal.timeout(15000) });
      if (r.ok) return await r.text();
    } catch { /* retry */ }
  }
  return '';
}

// Un item tout neuf n'a pas forcément sa vignette déjà servie : le champ `Image`
// du wiki peut pointer un fichier pas encore uploadé (ex. `StyanaxPrime_Thumb.png`
// inexistant le jour J), et le CDN communautaire ne l'a pas non plus → carte sans
// image. On choisit donc, parmi les champs image de l'entrée, le 1er nom de fichier
// qui RÉSOUT réellement via les sources du proxy /img/ (CDN puis Special:FilePath
// du wiki). Ordre : vignette → portrait → portrait d'escouade (souvent uploadé plus
// tôt pour les nouveautés). N'effectue ces sondes que pour les rares items wiki.
async function imageResolves(name) {
  if (!name) return false;
  for (const url of [
    `https://cdn.warframestat.us/img/${encodeURIComponent(name)}`,
    `${WIKI}/Special:FilePath/${encodeURIComponent(name)}`,
  ]) {
    try {
      // HEAD : on ne veut que l'existence + le content-type, pas les octets (l'ancien GET
      // téléchargeait l'image entière sans jamais lire/annuler le body → bande passante
      // gaspillée ET socket undici retenu). Repli GET si l'hôte refuse HEAD (405/501),
      // body annulé aussitôt.
      let r = await fetch(url, { method: 'HEAD' });
      if (r.status === 405 || r.status === 501) {
        r = await fetch(url);
        try { await r.body?.cancel(); } catch { /* déjà consommé/fermé */ }
      }
      if (r.ok && (r.headers.get('content-type') || '').startsWith('image/')) return true;
    } catch { /* source suivante */ }
  }
  return false;
}
async function pickWikiImage(e, fallback) {
  // On essaie d'abord la vignette dérivée du NOM COMPLET (espaces & caractères non
  // alphanumériques retirés, ex. « Sirius & Orion » → « SiriusOrion.png »). C'est la
  // convention de nom de fichier du wiki, et pour une frame MULTI-FORMES c'est le
  // portrait COMBINÉ des deux personnages — alors que e.Image pointe la vignette d'une
  // seule forme (l'entrée canonique, ex. « Orion_Thumb.png »). Puis on retombe sur les
  // champs image de l'entrée (Image → Portrait → portrait d'escouade).
  const cleaned = cleanName(e.Name).replace(/[^A-Za-z0-9]/g, '');
  const candidates = [cleaned ? `${cleaned}.png` : null, e.Image, e.Portrait, e.SquadPortrait].filter(Boolean);
  for (const c of candidates) if (await imageResolves(c)) return c;
  return e.Image || fallback;
}

async function main() {
  const lzma = await loadLzma();
  const db = getDb();

  // Incarnon : lancé EN PARALLÈLE dès le démarrage pour éviter le throttling wiki
  // qui arrive si on attend la fin des ~280 requêtes de notes d'acquisition.
  const incCatalogPromise = fetchIncarnonCatalog();

  // 1) Index officiel (LZMA) -> noms de manifestes du build courant
  process.stdout.write('→ Index officiel (index_en.txt.lzma)... ');
  const indexBytes = await getBytes(INDEX);
  const indexText = await lzmaDecompress(lzma, indexBytes);
  const lines = indexText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const manifests = lines.filter((l) => WANTED_MANIFESTS.some((w) => l.startsWith(w)));
  console.log(`${lines.length} entrées, ${manifests.length} manifestes ciblés`);

  // Recettes officielles : matériaux de fabrication PAR PIÈCE (Chassis/Neuroptics/Systems…),
  // absents de WFCD. ExportRecipes = recette par `resultType` (= uniqueName de la pièce) ;
  // ExportResources = nom lisible de chaque ressource.
  process.stdout.write('→ Recettes officielles (ExportRecipes/Resources)... ');
  const recipeByResult = new Map();
  const resourceName = new Map();
  try {
    const recF = lines.find((l) => l.startsWith('ExportRecipes'));
    const resF = lines.find((l) => l.startsWith('ExportResources'));
    if (resF) for (const x of (await getJsonSanitized(`${MANIFEST}/${resF}`)).ExportResources || []) {
      if (x.uniqueName && x.name) resourceName.set(x.uniqueName, x.name);
    }
    if (recF) for (const r of (await getJsonSanitized(`${MANIFEST}/${recF}`)).ExportRecipes || []) {
      if (r.resultType) recipeByResult.set(r.resultType, r);
    }
    console.log(`${recipeByResult.size} recettes, ${resourceName.size} ressources`);
  } catch (e) { console.log(`indisponible (${e.message})`); }
  const ingredientName = (ut) => resourceName.get(ut) || String(ut).split('/').pop().replace(/([a-z])([A-Z])/g, '$1 $2');
  const recipes = { recipeByResult, ingredientName };

  // Nœuds Proxima (Empyrean) : WFCD étiquette leurs caches sur la planète de base
  // (« Saturn/Kasio's Rest (Caches) »). On requalifie « Saturn » → « Saturn Proxima » dans les
  // lieux de drop, la seule source étant les clés `CrewBattleNode*` de solNodes. Non bloquant :
  // fetch KO → Set vide → normalizeDrops laisse les lieux inchangés (repli silencieux).
  let proximaSet = new Set();
  try {
    const r = await fetch(SOLNODES, { signal: AbortSignal.timeout(15000) });
    if (r.ok) proximaSet = parseProximaNodes(await r.json());
  } catch (e) { console.error('solNodes (Proxima) fetch failed', e.message); }

  // Aptitudes Helminth : le Public Export n'expose pas cette info directement.
  // On utilise un fichier seed maintenu à la main (data/helminth-seed.json).
  // La liste est stable : elle ne change qu'à chaque nouvelle warframe.
  const helminthSeed = JSON.parse(
    readFileSync(join(__dirname, '..', 'data', 'helminth-seed.json'), 'utf8')
  ).abilities || {};
  // Construit un map base_name -> aptitude pour lookup rapide
  const helminthByFrame = helminthSeed; // { "Excalibur": "Radial Blind", ... }

  // Images : le Public Export fournit des paths internes inutilisables.
  // On charge les JSONs WFCD pour obtenir le vrai imageName (ex: SapientPrimaryWeapon.png)
  // indexé par uniqueName — même clé que dans l'export officiel.
  process.stdout.write('→ Images WFCD (uniqueName -> imageName) + armes exaltées + aptitudes... ');
  const imageMap = new Map();
  // Sous-type d'arme WFCD (`type`: Rifle/Shotgun/Sniper/Bow/Pistol/Dual Pistols/Throwing…),
  // Primary/Secondary SEULEMENT — l'export officiel ne distingue que la catégorie large
  // (productCategory=LongGuns/Pistols), pas le sous-type ; ce champ WFCD pilote un compat mod
  // plus précis (cf. modCompatTags, src/mod-compat.mjs — évite qu'une arme Shotgun se voie
  // proposer des mods Sniper/Rifle, signalé par l'utilisateur sur Acceltra).
  const weaponClassMap = new Map(); // uniqueName -> WFCD type (Primary/Secondary uniquement)
  // WFCD utilise littéralement la valeur "aura" dans `polarities` pour désigner le slot
  // Universal/Omni (vérifié wiki : Vinquibus « Any » polarity, Sirius & Orion 3e slot) — collision
  // avec le NOM de slot 'aura' (qui lui a sa VRAIE polarité dans le champ `aura` séparé, cf.
  // aura_polarity plus bas). Normalisé ici en 'omni' (cf. POLARITIES, src/mod-compat.mjs).
  const normPolarity = (p) => (p === 'aura' ? 'omni' : p);
  // WFCD `aura` est presque toujours une simple string ("madurai"…) mais AU MOINS un cas (Jade)
  // le donne en tableau ["aura","vazarin"] — bruit non documenté. On prend la première valeur qui
  // n'est PAS le marqueur littéral 'aura', repli null sinon (jamais planter l'enrich sur ce genre
  // de forme inattendue, cf. philosophie "colonnes récentes → replis silencieux").
  const normAuraField = (v) => {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) { const s = v.find((p) => typeof p === 'string' && p !== 'aura'); return s || null; }
    return null;
  };
  const polarityMap = new Map(); // uniqueName -> {polarities:[...], exilus_polarity, aura_polarity} — polarités natives (non-forma), build creator
  // Warframes à DOUBLE FORME (hold-swap, ex. Sirius & Orion) : WFCD liste les 2 formes comme 2
  // items distincts partageant le même dossier uniqueName ("/Lotus/Powersuits/SiriusOrion/…") ;
  // l'export officiel n'en garde qu'une (l'autre a productCategory=SpecialItems, écartée comme les
  // armes exaltées, cf. plus bas "catégorie non suivie"). On récupère la 2e forme (aura + les 4
  // aptitudes propres) directement depuis WFCD, par appariement de dossier — générique, ne nomme
  // jamais "Sirius"/"Orion" en dur.
  const warframeItemsRaw = []; // items bruts WFCD catégorie Warframes, pour l'appariement double-forme ci-dessous
  const altFormMap = new Map(); // uniqueName -> {aura_polarity, abilities} de la forme JUMELLE
  const statsMap = new Map(); // uniqueName -> base_stats (stats rang 30 WFCD — panneau de stats de build)
  const modularParts = new Map(); // uniqueName -> pièce modulaire (kitgun/amp/zaw/moa) — cf. upsertModularParts
  const acqMap = new Map(); // uniqueName -> objet d'acquisition (composants/drops/craft)
  const vaultMap = new Map(); // uniqueName -> 1 si le Prime est au Prime Vault (WFCD `vaulted`)
  const exaltedWeapons = [];
  const companionSpecials = []; // compagnons exaltés (Venari/Venari Prime) — voir 2b-ter
  const warframeAbilities = new Map(); // uniqueName -> JSON string [{name, description, imageName}]
  await Promise.all(WFCD_CATEGORIES.map(async (cat) => {
    try {
      const r = await fetch(`${WFCD_ITEMS}/${cat}.json`);
      if (!r.ok) return;
      const items = await r.json();
      for (const item of items) {
        if (item.uniqueName && item.imageName) imageMap.set(item.uniqueName, item.imageName);
        if ((cat === 'Primary' || cat === 'Secondary') && item.uniqueName && item.type) {
          weaponClassMap.set(item.uniqueName, item.type);
        }
        if (item.uniqueName && (item.polarities?.length || item.exilusPolarity || item.aura)) {
          polarityMap.set(item.uniqueName, {
            polarities: (item.polarities || []).map(normPolarity),
            exilus_polarity: item.exilusPolarity || null,
            aura_polarity: normAuraField(item.aura),
          });
        }
        if (cat === 'Warframes' && item.uniqueName) warframeItemsRaw.push(item);
        if (item.uniqueName && !statsMap.has(item.uniqueName)) {
          const bs = await wfcdBaseStats(item);
          if (bs) statsMap.set(item.uniqueName, bs);
        }
        // Pièces modulaires (kitgun/amp/zaw/moa) : catalogue de choix séparé (table
        // modular_part), JAMAIS dans `item`. Classées par partSlotOf (cf. src/modular.mjs).
        const ms = partSlotOf(item);
        if (ms && item.uniqueName && !modularParts.has(item.uniqueName)) {
          // Disposition de riven (2026-08-31, demandé « le riven s'adapte à la chamber/strike ») :
          // même champs WFCD que sur une arme catalogue (`disposition`/`omegaAttenuation`, cf.
          // wfcdBaseStats/riven ci-dessus) mais lus DIRECTEMENT sur `item` — `wfcdBaseStats(item)`
          // exige un objet `damage` non vide (une pièce seule, ex. un Barrel/Tip, n'en a pas :
          // vérifié sur Rattleguts/Ooltha, `damage` absent) et renverrait `null` avant d'atteindre
          // ce calcul, donc `statsMap` ne porte JAMAIS cette info pour une pièce modulaire.
          // **Bug réel corrigé (2026-09-06, signalé « moins de riven mods sur le site qu'en jeu »)** :
          // `dispositionTier` exigé EN PLUS de `omegaAttenuation` faisait perdre la disposition
          // ENTIÈRE dès que WFCD n'a que l'un des deux champs — Sporelacer/Vermisplicer (Chambers
          // Kitgun) ont `omegaAttenuation` (0.60/1.15) mais AUCUN champ `disposition` en brut WFCD,
          // vérifié sur le JSON réel (Misc.json) → ces 2 Kitgun n'étaient jamais rivenables sur le
          // site malgré une disposition bien réelle en jeu. Découplé comme pour l'arme catalogue
          // ci-dessus (même bloc de commentaire, même raisonnement) : le palier reste `null` s'il
          // manque, la valeur réelle est capturée dès que `omegaAttenuation` seul est présent.
          const dispositionTier = typeof item.disposition === 'number' ? item.disposition : null;
          const disposition = typeof item.omegaAttenuation === 'number'
            ? Math.round(item.omegaAttenuation * 100) / 100 : null;
          // Classe Primary/Secondary d'un Grip de Kitgun (2026-08-31) — NULL sur tout autre
          // kind/part_slot, cf. kitgunGripClass (src/modular.mjs).
          const gripClass = (ms.kind === 'kitgun' && ms.part_slot === 'Grip') ? kitgunGripClass(item.uniqueName) : null;
          modularParts.set(item.uniqueName, {
            unique_name: item.uniqueName,
            kind: ms.kind,
            part_slot: ms.part_slot,
            name: cleanName(item.name),
            image_name: item.imageName || null,
            mastery_req: item.masteryReq ?? 0,
            wiki_url: item.wikiaUrl || null,
            disposition_tier: dispositionTier,
            disposition,
            grip_class: gripClass,
          });
        }
        // Acquisition (composants/drops/craft) — pour les items d'arsenal (pas la catégorie Misc).
        if (cat !== 'Misc' && item.uniqueName) {
          const a = buildAcquisition(item, baseName(item.name), recipes, proximaSet);
          if (a) acqMap.set(item.uniqueName, a);
          if (item.vaulted) vaultMap.set(item.uniqueName, 1); // Prime au Prime Vault
        }
        if (cat === 'Misc' && item.productCategory === 'SpecialItems' && item.uniqueName && item.name) {
          exaltedWeapons.push(item);
        }
        // Compagnons exaltés (Venari…) : source d'ENRICHISSEMENT (nom propre + image).
        // L'existence vient de l'export officiel (ExportSentinels, cf. officialCompanions) ;
        // WFCD (catégorie Pets) ne sert qu'à fournir « Venari Prime » + l'image CDN quand
        // dispo. Indexé par uniqueName en 2b-ter.
        if (cat === 'Pets' && item.productCategory === 'SpecialItems' && item.uniqueName && item.name) {
          companionSpecials.push(item);
        }
        if (cat === 'Warframes' && item.uniqueName && Array.isArray(item.abilities)) {
          warframeAbilities.set(item.uniqueName, JSON.stringify(
            // Balises de colorisation DE brutes dans `description` (ex. « inflicts
            // <DT_SLASH_COLOR>Slash Status ») — jamais nettoyées avant 2026-09-01 (signalé sur le
            // tooltip d'aptitude, visible en toutes lettres) : même passe stripDeTags que
            // mods/ressources/arcanes, jamais appliquée ici jusque-là.
            // `uniqueName` (2026-09-04, ajouté pour l'import Helminth par config d'inventaire) :
            // seul identifiant STABLE d'une aptitude — `AbilityOverride.Ability` d'un dump brut
            // (cf. src/inventory-import.mjs) le porte tel quel, jamais un nom affiché.
            item.abilities.map((a) => ({ name: a.name || '', description: a.description ? stripDeTags(String(a.description).replace(/\\n/g, '\n')).trim() : '', imageName: a.imageName || '', uniqueName: a.uniqueName || '' }))
          ));
        }
      }
    } catch {}
  }));
  // Appariement double-forme : 2 items du même dossier uniqueName PEUT être les 2 formes d'une
  // même Warframe (Sirius & Orion) — MAIS un dossier partagé attrape aussi bêtement les paires
  // base/Prime (ex. Frost/FrostPrime vivent dans le même dossier WFCD, vérifié : 52 faux positifs
  // sur la base courante). Discriminant réel : SEULE la forme JUMELLE écartée de l'officiel a
  // productCategory=SpecialItems + excludeFromCodex (cf. commentaire "2ᵉ forme d'une frame" plus
  // bas, PRODUCT_CATEGORY) ; une paire base/Prime a bien 2 items 'Suits' normaux. Donc : paire
  // retenue SEULEMENT si exactement 1 des 2 est SpecialItems.
  {
    const byDir = new Map();
    for (const it of warframeItemsRaw) {
      const dir = it.uniqueName.split('/').slice(0, -1).join('/');
      if (!byDir.has(dir)) byDir.set(dir, []);
      byDir.get(dir).push(it);
    }
    const abilitiesOf = (it) => JSON.stringify(
      (it.abilities || []).map((a) => ({ name: a.name || '', description: a.description ? stripDeTags(String(a.description).replace(/\\n/g, '\n')).trim() : '', imageName: a.imageName || '', uniqueName: a.uniqueName || '' }))
    );
    for (const group of byDir.values()) {
      if (group.length !== 2) continue; // forme unique, ou >2 = pas le cas connu -> ignoré
      const [a, b] = group;
      const aSpecial = a.productCategory === 'SpecialItems', bSpecial = b.productCategory === 'SpecialItems';
      if (aSpecial === bSpecial) continue; // les 2 pareils (paire base/Prime) -> pas une double-forme
      // base_stats DIFFÈRE aussi entre formes (vérifié wiki+WFCD : Sirius health 475/shield 355/
      // armor 160, Orion 350/270/300 — Orion troque vie/bouclier contre bien plus d'armure) : la
      // forme jumelle a son propre `base_stats`, déjà calculé dans `statsMap` (même passe WFCD).
      altFormMap.set(a.uniqueName, { aura_polarity: normAuraField(b.aura), abilities: abilitiesOf(b), base_stats: statsMap.get(b.uniqueName) || null });
      altFormMap.set(b.uniqueName, { aura_polarity: normAuraField(a.aura), abilities: abilitiesOf(a), base_stats: statsMap.get(a.uniqueName) || null });
    }
  }
  console.log(`${imageMap.size} images, ${exaltedWeapons.length} armes exaltées, ${companionSpecials.length} compagnons exaltés, ${warframeAbilities.size} warframes avec aptitudes, ${altFormMap.size / 2 | 0} frame(s) double-forme`);

  const upsertItem = db.prepare(`
    INSERT INTO item (unique_name,name,base_name,category,slot,type,weapon_class,is_prime,mastery_req,image_name,wiki_url,introduced,is_subsumable,subsumed_ability,abilities,acquisition,is_vaulted,polarities,exilus_polarity,base_stats,aura_polarity,alt_aura_polarity,alt_abilities,alt_base_stats)
    VALUES (@unique_name,@name,@base_name,@category,@slot,@type,@weapon_class,@is_prime,@mastery_req,@image_name,@wiki_url,@introduced,@is_subsumable,@subsumed_ability,@abilities,@acquisition,@is_vaulted,@polarities,@exilus_polarity,@base_stats,@aura_polarity,@alt_aura_polarity,@alt_abilities,@alt_base_stats)
    ON CONFLICT(unique_name) DO UPDATE SET
      name=excluded.name, base_name=excluded.base_name, category=excluded.category, slot=excluded.slot,
      type=excluded.type, weapon_class=excluded.weapon_class, is_prime=excluded.is_prime, mastery_req=excluded.mastery_req,
      image_name=excluded.image_name, wiki_url=excluded.wiki_url, introduced=excluded.introduced,
      is_subsumable=excluded.is_subsumable, subsumed_ability=excluded.subsumed_ability,
      abilities=excluded.abilities, acquisition=excluded.acquisition, is_vaulted=excluded.is_vaulted,
      polarities=excluded.polarities, exilus_polarity=excluded.exilus_polarity,
      base_stats=COALESCE(excluded.base_stats, item.base_stats),
      aura_polarity=excluded.aura_polarity, alt_aura_polarity=excluded.alt_aura_polarity, alt_abilities=excluded.alt_abilities,
      alt_base_stats=COALESCE(excluded.alt_base_stats, item.alt_base_stats)
  `);
  const tx = (fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };

  // 2) Chaque manifeste -> objets
  const counts = {};
  let total = 0;
  // unique_name issus de l'export officiel (autoritaire) + armes exaltées WFCD.
  // Sert au dédoublonnage final : quand l'officiel rattrape un item que le
  // complément wiki avait ajouté sous un AUTRE unique_name, on garde la ligne
  // officielle et on supprime l'homonyme wiki (cf. étape 2d).
  const officialUniqueNames = new Set();
  // unique_name dont l'image vient du REPLI « <Nom>.png » (WFCD ne connaissait pas
  // l'item → ce sont les nouveautés du jour, dont la vignette n'est souvent pas
  // encore servie par le CDN). Ciblés par le backfill d'image wiki (étape 2e).
  const imageFallbackUNs = new Set();
  // Compagnons exaltés (Venari…) : ils sont en productCategory 'SpecialItems' dans le
  // manifeste ExportSentinels (donc non mappés par PRODUCT_CATEGORY). L'OFFICIEL fait foi
  // sur leur EXISTENCE ; on les collecte ici et on enrichit nom/image via WFCD (étape
  // 2b-ter). Scopé au manifeste Sentinels : en ExportWeapons, SpecialItems = armes
  // exaltées (traitées à part) ; en ExportWarframes = la 2ᵉ forme d'une frame (écartée).
  const officialCompanions = [];
  for (const fname of manifests) {
    process.stdout.write(`→ ${fname.split('!')[0]}... `);
    const data = await getJsonSanitized(`${MANIFEST}/${fname}`);
    // Les manifestes officiels exposent un tableau sous une clé "Export<...>".
    const arr = Array.isArray(data)
      ? data
      : (Object.values(data).find(Array.isArray) || []);
    const rows = [];
    for (const x of arr) {
      if (x.productCategory === 'SpecialItems' && fname.startsWith('ExportSentinels') && x.uniqueName) {
        officialCompanions.push(x);
      }
      let map = PRODUCT_CATEGORY[x.productCategory];
      if (!map) continue; // catégorie non suivie
      // Exclure les composants d'armes modulaires (kitguns/zaws) — voir
      // isModularComponent : ce sont des pièces, pas des armes, et source de doublons.
      if (isModularComponent(x.uniqueName)) continue;
      // Amps : TOUTES les pièces d'amp sont exclues du catalogue `item` — les amps sont
      // désormais suivis comme MODULAIRES (prism+scaffold+brace, table modular_part).
      if (isAmpPart(x.uniqueName)) continue;
      // Exclure le Helminth (Suits mais pas une warframe jouable)
      if ((x.uniqueName || "").includes("PowersuitAbilities/Helminth")) continue;
      // Exclure les composants de pets qui apparaissent dans ExportWeapons par erreur,
      // mais garder les vrais pets (KubrowPets) dont le chemin contient /Pets/ (ex: Vulpaphyla,
      // Predasite de Deimos) **ET les VRAIES armes de MOA/Hound** (2026-09-06, signalé « il me
      // manque 7 rivens sur le site » — l'utilisateur a un riven pour chacune) : ces armes
      // (Cryotra/Helstrum/Tazicor/Vulcax/Multron pour MOA, Akaten/Batoten/Lacerten pour Hound)
      // vivent sous un chemin `/Pets/…` (`MoaPetComponents/<X>Weapon`, `ZanukaPetMeleeWeapon<X>`)
      // mais sont de VRAIES armes jouables — vérifié sur l'export officiel brut (ExportWeapons) :
      // `productCategory:'SentinelWeapons'`, EXACTEMENT comme Sweeper/Deconstructor/Verglas déjà
      // catalogués — jamais confondu avec les VRAIES pièces d'assemblage (`MoaPetParts`/
      // `ZanukaPetParts`, table modular_part), qui portent `productCategory:'Pistols'` dans le
      // MÊME export (un artefact DE trompeur mais consistant, jamais 'SentinelWeapons') — donc
      // cette exception ne peut PAS laisser passer une pièce par erreur, elle est déjà démêlée par
      // sa propre valeur de champ. `disposition`/`base_stats` viennent du MÊME `statsMap` WFCD que
      // toute autre arme (WFCD `SentinelWeapons.json` les porte déjà, jamais lus avant faute d'être
      // insérées en base).
      if ((x.uniqueName || "").includes("/Pets/") && x.productCategory !== 'KubrowPets' && x.productCategory !== 'SentinelWeapons') continue;
      // Exclure les faux-positifs : véhicules, objets génériques, NPCs amis
      if ((x.uniqueName || "").includes("/Types/Vehicles/")) continue;
      if ((x.uniqueName || "").includes("/Types/Items/")) continue;
      // Sun & Moon (Dual Nikanas signature de Teshin, obtenue à la fin de The Duviri Paradox +
      // rachetable chez Simaris) — 3ᵉ occurrence du MÊME bug déjà corrigé pour les armes de MOA/
      // Hound (`/Pets/…`, 2026-09-06) : une VRAIE arme jouable au catalogue normal, signalée par
      // l'utilisateur (« il manque l'arme de mêlée sun & moon »), vit sous `/Types/Friendly/
      // PlayerControllable/Weapons/…` (elle est aussi maniée par le Drifter DANS Duviri, d'où le
      // chemin « Friendly ») avec `productCategory:'Melee'` — EXACTEMENT comme n'importe quelle
      // autre arme de mêlée catalogue, jamais confondue avec un NPC ami (structurellement
      // démêlée par ce même champ). Vérifié sur WFCD/warframe-items (mirroir direct de l'export
      // officiel) : SEULE occurrence de `/Types/Friendly/PlayerControllable/` dans TOUT
      // Primary/Secondary/Melee/Sentinels/Pets — pas une famille à généraliser, un cas isolé.
      if ((x.uniqueName || "").includes("/Types/Friendly/PlayerControllable/")) { /* jamais exclue */ }
      else if ((x.uniqueName || "").includes("/Types/Friendly/") && x.productCategory !== 'KubrowPets' && x.productCategory !== 'SentinelWeapons') continue;
      // Copie d'arme invoquée par une capacité ("Doppelganger", ex: le Grimoire de
      // Dante) : doublon du vrai item, pas une arme jouable -> exclu.
      if ((x.uniqueName || "").includes("Doppelganger")) continue;
      // Necramechs : productCategory=Suits mais uniqueName contient EntratiMech
      if ((x.uniqueName || "").includes("EntratiMech")) map = { category: 'Necramech', slot: 'Necramech' };
      // Catégorie Amp retirée du catalogue (amps suivis en modulaire). Couvre Sirocco
      // (productCategory OperatorAmps, seul amp non-pièce) et tout résidu mappé en 'Amp'.
      if (map.category === 'Amp') continue;
      const isWarframe = map.category === 'Warframe';
      const cleanedName = cleanName(x.name);
      const isPrime = /\bPrime\b/i.test(cleanedName) || /Prime/i.test(x.uniqueName || '');
      const bn = baseName(x.name);
      const subsumable = isWarframe && !isPrime;
      rows.push({
        unique_name: x.uniqueName,
        name: cleanedName,
        base_name: bn,
        category: map.category,
        slot: map.slot,
        type: map.category === 'Amp' ? null : (x.productCategory === 'Pistol' ? 'Pistols' : (x.productCategory || null)),
        weapon_class: weaponClassMap.get(x.uniqueName) || null,
        is_prime: isPrime ? 1 : 0,
        mastery_req: x.masteryReq ?? 0,
        image_name: imageMap.get(x.uniqueName) || extractImageName(x, cleanedName),
        wiki_url: null, // non fourni par l'export officiel
        introduced: null,
        is_subsumable: subsumable ? 1 : 0,
        subsumed_ability: subsumable ? (helminthByFrame[bn] || null) : null,
        abilities: isWarframe ? (warframeAbilities.get(x.uniqueName) || null) : null,
        acquisition: acqMap.has(x.uniqueName) ? JSON.stringify(acqMap.get(x.uniqueName)) : null,
        is_vaulted: vaultMap.get(x.uniqueName) ? 1 : 0,
        polarities: polarityMap.has(x.uniqueName) ? JSON.stringify(polarityMap.get(x.uniqueName).polarities) : null,
        exilus_polarity: polarityMap.get(x.uniqueName)?.exilus_polarity || null,
        base_stats: statsMap.has(x.uniqueName) ? JSON.stringify(statsMap.get(x.uniqueName)) : null,
        aura_polarity: polarityMap.get(x.uniqueName)?.aura_polarity || null,
        alt_aura_polarity: isWarframe ? (altFormMap.get(x.uniqueName)?.aura_polarity || null) : null,
        alt_abilities: isWarframe ? (altFormMap.get(x.uniqueName)?.abilities || null) : null,
        alt_base_stats: isWarframe && altFormMap.get(x.uniqueName)?.base_stats ? JSON.stringify(altFormMap.get(x.uniqueName).base_stats) : null,
      });
    }
    tx(() => { for (const r of rows) upsertItem.run(r); });
    for (const r of rows) {
      counts[r.category] = (counts[r.category] || 0) + 1;
      officialUniqueNames.add(r.unique_name);
      if (!imageMap.has(r.unique_name)) imageFallbackUNs.add(r.unique_name);
    }
    total += rows.length;
    console.log(`${rows.length} objets`);
  }

  // 2b) Purge des composants modulaires déjà présents (bases enrichies AVANT ce
  // filtre). L'upsert ne supprime jamais : sans ça, les anciennes pièces
  // (Bashrack, Balla en double, etc.) resteraient. Le ON DELETE CASCADE nettoie
  // au passage possession/configs/Helminth éventuels liés à ces items.
  const whereModular = MODULAR_COMPONENT_MARKERS.map(() => 'unique_name LIKE ?').join(' OR ');
  let purged = 0;
  tx(() => {
    const r1 = db.prepare(`DELETE FROM item WHERE ${whereModular}`)
      .run(...MODULAR_COMPONENT_MARKERS.map((m) => `%${m}%`));
    // Amps : catégorie RETIRÉE du catalogue (désormais suivis en MODULAIRE). Purge TOUT amp
    // résiduel des anciennes bases — prismes + scaffolds/braces (chemin /OperatorAmplifiers/)
    // ET Sirocco (l'amp du Drifter, category='Amp', hors ce chemin). Idempotent (0 sur une
    // base déjà nettoyée). Le ON DELETE CASCADE retire possession/configs liés au passage.
    const r2 = db.prepare(`DELETE FROM item WHERE category='Amp' OR unique_name LIKE '%/OperatorAmplifiers/%'`).run();
    // Copies d'armes invoquées par capacité (Doppelganger) : doublons à purger.
    const r3 = db.prepare(`DELETE FROM item WHERE unique_name LIKE '%Doppelganger%'`).run();
    // Résidus sous /Types/Friendly/ hors catalogue (NPCs amis…) déjà présents dans d'anciennes
    // bases — l'upsert ne les supprime jamais → on les purge ici.
    // **Bug réel corrigé (2026-09-06, signalé « il me manque 7 rivens sur le site », riven
    // pour Cryotra/Helstrum/Tazicor/Vulcax/Akaten confirmé dans un vrai fichier joueur)** :
    // cette purge visait EXPLICITEMENT « Cryotra, Helstrum, Akaten… » sur l'affirmation
    // (jamais vérifiée) que « l'arsenal ne suit pas les armes de compagnon » — FAUX, ce sont
    // de VRAIES armes jouables équipées sur un MOA/Hound (`productCategory:'SentinelWeapons'`
    // dans l'export officiel brut, EXACTEMENT comme Sweeper/Deconstructor déjà catalogués),
    // avec leur propre disposition de riven et un joueur peut en équiper une. On épargne
    // désormais aussi la catégorie 'Sentinel' (comme 'Pet' déjà épargné pour les VRAIS pets
    // KubrowPets — Vulpaphyla, Predasite…) — le filtre d'INSERTION plus haut (même bug, même
    // fix) ne laisse jamais passer les VRAIES pièces d'assemblage MOA/Hound sous ce chemin
    // (`MoaPetParts`/`ZanukaPetParts`, `productCategory:'Pistols'` dans l'export, jamais
    // 'SentinelWeapons') donc rien à craindre d'un doublon avec `modular_part` ici non plus.
    // **3ᵉ occurrence du même bug (2026-09-07, signalé « il manque l'arme sun & moon »)** :
    // cette même purge visait AUSSI « Sun & Moon des Duviri » sur l'affirmation, tout aussi
    // fausse, qu'un chemin `/Types/Friendly/` = jamais une vraie arme — Sun & Moon (Dual
    // Nikanas de Teshin, `category='Melee'` normal) est désormais épargnée par son propre
    // chemin exact (`/PlayerControllable/`, jamais partagé par un NPC/pet, cf. filtre
    // d'insertion), pas par sa catégorie (qui n'a rien de distinctif face à une VRAIE arme de
    // mêlée catalogue ordinaire).
    const r4 = db.prepare(`DELETE FROM item WHERE unique_name LIKE '%/Types/Friendly/%' AND unique_name NOT LIKE '%/Types/Friendly/PlayerControllable/%' AND category NOT IN ('Pet','Sentinel')`).run();
    purged = (Number(r1.changes) || 0) + (Number(r2.changes) || 0) + (Number(r3.changes) || 0) + (Number(r4.changes) || 0);
  });
  if (purged) console.log(`→ Composants modulaires purgés : ${purged}`);

  // 2b-bis) Armes exaltées (WFCD SpecialItems) : non présentes dans l'export officiel.
  // On les insère/met à jour depuis les données WFCD collectées plus haut.
  process.stdout.write('→ Armes exaltées (WFCD SpecialItems)... ');
  const exaltedRows = exaltedWeapons.map((x) => {
    const isPrime = /\bPrime\b/i.test(x.name);
    const bn = baseName(x.name);
    return {
      unique_name: x.uniqueName,
      name: cleanName(x.name),
      base_name: bn,
      category: 'Exalted',
      slot: 'Weapon',
      type: 'SpecialItems',
      weapon_class: null,
      is_prime: isPrime ? 1 : 0,
      mastery_req: x.masteryReq ?? 0,
      image_name: x.imageName || null,
      wiki_url: null,
      introduced: null,
      is_subsumable: 0,
      subsumed_ability: null,
      abilities: null,
      acquisition: null,
      is_vaulted: 0,
      polarities: polarityMap.has(x.uniqueName) ? JSON.stringify(polarityMap.get(x.uniqueName).polarities) : null,
      exilus_polarity: polarityMap.get(x.uniqueName)?.exilus_polarity || null,
      base_stats: statsMap.has(x.uniqueName) ? JSON.stringify(statsMap.get(x.uniqueName)) : null,
    };
  });
  tx(() => { for (const r of exaltedRows) upsertItem.run(r); });
  for (const r of exaltedRows) officialUniqueNames.add(r.unique_name);
  console.log(`${exaltedRows.length} armes exaltées insérées/mises à jour`);

  // Repêchage des exaltées absentes de WFCD (trop récentes) : l'export officiel les insère
  // comme armes normales (ex. Lizzie/ExaltedGuitar → « Primary »). Signature fiable : une arme
  // sous /Lotus/Powersuits/ (les armes normales vivent sous /Lotus/Weapons/). On les reclasse
  // en Exalted → retirées de la grille + liées à leur frame par codename (cf. src/links.mjs).
  const reExalt = db.prepare("UPDATE item SET category='Exalted' WHERE slot='Weapon' AND unique_name LIKE '/Lotus/Powersuits/%' AND category!='Exalted'").run();
  if (reExalt.changes) console.log(`${reExalt.changes} arme(s) exaltée(s) reclassée(s) par chemin (hors WFCD)`);

  // 2b-ter) Compagnons exaltés (Venari / Venari Prime) : l'équivalent « companion » des
  // armes exaltées (octroyés avec Khora). OFFICIEL D'ABORD : leur existence vient de
  // `officialCompanions` (manifeste ExportSentinels) ; on enrichit le nom propre et
  // l'image via WFCD (Pets) quand dispo, sinon on garde le nom officiel (« VenariPrime »
  // → on ré-espace avant « Prime ») et un repli d'image. Insérés en Pet/Companion.
  process.stdout.write('→ Compagnons exaltés (Venari)... ');
  const wfcdCompanions = new Map(companionSpecials.map((i) => [i.uniqueName, i]));
  const companionRows = officialCompanions.map((x) => {
    const wf = wfcdCompanions.get(x.uniqueName);
    // Nom : WFCD (propre) si dispo, sinon le nom officiel concaténé ré-espacé.
    const name = cleanName(wf?.name || x.name).replace(/([a-z])(Prime|Vandal|Wraith)\b/g, '$1 $2');
    return {
      unique_name: x.uniqueName,
      name,
      base_name: baseName(name),
      category: 'Pet',
      slot: 'Companion',
      type: 'SpecialItems',
      weapon_class: null,
      is_prime: (/\bPrime\b/i.test(name) || /Prime/i.test(x.uniqueName || '')) ? 1 : 0,
      mastery_req: x.masteryReq ?? wf?.masteryReq ?? 0,
      image_name: imageMap.get(x.uniqueName) || wf?.imageName || (name + '.png'),
      wiki_url: null,
      introduced: null,
      is_subsumable: 0,
      subsumed_ability: null,
      abilities: null,
      acquisition: null,
      is_vaulted: 0,
      polarities: polarityMap.has(x.uniqueName) ? JSON.stringify(polarityMap.get(x.uniqueName).polarities) : null,
      exilus_polarity: polarityMap.get(x.uniqueName)?.exilus_polarity || null,
      base_stats: statsMap.has(x.uniqueName) ? JSON.stringify(statsMap.get(x.uniqueName)) : null,
    };
  });
  tx(() => { for (const r of companionRows) upsertItem.run(r); });
  for (const r of companionRows) officialUniqueNames.add(r.unique_name);
  console.log(`${companionRows.length} (officiel) insérés/mis à jour`);

  // 2b-quater) Beast Claws (arme innée SYNTHÉTIQUE, category='Pet', type='BeastClaws') : depuis
  // la Companion Rework Phase 2 (patch 37, wiki page « Claws (Beast) »), chaque compagnon Beast
  // (Kubrow/Kavat/Predasite/Vulpaphyla) reçoit une arme moddable propre, auto-accordée GRATUITEMENT
  // (« does not take inventory space or cost you any resources » — wiki) — demandé par
  // l'utilisateur (2026-08-10), auparavant hors périmètre (cf. ex-drapeau petNoWeapon,
  // src/links.mjs). AUCUNE source (ni WFCD warframe-items ni l'export officiel, vérifié 2026-08-10)
  // ne modélise cette arme comme un item réel → SYNTHÉTIQUE, unique_name INVENTÉ mais STABLE
  // (`/Lotus/Synthetic/BeastClaws/<Slug>`, requis pour l'upsert — jamais DELETE, cf. règle
  // unique_name/CLAUDE.md). Pairage créature↔arme par NOM EXACT (« <Compagnon> Claws », cf.
  // buildLinks/src/links.mjs) — DOIT rester synchro avec le nom du compagnon déjà upserté
  // ci-dessus. `base_stats` PARTIEL (2026-09-05, cf. CLAWS_BASE_STATS ci-dessous) : le wiki donne
  // dmg/crit/status PAR RACE (table Stats de « Claws (Beast) », wikitext relevé verbatim) mais
  // AUCUNE source ne donne l'attack speed/range/combo → `kind:'melee', noSpeed:true` (buildstats.mjs
  // masque Attack speed/Range/DPS pour ce flag, un DPS à 0 serait trompeur — cf. repli silencieux,
  // CLAUDE.md) tout en exposant Crit/Status/Average hit, qui n'ont jamais eu besoin de la vitesse.
  // Nécessaire pour les mods de siphon compagnon (Hunter Synergy/Mecha Overdrive, « +X% Primary
  // Weapon Crit/Status Chance added to Companion ») : sans ce panel partiel, le compagnon n'avait
  // même pas de crit/status chance PROPRE à additionner le siphon dessus. Slots/compat/capacité :
  // cf. modSlotsFor/beastClawsCompatTags, src/mod-compat.mjs. Venari/Venari Prime EXCLUS (déjà en
  // possession implicite via Khora — chaîne à 2 sauts non gérée par implicitOwner, cas d'usage
  // marginal, cf. commentaire buildLinks).
  process.stdout.write('→ Beast Claws (arme innée synthétique)... ');
  const BEAST_CLAWS_BREEDS = [
    'Chesa Kubrow', 'Huras Kubrow', 'Raksa Kubrow', 'Sahasa Kubrow', 'Sunika Kubrow', 'Helminth Charger',
    'Vizier Predasite', 'Pharaoh Predasite', 'Medjay Predasite',
    'Adarza Kavat', 'Smeeta Kavat', 'Vasca Kavat',
    'Sly Vulpaphyla', 'Crescent Vulpaphyla', 'Panzer Vulpaphyla',
  ];
  // dmg = table wiki « Claws (Beast) » (action=raw, tables Kubrows/Kavats, relevé verbatim
  // 2026-09-05) ; crit/critMult/status = fractions/multiplicateur (colonnes Crit Chance/Crit
  // Multiplier/Status Chance de la même table, %→fraction).
  const CLAWS_BASE_STATS = {
    'Chesa Kubrow': { dmg: { impact: 275 }, crit: 0.15, critMult: 1.5, status: 0.15 },
    'Huras Kubrow': { dmg: { slash: 350 }, crit: 0.20, critMult: 3.5, status: 0.05 },
    'Raksa Kubrow': { dmg: { puncture: 250 }, crit: 0.075, critMult: 2.5, status: 0.20 },
    'Sahasa Kubrow': { dmg: { impact: 300 }, crit: 0.10, critMult: 3, status: 0.05 },
    'Sunika Kubrow': { dmg: { slash: 550 }, crit: 0.075, critMult: 3.5, status: 0.075 },
    'Helminth Charger': { dmg: { slash: 200, toxin: 50 }, crit: 0.075, critMult: 2.5, status: 0.25 },
    'Vizier Predasite': { dmg: { impact: 150, corrosive: 150 }, crit: 0.05, critMult: 3, status: 0.30 },
    'Pharaoh Predasite': { dmg: { puncture: 162, gas: 162 }, crit: 0.075, critMult: 2.5, status: 0.25 },
    'Medjay Predasite': { dmg: { slash: 175, viral: 175 }, crit: 0.10, critMult: 3, status: 0.20 },
    'Adarza Kavat': { dmg: { puncture: 45, slash: 45 }, crit: 0.30, critMult: 2.5, status: 0.05 },
    'Smeeta Kavat': { dmg: { slash: 80 }, crit: 0.20, critMult: 2, status: 0.075 },
    'Vasca Kavat': { dmg: { slash: 110 }, crit: 0.15, critMult: 2, status: 0.25 },
    'Sly Vulpaphyla': { dmg: { impact: 40, magnetic: 40 }, crit: 0.20, critMult: 2, status: 0.20 },
    'Crescent Vulpaphyla': { dmg: { puncture: 50, electricity: 50 }, crit: 0.225, critMult: 2, status: 0.175 },
    'Panzer Vulpaphyla': { dmg: { slash: 45, toxin: 45 }, crit: 0.25, critMult: 2, status: 0.125 },
  };
  const petByName = new Map(db.prepare("SELECT id,name FROM item WHERE category='Pet'").all().map((r) => [r.name, r]));
  const clawsRows = BEAST_CLAWS_BREEDS.map((breed) => {
    if (!petByName.has(breed)) return null; // race absente du catalogue (base non ré-enrichie) → repli silencieux
    const slug = breed.replace(/[^A-Za-z0-9]/g, '');
    const cs = CLAWS_BASE_STATS[breed];
    return {
      unique_name: `/Lotus/Synthetic/BeastClaws/${slug}`,
      name: `${breed} Claws`,
      base_name: `${breed} Claws`,
      category: 'Pet',
      slot: 'Weapon',
      type: 'BeastClaws',
      weapon_class: null,
      is_prime: 0,
      mastery_req: 0,
      image_name: 'BeastClaws.png', // icône générique du wiki (aucun art par race dans aucune source)
      wiki_url: 'https://wiki.warframe.com/w/Claws_(Beast)',
      introduced: null,
      is_subsumable: 0,
      subsumed_ability: null,
      abilities: null,
      acquisition: null,
      is_vaulted: 0,
      polarities: null,
      exilus_polarity: null,
      base_stats: cs ? JSON.stringify({ kind: 'melee', noSpeed: true, dmg: cs.dmg, crit: cs.crit, critMult: cs.critMult, status: cs.status }) : null,
      aura_polarity: null,
      alt_aura_polarity: null,
      alt_abilities: null,
      alt_base_stats: null,
    };
  }).filter(Boolean);
  tx(() => { for (const r of clawsRows) upsertItem.run(r); });
  for (const r of clawsRows) officialUniqueNames.add(r.unique_name);
  console.log(`${clawsRows.length}/${BEAST_CLAWS_BREEDS.length} Beast Claws insérées/mises à jour`);

  // 2b-quinquies) Tektolyst Artifacts (armes de Focus School, category='Focus',
  // type='TektolystArtifact') — demandé par l'utilisateur (2026-08-12) : « pouvoir mettre école de
  // focus dans le loadout + les builds des armes des écoles de focus ». Aucune source WFCD/
  // officielle ne les modélise (ni ExportWeapons ni warframe-items, vérifié 2026-08-12) → SYNTHÉTIQUE,
  // unique_name INVENTÉ mais STABLE (`/Lotus/Synthetic/Tektolyst/<Slug>`, cf. règle unique_name).
  // Vérifié wiki.warframe.com/w/Tektolyst_Artifact : 5 armes, une par école, sommées par l'Opérateur
  // et brandies par la Warframe pour un « Tauron Strike » ; « 5 mod slots and 1 arcane slot » ;
  // « equipped and edited from the Focus Tab of the Tenno Loadout section of the Arsenal » — d'où
  // le slot dédié dans LOADOUT_SLOTS (cf. src/loadout.mjs) plutôt qu'un lien implicite façon
  // Exalted/Sentinel/BeastClaws. Possession EXPLICITE (pas implicite) : « players must have the
  // respective focus school unlocked before being able to purchase the school's Tektolyst Artifact »,
  // fabriqué chez Marie Leroux (Sanctum Anatomica) après la quête « The Old Peace » pour 150 Lyroic
  // Bridge/150 Ren Hypercore/150 Ascaris Prime (ressources déjà en base, table `resource`) — reste
  // donc dans la grille Arsenal générale (aucune exclusion buildCatalog, à la différence d'Exalted/
  // Sentinel/BeastClaws) : le joueur les possède/build comme une arme normale, le nouveau slot de
  // Loadout ne fait que les référencer (loadoutOptions générique, cf. server.mjs). `base_stats`
  // volontairement NULL (aucune source ne donne dmg/crit/status/attack speed, même raisonnement que
  // Beast Claws — un panel partiel serait trompeur). Mods : pool DISTINCT de 20 mods déjà en base
  // sous `type='Tektolyst Artifact Mod'` (compat='ANY' chez WFCD — vérifié wiki sur Da-Ren : « a
  // Vazarin-school Antique Mod for Tektolyst Artifacts », universel aux 5 armes, PAS un bug comme
  // supposé avant que cet item existe, cf. modSlotsFor/mod-compat.mjs). Arcanes : les 5 Zid-An déjà
  // en base sous `type='Tektolyst Artifact Arcane'`. Image = fichier wiki PAR ARME (vérifié 200,
  // pas un repli générique comme BeastClaws.png : Lorak.png/Vexoric.png/Thara.png/Cogron.png/
  // Nidri.png existent tous).
  process.stdout.write('→ Tektolyst Artifacts (armes de Focus School, synthétique)... ');
  const TEKTOLYST_ARTIFACTS = [
    { slug: 'Lorak', school: 'Zenurik' },
    { slug: 'Vexoric', school: 'Naramon' },
    { slug: 'Thara', school: 'Madurai' },
    { slug: 'Cogron', school: 'Unairu' },
    { slug: 'Nidri', school: 'Vazarin' },
  ];
  const tektolystRows = TEKTOLYST_ARTIFACTS.map((t) => ({
    unique_name: `/Lotus/Synthetic/Tektolyst/${t.slug}`,
    name: t.slug,
    base_name: t.slug,
    category: 'Focus',
    slot: 'Weapon',
    type: 'TektolystArtifact',
    weapon_class: null,
    is_prime: 0,
    mastery_req: 0,
    image_name: `${t.slug}.png`,
    wiki_url: `https://wiki.warframe.com/w/${t.slug}`,
    introduced: null,
    is_subsumable: 0,
    subsumed_ability: null,
    abilities: null,
    acquisition: null,
    is_vaulted: 0,
    polarities: null,
    exilus_polarity: null,
    base_stats: null,
    aura_polarity: null,
    alt_aura_polarity: null,
    alt_abilities: null,
    alt_base_stats: null,
  }));
  tx(() => { for (const r of tektolystRows) upsertItem.run(r); });
  for (const r of tektolystRows) officialUniqueNames.add(r.unique_name);
  const setTektolystNote = db.prepare('UPDATE item SET acquisition_note=? WHERE unique_name=?');
  for (const t of TEKTOLYST_ARTIFACTS) {
    setTektolystNote.run(
      `Requires the ${t.school} school unlocked. Built at Marie Leroux (Sanctum Anatomica) after ` +
      `completing 'The Old Peace' quest, for 150 Lyroic Bridge, 150 Ren Hypercore and 150 Ascaris Prime.`,
      `/Lotus/Synthetic/Tektolyst/${t.slug}`,
    );
  }
  console.log(`${tektolystRows.length}/${TEKTOLYST_ARTIFACTS.length} Tektolyst Artifacts insérées/mises à jour`);

  // 2b-bis) NOTES D'ACQUISITION DES ITEMS. Deux usages :
  //  (a) « sans source de pièce » (WFCD donne des composants mais AUCUN drop → notre recette
  //      afficherait « Main blueprint from the Market », souvent FAUX : Kullervo=Duviri,
  //      Dagath=Dojo, Volt=Lab…) → la note REMPLACE la recette (toutes catégories).
  //  (b) Warframes AVEC drops (Jade, Voruna…) → la note sert d'INTRO contextuelle au-dessus
  //      des drops (quête, monnaie alternative type Vestigial Motes — infos absentes de la
  //      table de drops). Limité aux Warframes : les armes farmées = reliques, redondant.
  // AUTO-RÉPARATION : on récupère la section « Acquisition » du wiki (sous-page <Nom>/Main pour
  // les frames/sentinelles, sinon page directe), nettoyée. Repli sur une note CURÉE si le wiki
  // échoue (rollback « au cas où la page change »). Se met à jour seul à chaque ré-enrich.
  const ITEM_ACQ_NOTES = {                          // repli manuel vérifié (si le wiki ne répond pas)
    Kullervo:
      'Buy the main blueprint and the part blueprints from Acrithis in the Dormizone for Kullervo’s Bane ' +
      '(main blueprint 15, each part 9 — 42 total).\n' +
      'Kullervo’s Bane is earned by defeating Kullervo at Kullervo’s Hold and finishing the Spiral in Duviri.\n' +
      'Then build in the Foundry (also needs 10 Pathos Clamps), or buy the frame outright for 325 Platinum.',
  };
  try {
    const noSrc = db.prepare("SELECT id,name,category,acquisition FROM item WHERE acquisition IS NOT NULL AND category!='Exalted'").all()
      .filter((r) => {
        try {
          const a = JSON.parse(r.acquisition); const c = a.components || [];
          if (!c.length) return false;
          const hasDrop = c.some((x) => x.drops && x.drops.length) || (Array.isArray(a.drops) && a.drops.length);
          return hasDrop ? r.category === 'Warframe' : true; // intro pour les frames farmées, sinon remplacement
        } catch { return false; }
      });
    // Compagnons (Kubrow/Kavat/Predasite/Vulpaphyla) : mécanique génétique/imprint SANS
    // recette de fonderie — WFCD ne donne AUCUNE acquisition pour ces items (acquisition
    // NULL). Note wiki REMPLACE totalement (comme un item « sans source de pièce »).
    // Vasca Kavat exclu (a un vrai drop WFCD, Ostron/Teasonai) ; Venari/Venari Prime laissés
    // sans note (lié à Khora, aucune section Acquisition sur le wiki — repli générique OK).
    const petNoSrc = db.prepare(
      "SELECT id,name,category FROM item WHERE category='Pet' AND acquisition IS NULL AND type != 'SpecialItems'"
    ).all();
    noSrc.push(...petNoSrc);
    process.stdout.write(`→ Notes d'acquisition wiki items (${noSrc.length})... `);
    const setItemNote = db.prepare('UPDATE item SET acquisition_note=? WHERE id=?');
    let got = 0;
    // 2 passes batchées (50 titres/requête) : « X/Main » d'abord (pages à onglets), puis « X »
    // pour les items sans note en 1re passe. Même parse (acqNoteFromWikitext), repli ITEM_ACQ_NOTES.
    const mainWts = await fetchWikitextBatch(noSrc.map((it) => `${it.name}/Main`));
    const notes = new Map(); // id → note
    const rest = [];
    for (const it of noSrc) {
      const n = acqNoteFromWikitext(mainWts.get(`${it.name}/Main`));
      if (n) notes.set(it.id, n); else rest.push(it);
    }
    const plainWts = await fetchWikitextBatch(rest.map((it) => it.name));
    for (const it of rest) {
      const n = acqNoteFromWikitext(plainWts.get(it.name)) || ITEM_ACQ_NOTES[it.name];
      if (n) notes.set(it.id, n);
    }
    for (const [id, note] of notes) { setItemNote.run(note, id); got++; }
    console.log(`${got} renseignées`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-incarnon) INCARNON (tracking des armes Incarnon). On récupère le catalogue
  // depuis le wiki — GENESIS (catégorie + pages « <Arme> Incarnon Genesis ») ET INNÉS (page
  // « Incarnon » → page propre de chaque arme) — puis on marque is_incarnon=1 + incarnon_perks
  // (perks {nom,effet} par palier) + incarnon_innate sur CHAQUE item dont le nom correspond
  // (variantes incluses). Mise à jour ciblée (les colonnes ne sont pas dans l'upsert principal) ;
  // is_incarnon/innate d'abord remis à 0.
  try {
    process.stdout.write('→ Incarnon (wiki, Genesis + innés)... ');
    const incCatalog = await incCatalogPromise;
    const setInc = db.prepare('UPDATE item SET is_incarnon=1, incarnon_perks=?, incarnon_innate=? WHERE name=? COLLATE NOCASE');
    let incCount = 0, innateCount = 0;
    tx(() => {
      db.exec("UPDATE item SET is_incarnon=0, incarnon_perks=NULL, incarnon_innate=0 WHERE is_incarnon=1");
      for (const [nameLc, info] of incCatalog) {
        const res = setInc.run(info.perks, info.innate ? 1 : 0, nameLc);
        incCount += res.changes;
        if (res.changes && info.innate) innateCount += res.changes;
      }
    });
    console.log(`${incCatalog.size} armes au catalogue, ${incCount} items marqués (dont ${innateCount} innés)`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater) MODS (onglet Acquisition). Les mods ne figurent pas sous forme exploitable
  // dans l'export officiel de DE → on prend le catalogue communautaire WFCD (Mods.json),
  // filtré du bruit (skipMod) et normalisé (drops compactés via normalizeDrops). La table
  // `mod` est reconstruite à chaque run (aucune donnée utilisateur n'y est liée).
  process.stdout.write('→ Mods (WFCD Mods.json)... ');
  let modCount = 0, modPurged = 0;
  try {
    const modsRes = await fetch(`${WFCD_ITEMS}/Mods.json`);
    if (!modsRes.ok) throw new Error(`HTTP ${modsRes.status}`);
    const mods = await modsRes.json();
    const exilusNames = await fetchExilusModNames();
    const pvpModNames = mods.filter((m) => (m.uniqueName || '').includes('/PvPMods/')).map((m) => m.name);
    const pveDualNames = await fetchPveConclaveModNames(pvpModNames);
    // Mods de SET (Vigilante, Hawk...) : chaque pièce référence son groupe via `modSet`
    // (uniqueName d'un pseudo-mod `type:'Mod Set Mod'`, écarté de `mod` par skipMod car non
    // obtenable). Ce pseudo-mod porte `numUpgradesInSet` (nb de pièces) + `stats` (bonus par
    // palier, index 0 = 1 pièce équipée). Nom du set dérivé du chemin (dossier, ex.
    // « Vigilante ») — le champ `name` WFCD du pseudo-mod est un slug moche (« Vigilantesetmod »).
    const setByUid = new Map();
    for (const m of mods) {
      if (m.type !== 'Mod Set Mod' || !m.uniqueName) continue;
      const parts = m.uniqueName.split('/');
      const setName = parts[parts.length - 2] || cleanName(m.name);
      const bonus = Array.isArray(m.stats) ? m.stats.map((s) => stripDeTags(String(s).replace(/\\n/g, '\n')).trim()).filter(Boolean) : [];
      setByUid.set(m.uniqueName, { name: setName, count: m.numUpgradesInSet || bonus.length || null, bonus });
    }
    // UPSERT par `unique_name`, JAMAIS `DELETE FROM mod;` + réinsertion (bug corrigé 2026-07-16) :
    // SQLite réattribue les rowids à la réinsertion, or `config.mod_loadout` stocke des `mod.id`
    // et `user_mod.mod_id` a une FK `ON DELETE CASCADE` → un enrich vidait SILENCIEUSEMENT les
    // racks de mods de tous les builds (mesuré : 94/94 références mortes) et aurait effacé la
    // collection de mods de l'utilisateur. L'upsert préserve les rowids ; les colonnes ABSENTES de
    // cette liste (`acquisition_note`, `standing_cost`) sont conservées telles quelles (elles sont
    // renseignées par les passes wiki plus bas dans l'enrich).
    const insMod = db.prepare(`
      INSERT INTO mod (unique_name,name,rarity,polarity,compat,type,is_augment,is_exilus,image_name,wiki_url,description,drops,fusion_limit,base_drain,max_stats,level_stats,set_uid,set_name,set_count,set_bonus,tradable)
      VALUES (@unique_name,@name,@rarity,@polarity,@compat,@type,@is_augment,@is_exilus,@image_name,@wiki_url,@description,@drops,@fusion_limit,@base_drain,@max_stats,@level_stats,@set_uid,@set_name,@set_count,@set_bonus,@tradable)
      ON CONFLICT(unique_name) DO UPDATE SET
        name=excluded.name, rarity=excluded.rarity, polarity=excluded.polarity, compat=excluded.compat,
        type=excluded.type, is_augment=excluded.is_augment, is_exilus=excluded.is_exilus,
        image_name=excluded.image_name, wiki_url=excluded.wiki_url, description=excluded.description,
        drops=excluded.drops, fusion_limit=excluded.fusion_limit, base_drain=excluded.base_drain,
        max_stats=excluded.max_stats, level_stats=excluded.level_stats, set_uid=excluded.set_uid,
        set_name=excluded.set_name, set_count=excluded.set_count, set_bonus=excluded.set_bonus,
        tradable=excluded.tradable
    `);
    // WFCD expose plusieurs entrées homonymes pour un même mod (paliers Beginner/
    // Intermediate/canonique de Serration…) → dédup par nom vers le représentant canonique.
    // Règle PARTAGÉE avec scripts/backfill-level-stats.mjs (src/wfcd-mods.mjs) : `max_stats` et
    // `level_stats` doivent venir de la MÊME entrée, deux dédups divergentes les apparient à des
    // variantes différentes (cf. commentaire du module).
    const best = pickCanonicalMods(mods, (m) => skipMod(m, pveDualNames));
    tx(() => {
      const keep = new Set();
      for (const m of best.values()) {
        keep.add(m.uniqueName);
        const drops = normalizeDrops(m.drops || []);
        const set = m.modSet ? setByUid.get(m.modSet) : null;
        insMod.run({
          unique_name: m.uniqueName,
          name: cleanName(m.name),
          rarity: m.rarity || null,
          polarity: m.polarity || null,
          compat: m.compatName || null,
          type: m.type || null,
          is_augment: m.isAugment ? 1 : 0,
          // Mods d'Exilus : WFCD `isExilus` (Warframe seulement) OU nom dans les catégories wiki
          // Exilus Mods/Exilus Weapon Mods (cf. fetchExilusModNames — couvre les mods d'arme,
          // absents de tout champ WFCD). Repli sur la liste normale si aucune correspondance pour
          // une catégorie (cf. routes/catalog.mjs, docs/build-creator.md).
          is_exilus: (m.isExilus || exilusNames.has(cleanName(m.name).toLowerCase())) ? 1 : 0,
          image_name: m.imageName || null,
          wiki_url: m.wikiaUrl || null,
          description: m.description || null,
          drops: drops.length ? JSON.stringify(drops) : null,
          // Rang max réel (double le coût entre rang 0 et rang max) + coût de base au rang 0 —
          // utilisés par le build creator pour la simulation de capacité. Replis raisonnables
          // si WFCD ne les fournit pas (rare).
          fusion_limit: Number.isFinite(m.fusionLimit) ? m.fusionLimit : 5,
          base_drain: Number.isFinite(m.baseDrain) ? m.baseDrain : 6,
          max_stats: modMaxStats(m),
          level_stats: modLevelStats(m),
          set_uid: m.modSet || null,
          set_name: set ? set.name : null,
          set_count: set ? set.count : null,
          set_bonus: set && set.bonus.length ? JSON.stringify(set.bonus) : null,
          // Échangeable entre joueurs (récap offres par syndicat). WFCD absent → NULL (traité revendable).
          tradable: m.tradable === true ? 1 : m.tradable === false ? 0 : null,
        });
        modCount++;
      }
      // Mod ABSENT de WFCD.Mods.json (0 occurrence, vérifié 2026-09-07, signalé par l'utilisateur :
      // « il manque Scan Aquatic Lifeforms sur Oxylus ») — même situation que les 5 arcanes Zid-An
      // (WFCD n'a pas TOUT le catalogue DE), curé à la main depuis 2 sources officielles vérifiées :
      // `unique_name`/polarité/coût/rareté depuis l'export DE brut (ExportUpgrades.json via
      // browse.wf/warframe-public-export-plus, clé `/Lotus/Types/Sentinels/SentinelPrecepts/
      // LocateCreatures`, nom résolu via dict.en.json = « Scan Aquatic Lifeforms ») ; le texte
      // par rang (absent de l'export DE, comme pour tout mod) depuis le wikitexte de la page
      // dédiée (`?action=raw`, table `==Stats==`, Hotspot/Luminous Dye Range par rang — Cost
      // 0/1/2/3 confirme `baseDrain=0` de l'export DE, cohérence croisée des 2 sources). Insérée
      // via le MÊME `insMod` (upsert par unique_name) que le reste — jamais un 2ᵉ mécanisme.
      insMod.run({
        unique_name: '/Lotus/Types/Sentinels/SentinelPrecepts/LocateCreatures',
        name: 'Scan Aquatic Lifeforms',
        rarity: 'Common',
        polarity: 'penjaga',
        compat: 'Oxylus',
        type: 'Companion Mod',
        is_augment: 0,
        is_exilus: 0,
        // Wiki seul (jamais sur cdn.warframestat.us/WFCD, absent de leur dépôt d'images comme du
        // reste des données) — proxy `/img/` retombe déjà sur `Special:FilePath` en repli CDN
        // manquant, fichier vérifié réel (200).
        image_name: 'ScanAquaticLifeformsMod.png',
        wiki_url: 'https://wiki.warframe.com/w/Scan_Aquatic_Lifeforms',
        description: null,
        drops: null,
        fusion_limit: 3,
        base_drain: 0,
        max_stats: 'Reveals Fishing Hotspots within 100m and applies Luminous Dye to fish within 40m.',
        level_stats: JSON.stringify([
          'Reveals Fishing Hotspots within 25m and applies Luminous Dye to fish within 10m.',
          'Reveals Fishing Hotspots within 50m and applies Luminous Dye to fish within 20m.',
          'Reveals Fishing Hotspots within 75m and applies Luminous Dye to fish within 30m.',
          'Reveals Fishing Hotspots within 100m and applies Luminous Dye to fish within 40m.',
        ]),
        set_uid: null, set_name: null, set_count: null, set_bonus: null,
        tradable: 1,
      });
      keep.add('/Lotus/Types/Sentinels/SentinelPrecepts/LocateCreatures');
      modCount++;
      // Purge ciblée : mods disparus du catalogue WFCD ou nouvellement exclus (skipMod : fantômes,
      // mods retirés du jeu). Remplace l'ancien `DELETE FROM mod;` global — on ne supprime QUE les
      // lignes qui ne sont plus au catalogue, les autres gardent leur rowid (et donc les racks des
      // builds + la collection `user_mod` qui les référencent). Diff en JS plutôt qu'un
      // `NOT IN (...)` : ~1284 paramètres dépasseraient la limite SQLite (999).
      const delMod = db.prepare('DELETE FROM mod WHERE id=?');
      let purged = 0;
      for (const r of db.prepare('SELECT id,unique_name FROM mod').all()) {
        if (!keep.has(r.unique_name)) { delMod.run(r.id); purged++; }
      }
      modPurged = purged;
    });
    console.log(`${modCount} mods importés${modPurged ? `, ${modPurged} retirés du catalogue` : ''}`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant : l'arsenal reste importé
  }

  // 2b-quater-bis) NOTES D'ACQUISITION des mods SANS drop (Galvanized, Primed, Conclave,
  // Brute Conditioning…). WFCD n'a ni drop ni source structurée pour ~250 mods, mais le
  // WIKI a une section « Acquisition » fiable → on la récupère (API MediaWiki), nettoyée.
  try {
    const noDrop = db.prepare("SELECT id,name,wiki_url FROM mod WHERE drops IS NULL OR drops='[]'").all();
    process.stdout.write(`→ Notes d'acquisition wiki (${noDrop.length} mods sans drop)... `);
    const updNote = db.prepare('UPDATE mod SET acquisition_note=? WHERE id=?');
    let got = 0;
    // Batché (50 titres/requête) — titre = fin de wiki_url décodée, sinon nom (l'API normalise
    // elle-même underscores/casse via `normalized`, mappé par fetchWikitextBatch).
    const modTitle = (m) => decodeURIComponent((m.wiki_url && m.wiki_url.split('/w/')[1]) || m.name);
    const wts = await fetchWikitextBatch(noDrop.map(modTitle));
    for (const m of noDrop) {
      const note = acqNoteFromWikitext(wts.get(modTitle(m))) || modAcqFallback(m.name);
      if (note) { updNote.run(note, m.id); got++; }
    }
    console.log(`${got} renseignées`);
  } catch (e) {
    console.log(`notes ignorées (${e.message})`);
  }

  // 2b-quater-ter) ARCANES (onglet Acquisition). Catalogue communautaire WFCD (Arcanes.json),
  // reconstruit à chaque run (aucune donnée utilisateur liée). drops normalisés ; la rareté
  // WFCD de l'arcane lui-même est fiable (≠ celle des récompenses de relique). Description =
  // effet au rang max (dernier palier de levelStats).
  process.stdout.write('→ Arcanes (WFCD Arcanes.json)... ');
  let arcaneCount = 0, arcanePurged = 0;
  // `keepArc` sort du bloc : la purge n'a lieu qu'APRÈS la passe wiki ci-dessous, qui AJOUTE des
  // arcanes absentes de WFCD (les 5 Tektolyst). Purger sur la seule liste WFCD les supprimerait à
  // chaque ré-enrich → rowids réattribués (builds cassés) ET `user_arcane` vidée par CASCADE.
  const keepArc = new Set();
  try {
    const arcRes = await fetch(`${WFCD_ITEMS}/Arcanes.json`);
    if (!arcRes.ok) throw new Error(`HTTP ${arcRes.status}`);
    const arcanes = await arcRes.json();
    // UPSERT par `unique_name`, jamais DELETE+réinsertion : `config.arcane_loadout` stocke des
    // `arcane.id` → même bug de rowids réattribués que les mods (mesuré : 5 références mortes).
    // `standing_cost` (passe wiki plus bas) absente de la liste → conservée.
    const insArc = db.prepare(`
      INSERT INTO arcane (unique_name,name,rarity,type,image_name,wiki_url,description,drops,max_rank,tradable)
      VALUES (@unique_name,@name,@rarity,@type,@image_name,@wiki_url,@description,@drops,@max_rank,@tradable)
      ON CONFLICT(unique_name) DO UPDATE SET
        name=excluded.name, rarity=excluded.rarity, type=excluded.type, image_name=excluded.image_name,
        wiki_url=excluded.wiki_url, description=excluded.description, drops=excluded.drops,
        max_rank=excluded.max_rank, tradable=excluded.tradable`);
    tx(() => {
      for (const a of arcanes) {
        if (!a.uniqueName || !a.name) continue;
        keepArc.add(a.uniqueName);
        // Effet au rang max = dernier palier de levelStats. WFCD encode les retours-ligne en
        // « \n » LITTÉRAL (backslash+n) → on les rétablit. stats[0] contient l'effet complet ;
        // les entrées suivantes (ex. « +1 Arcane Revive ») y figurent DÉJÀ → on ignore le reste.
        const last = Array.isArray(a.levelStats) && a.levelStats.length ? a.levelStats[a.levelStats.length - 1] : null;
        const desc = last && Array.isArray(last.stats) && last.stats[0]
          ? stripDeTags(last.stats[0].replace(/\\n/g, '\n')).trim() : null;
        const drops = normalizeDrops(a.drops || []);
        // `imageName` = art de PROJECTION générique partagé (ArcaneProjection*.png), pas la
        // vraie carte d'arcane. `wikiaThumbnail` pointe l'image complète (ex.
        // « https://wiki.warframe.com/images/ArcaneEnergize.png?cc86e ») → on en extrait le
        // basename (« ArcaneEnergize.png »), servi par le proxy /img/ via repli wiki
        // Special:FilePath. Repli sur imageName si wikiaThumbnail absent.
        const thumbName = typeof a.wikiaThumbnail === 'string'
          ? a.wikiaThumbnail.split('?')[0].split('/').pop() : null;
        insArc.run({
          unique_name: a.uniqueName,
          name: cleanName(a.name),
          rarity: a.rarity || null,
          type: a.type || null,
          image_name: thumbName || a.imageName || null,
          wiki_url: a.wikiaUrl || null,
          description: desc,
          drops: drops.length ? JSON.stringify(drops) : null,
          // Pas de rang max explicite chez WFCD : levelStats a un palier par rang possédé
          // (rang 0 inclus) → longueur-1 = rang max réel (vérifié : 6 entrées → rang max 5).
          max_rank: Array.isArray(a.levelStats) && a.levelStats.length ? Math.max(1, a.levelStats.length - 1) : 5,
          // Échangeable entre joueurs (récap offres par syndicat). WFCD absent → NULL (traité revendable).
          tradable: a.tradable === true ? 1 : a.tradable === false ? 0 : null,
        });
        arcaneCount++;
      }
    });
    console.log(`${arcaneCount} arcanes importés`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-ter-bis) ARCANES — passe wiki (Module:Arcane/data) : le DÉCOUPAGE DE LA CONSOLE
  // D'ARCANES du jeu. Ni DE ni WFCD ne l'ont : `type` WFCD ('Warframe Arcane'…) est proche mais
  // ne connaît PAS les Tektolyst Artifacts, et l'export officiel n'a AUCUNE des 5 Zid-An (Update
  // 41.0 — vérifié : 0 occurrence de « Zid » dans les 13 Export*_en.json, y compris
  // ExportRelicArcane). Le module wiki, lui, porte `Type` = le libellé EXACT du filtre in-game et
  // liste 166 arcanes = le total affiché en jeu (« COLLECTED n/166 », vérifié sur capture).
  //
  // Ce qu'on en tire :
  //   - `game_type` sur les arcanes RÉELLEMENT dans la console (NULL = absente du jeu → masquée
  //     par l'onglet Arcanes : 7 arcanes de Trial héritées + les 4 doublons d'« Arcane Steadfast »,
  //     que WFCD duplique une fois par listener d'aptitude alors que le jeu n'en montre qu'une) ;
  //   - les arcanes ABSENTES de WFCD (les 5 Zid-An), insérées depuis le wiki seul.
  // L'appariement se fait par `InternalName` (= notre unique_name) : il matche 161/166, les 5
  // restantes sont justement les Zid-An à créer. Pas d'appariement par nom → les homonymes ne
  // peuvent pas se voir attribuer le game_type d'une autre entrée.
  process.stdout.write('→ Arcanes : filtres de la console (wiki Module:Arcane/data)... ');
  let arcaneWikiOk = false;
  try {
    const luaparseArc = await loadLuaparse();
    if (!luaparseArc) throw new Error('luaparse absent');
    const data = await loadWikiModule(luaparseArc, 'Module:Arcane/data');
    const entries = Object.values(data?.Arcanes || {}).filter((e) => e && e.Name && e.InternalName);
    if (!entries.length) throw new Error('module vide');
    // UPSERT par unique_name, comme l'import WFCD : les `arcane.id` sont référencés par
    // `config.arcane_loadout`, un DELETE+réinsertion les tuerait (cf. règle catalogue).
    const insWikiArc = db.prepare(`
      INSERT INTO arcane (unique_name,name,rarity,type,image_name,wiki_url,description,max_rank,game_type)
      VALUES (@unique_name,@name,@rarity,@type,@image_name,@wiki_url,@description,@max_rank,@game_type)
      ON CONFLICT(unique_name) DO UPDATE SET game_type=excluded.game_type`);
    let tagged = 0, added = 0;
    tx(() => {
      db.exec('UPDATE arcane SET game_type=NULL;'); // le jeu retire des arcanes : on repart de zéro
      const known = new Set(db.prepare('SELECT unique_name FROM arcane').all().map((r) => r.unique_name));
      for (const e of entries) {
        const isNew = !known.has(e.InternalName);
        insWikiArc.run({
          unique_name: e.InternalName,
          name: cleanName(e.Name),
          rarity: e.Rarity || null,
          // Type WFCD-like pour les entrées que WFCD ignore : garde la colonne `type` homogène
          // (le picker de build filtre dessus et ne matchera jamais ce tag — une Tektolyst ne
          // se pose sur aucun objet du build creator).
          type: e.Type === 'Tektolyst Artifacts' ? 'Tektolyst Artifact Arcane' : `${e.Type} Arcane`,
          image_name: e.Image || null,
          wiki_url: `${WIKI}/${encodeURIComponent(String(e.Link || e.Name).replace(/ /g, '_'))}`,
          // Le wiki encode ses sauts de ligne en « \r\n » LITTÉRAL (backslash+r+n dans la source
          // Lua), comme WFCD encode « \n » littéral — piège vérifié : ne traiter que les vrais
          // retours-ligne laisse « \r\n » en toutes lettres dans l'effet affiché (constaté sur
          // Zid-An Osbok). On rétablit les deux formes.
          description: e.Description
            ? stripDeTags(String(e.Description).replace(/\\r\\n|\\r|\\n/g, '\n').replace(/\r\n?/g, '\n')).trim()
            : null,
          max_rank: Number.isFinite(e.MaxRank) ? e.MaxRank : 5,
          game_type: e.Type || null,
        });
        keepArc.add(e.InternalName); // sinon la purge ci-dessous les supprimerait (absentes de WFCD)
        tagged++; if (isNew) added++;
      }
    });
    arcaneWikiOk = true;
    console.log(`${tagged} arcanes dans la console du jeu${added ? `, dont ${added} absentes de WFCD (ajoutées)` : ''}`);
  } catch (e) {
    // Non bloquant : sans cette passe, game_type reste NULL → l'onglet Arcanes retombe sur le
    // découpage WFCD (`type`) et montre tout, cf. src/arcane-cats.mjs.
    console.log(`ignoré (${e.message})`);
  }

  // Purge ciblée des arcanes disparues des DEUX sources (WFCD + wiki) — cf. même logique côté
  // mods : préserve les rowids des arcanes toujours là, donc les `arcane_loadout` des builds (et
  // `user_arcane`, dont la FK est ON DELETE CASCADE : une purge à tort effacerait la collection
  // du joueur). Volontairement APRÈS la passe wiki, et SAUTÉE si celle-ci a échoué : `keepArc`
  // n'aurait alors que la liste WFCD, qui ignore les 5 Tektolyst → on les supprimerait à chaque
  // ré-enrich. Mieux vaut garder une arcane périmée qu'effacer des données utilisateur.
  if (arcaneCount && arcaneWikiOk) {
    tx(() => {
      const delArc = db.prepare('DELETE FROM arcane WHERE id=?');
      for (const r of db.prepare('SELECT id,unique_name FROM arcane').all()) {
        if (!keepArc.has(r.unique_name)) { delArc.run(r.id); arcanePurged++; }
      }
    });
    if (arcanePurged) console.log(`   ${arcanePurged} arcane(s) retirée(s) du catalogue (absentes de WFCD et du wiki)`);
  }

  // 2b-quinquies) RAILJACK — armements, composants, classement des mods Plexus (onglet Railjack).
  // Trois sources wiki, toutes indépendantes : un échec n'en bloque aucune autre, et une table
  // vide ne fait que priver le front de chiffres (repli silencieux, cf. src/railjack.mjs).
  //
  // rj_armament / rj_component sont reconstruites en DELETE+réinsertion (et non en UPSERT comme
  // mod/arcane) : aucun id n'est référencé par une donnée utilisateur — une config Railjack
  // désigne son armement par {model,house,mk}, jamais par id. Cf. CLAUDE.md « Enrich ».
  process.stdout.write('→ Railjack : armements (wiki Module:Weapons/data/railjack)... ');
  try {
    const luaparseRj = await loadLuaparse();
    if (!luaparseRj) throw new Error('luaparse absent');
    const data = await loadWikiModule(luaparseRj, 'Module:Weapons/data/railjack');
    const rows = rjArmamentRows(data, RJ_ARM_SLOTS, WIKI);
    if (!rows.length) throw new Error('aucune variante reconnue');
    tx(() => {
      db.exec('DELETE FROM rj_armament;');
      const ins = db.prepare(`INSERT INTO rj_armament(name,family,house,mk,arm_slot,image_name,wiki_url,stats)
        VALUES(@name,@family,@house,@mk,@arm_slot,@image_name,@wiki_url,@stats)`);
      for (const r of rows) ins.run(r);
    });
    console.log(`${rows.length} variantes`);
  } catch (e) {
    console.log(`ignoré (${e.message})`);
  }

  // Résolution du unique_name DE brut par variante (2026-09-07, demandé « importer les éléments
  // ajoutés au railjack via inventory.json ») : un armement ÉQUIPÉ dans un vrai dump d'inventaire
  // authentifié (CrewShips[0].Weapon.*) est identifié par son ItemType DE, jamais par le nom
  // affiché — `ExportRailjackWeapons.json` (warframe-public-export-plus, même dépôt déjà utilisé
  // pour Honoria/Sigils) porte ce unique_name en clé, résolu vers le texte affiché via
  // `dict.en.json` puis reparsé en {famille,maison,palier} (cf. resolveRjArmamentUniqueNames,
  // src/railjack-wiki.mjs). UPDATE par `name` (déjà UNIQUE) sur les lignes fraîchement
  // réinsérées ci-dessus, jamais un id à préserver ici (rj_armament n'a aucune donnée
  // utilisateur qui la référence par id, cf. commentaire de la table). Non bloquant : sans cette
  // passe, l'import Railjack ne peut simplement pas identifier CES armements précis (le reste de
  // l'enrich, et l'usage manuel de la console Railjack, restent inchangés).
  process.stdout.write('→ Railjack : unique_name DE des armements (warframe-public-export-plus)... ');
  try {
    const [rjExpRes, dictRes] = await Promise.all([
      fetch(PE_EXPORT_BASE + 'ExportRailjackWeapons.json', { signal: AbortSignal.timeout(20000) }),
      fetch(PE_EXPORT_BASE + 'dict.en.json', { signal: AbortSignal.timeout(20000) }),
    ]);
    if (!rjExpRes.ok || !dictRes.ok) throw new Error('HTTP non-200 sur un export');
    const [exportRj, dict] = await Promise.all([rjExpRes.json(), dictRes.json()]);
    const byKey = resolveRjArmamentUniqueNames(exportRj, dict);
    const updArm = db.prepare('UPDATE rj_armament SET unique_name=? WHERE family=? AND house=? AND mk=?');
    let resolved = 0;
    tx(() => {
      for (const [key, uniqueName] of byKey) {
        const [family, house, mk] = key.split('|');
        const res = updArm.run(uniqueName, family, house, mk);
        resolved += res.changes;
      }
    });
    console.log(`${resolved} variantes résolues`);
  } catch (e) {
    console.log(`ignoré (${e.message})`);
  }

  process.stdout.write('→ Railjack : composants (tables de tier du wiki)... ');
  try {
    const comps = [
      { key: 'reactor', page: 'Reactor' }, { key: 'engines', page: 'Engines' },
      { key: 'shield', page: 'Shield Array' }, { key: 'plating', page: 'Plating' },
    ];
    const rows = [];
    for (const c of comps) {
      const wt = await fetchWikitext(c.page);
      const tiers = parseComponentTiers(wt);
      const traits = parseComponentTraits(wt);
      for (const [key, stats] of tiers) {
        const [house, mk] = key.split('|');
        if (!RJ_HOUSES.includes(house)) continue;
        rows.push({
          comp_slot: c.key, house, mk, stats: JSON.stringify(stats),
          // Les traits uniques ne sont portés QUE par le Mk III (vérifié wiki) — et le Sigma n'en
          // a aucun. Les coller à tous les paliers serait faux.
          traits: JSON.stringify(mk === 'III' ? (traits.get(house) || []) : []),
        });
      }
    }
    if (!rows.length) throw new Error('aucune table lue');
    tx(() => {
      db.exec('DELETE FROM rj_component;');
      const ins = db.prepare(`INSERT INTO rj_component(comp_slot,house,mk,stats,traits)
        VALUES(@comp_slot,@house,@mk,@stats,@traits)`);
      for (const r of rows) ins.run(r);
    });
    console.log(`${rows.length} lignes`);
  } catch (e) {
    console.log(`ignoré (${e.message})`);
  }

  process.stdout.write('→ Railjack : classement des mods Plexus (wiki Plexus Mods)... ');
  try {
    const map = parsePlexusMods(await fetchWikitext('Plexus Mods'));
    if (!map.size) throw new Error('page vide');
    let tagged = 0;
    tx(() => {
      db.exec('UPDATE mod SET plexus_type=NULL, plexus_group=NULL;');
      const upd = db.prepare("UPDATE mod SET plexus_type=?, plexus_group=? WHERE type='Plexus Mod' AND name=? COLLATE NOCASE");
      for (const [name, v] of map) tagged += upd.run(v.type, v.group, name).changes;
    });
    console.log(`${tagged} mods classés`);
  } catch (e) {
    console.log(`ignoré (${e.message})`);
  }

  // 2b-quater-ter-bis) COÛTS EN STANDING des offres de syndicat (onglet Syndicates → plat/rep).
  // Source PRIMAIRE = données réelles du client DE (ExportSyndicates/ExportVendors via browse.wf,
  // appariées par unique_name — cf. fetchExportSyndicateOfferings) ; le scrape wiki (SynOfferBox,
  // apparié par nom NOCASE) ne comble que les trous de l'export. Doit tourner APRÈS l'import des
  // mods et arcanes. Non bloquant : standing_cost reste NULL sur échec (p/rep masqué).
  process.stdout.write('→ Coûts en standing + liste-blanche des offres de syndicat (export + wiki)... ');
  try {
    const [exp, { costs, offered }] = await Promise.all([fetchExportSyndicateOfferings(), fetchSyndicateOfferings()]);
    const updModCostUn = db.prepare('UPDATE mod SET standing_cost=? WHERE unique_name=?');
    const updArcCostUn = db.prepare('UPDATE arcane SET standing_cost=? WHERE unique_name=?');
    // Repli wiki : SEULEMENT là où l'export n'a rien posé (`AND standing_cost IS NULL`).
    const updModCost = db.prepare('UPDATE mod SET standing_cost=? WHERE name=? COLLATE NOCASE AND standing_cost IS NULL');
    const updArcCost = db.prepare('UPDATE arcane SET standing_cost=? WHERE name=? COLLATE NOCASE AND standing_cost IS NULL');
    let applied = 0, fromExport = 0;
    tx(() => {
      db.exec('UPDATE mod SET standing_cost=NULL; UPDATE arcane SET standing_cost=NULL;');
      for (const [un, cost] of exp.costs) {
        const r1 = updModCostUn.run(cost, un);
        const r2 = updArcCostUn.run(cost, un);
        if (r1.changes || r2.changes) { applied++; fromExport++; }
      }
      for (const [name, cost] of costs) {
        const r1 = updModCost.run(cost, name);
        const r2 = updArcCost.run(cost, name);
        if (r1.changes || r2.changes) applied++;
      }
    });
    // Liste-blanche « réellement vendu » → meta (JSON de noms normalisés, même normalisation que
    // normName de src/syndicates.mjs). UNION : noms résolus depuis les unique_names de l'export
    // (via le catalogue frais) + noms du scrape wiki. Le front/route s'en sert pour écarter le
    // bruit de drop WFCD (mod générique/precept sans offre réelle, ex. Hunt/Ghost/Flow).
    // Stockée seulement si non vide (sinon on laisserait un filtre qui masque TOUT).
    const nameOf = db.prepare('SELECT name FROM mod WHERE unique_name=? UNION SELECT name FROM arcane WHERE unique_name=?');
    for (const un of exp.offered) {
      const row = nameOf.get(un, un);
      if (row?.name) offered.add(row.name.replace(/[\s_]+/g, ' ').trim().toLowerCase());
    }
    if (offered.size) setMeta('syndicate_offered_names', JSON.stringify([...offered]));
    console.log(`${applied} coûts appariés (${fromExport} via export) · ${offered.size} noms en liste-blanche`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-quater) RESSOURCES de craft (onglet Acquisition → « où farmer »). Catalogue
  // communautaire WFCD (Resources.json = catégorie Resources : Resource/Gem/Plant),
  // reconstruit à chaque run (aucune donnée user liée). drops normalisés (mêmes champs que
  // arcane/mod). description = prose WFCD (flavor + ligne « Location: … » quand aucun drop
  // structuré : vendeur, mission, event) → sert le dossier des ressources sans table de drop.
  // DEUX sources : Resources.json (Gems/Plants + ressources 1999…) ET Misc.json filtré
  // `type==='Resource'` — les ressources de craft CLASSIQUES (Orokin Cell, Alloy Plate,
  // Neural Sensors, Salvage…) vivent dans Misc, PAS Resources. Misc contient aussi du bruit
  // interne (bundles d'Endo/fusion, caches d'avionics, jetons) → écarté par `RESOURCE_JUNK`.
  // Dédup par NOM (Salvage/Kuva/Polymer Bundle apparaissent plusieurs fois avec des uniqueName
  // distincts) : on garde l'entrée la mieux dotée (drops > description).
  process.stdout.write('→ Ressources (WFCD Resources.json + Misc)... ');
  let resourceCount = 0;
  try {
    const RESOURCE_JUNK = /fusion|avionics|jackpot|endotier|endocommon|endouncommon|modfuser|crewship|token/i;
    const [resJson, miscJson] = await Promise.all([
      fetch(`${WFCD_ITEMS}/Resources.json`).then((r) => r.ok ? r.json() : []),
      fetch(`${WFCD_ITEMS}/Misc.json`).then((r) => r.ok ? r.json() : []),
    ]);
    const raw = [
      ...resJson,
      ...miscJson.filter((x) => x.type === 'Resource' && !RESOURCE_JUNK.test(x.name || '')),
    ];
    // Fusion par nom : meilleure entrée = plus de drops, sinon description la plus longue.
    const byName = new Map();
    for (const r of raw) {
      if (!r.uniqueName || !r.name) continue;
      const name = cleanName(r.name);
      const score = (Array.isArray(r.drops) ? r.drops.length * 1000 : 0) + (r.description ? String(r.description).length : 0);
      const prev = byName.get(name);
      if (!prev || score > prev.score) byName.set(name, { r, name, score });
    }
    const insRes = db.prepare(`
      INSERT OR IGNORE INTO resource (unique_name,name,type,image_name,wiki_url,description,drops)
      VALUES (@unique_name,@name,@type,@image_name,@wiki_url,@description,@drops)`);
    tx(() => {
      db.exec('DELETE FROM resource;');
      for (const { r, name } of byName.values()) {
        const desc = r.description ? stripDeTags(String(r.description).replace(/\\n/g, '\n')).trim() : null;
        const drops = normalizeDrops(r.drops || []);
        insRes.run({
          unique_name: r.uniqueName,
          name,
          type: r.type || null,
          image_name: r.imageName || null,
          wiki_url: r.wikiaUrl || null,
          description: desc || null,
          drops: drops.length ? JSON.stringify(drops) : null,
        });
        resourceCount++;
      }
    });
    console.log(`${resourceCount} ressources importées`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-bis) FARMING LOCATIONS (lieux de farm CURÉS) pour les ressources — section « Where
  // to farm », distincte de la « Drop table » (drops WFCD, souvent TROMPEURS : « Resource Caches »
  // rotation C là où le vrai farm est ailleurs — Tellurium = Archwing/Railjack). Source de DONNÉES
  // du wiki (pas de scraping HTML) : liste de nœuds curés = args {{MissionTable|…}} du wikitext,
  // résolus planète/type/niveau via « Module:Missions/data » (table Lua autoritaire, `action=raw`).
  // Voir src/wiki-farm.mjs (PUR testé). Rempli dans resource.farm_locations ; `drops` reste WFCD.
  process.stdout.write('→ Farming Locations wiki (Module:Missions/data)... ');
  let farmCount = 0;
  try {
    const lua = await (await fetch(`${WIKI}/Module:Missions/data?action=raw`)).text();
    const missionsMap = parseMissionsData(lua);
    if (!missionsMap.size) throw new Error('Module:Missions/data vide');
    const rows = db.prepare('SELECT id, name FROM resource').all();
    const updFarm = db.prepare('UPDATE resource SET farm_locations=? WHERE id=?');
    const wts = await fetchWikitextBatch(rows.map((r) => r.name)); // page wiki = nom de la ressource
    for (const row of rows) {
      const wt = wts.get(row.name);
      if (!wt) continue;
      const farm = farmLocationsFromWiki(wt, missionsMap);
      if (farm.length) { updFarm.run(JSON.stringify(farm), row.id); farmCount++; }
    }
    console.log(`${farmCount} ressources avec lieux curés (sur ${missionsMap.size} nœuds)`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-quinquies) COSMÉTIQUES (onglet Acquisition → Cosmetics). Seule source structurée
  // pour les skins/attachements de Warframe et les tenues/visages/accessoires d'Operator/Drifter :
  // les 13 sous-modules `Module:Cosmetics/data/<clé>` du wiki (ni WFCD ni l'export DE ne les
  // modélisent — Skins.json de WFCD mélange skins/emblems/glyphs/ship deco sans discriminant
  // fiable, vérifié). Portée strictement « corps de Warframe/Operator/Drifter » — cf. src/
  // cosmetics.mjs pour le détail des exclusions (armes, compagnons, véhicules, Landing Craft…).
  // Moyen d'obtention à 2 paliers de fidélité, chacun non bloquant :
  //   1. tableau « Acquisition » des 3 pages hub qui EN ONT un par objet (Ephemera/Syandana/
  //      Signa — vérifié, contrairement à Emblems/Armor (Cosmetic)/Operator-Drifter Customization
  //      dont les tableaux ne portent pas cette colonne par objet) ;
  //   2. page wiki individuelle de chaque skin/casque (les 2 plus grosses catégories, ~1100
  //      objets, confirmées avoir leur propre article — contrairement aux pièces d'armure/
  //      vêtements Operator qui redirigent vers une page hub sans tableau par-objet).
  // Le reste (armor/emblem/voidshell/auxiliary/operator_*) se contente du classifieur par
  // mots-clés sur la description (zéro requête de plus) → 'other' si rien ne matche : honnête,
  // pas deviné (cf. classifyCosmeticAcquisition). Sigil (2026-08-31, demandé « et pour les
  // sigils ? ») : source à part, `Module:Sigils/data` (hors du chemin `Module:Cosmetics/data/*`,
  // agrégée par le wiki dans la même table — trou trouvé en lisant le Lua source du compilateur) ;
  // son ancre de `Link` (« Ostron », « Baro Ki'Teer Sigils »…) sert directement de texte
  // d'acquisition, plus fiable qu'un mot-clé de flavor text.
  process.stdout.write('→ Cosmétiques (Module:Cosmetics/data)... ');
  let cosmeticCount = 0;
  try {
    const warframeItems = db.prepare("SELECT name, unique_name FROM item WHERE category='Warframe'").all();
    const codenameMap = buildFrameCodenameMap(warframeItems);
    // `fetchLuaAt` (module-level, partagée avec le bloc Honoria) prend un chemin de PAGE complet
    // (pas juste un sous-module) : Sigils vit à `Module:Sigils/data`, un chemin DIFFÉRENT de
    // `Module:Cosmetics/data/<clé>` (cf. commentaire de tête de src/cosmetics.mjs) — `fetchLua`
    // reste le raccourci local pour le cas courant.
    const fetchLua = (mod) => fetchLuaAt(`Module:Cosmetics/data/${mod}`);
    const allRecords = [];
    for (const k of COSMETIC_KINDS) {
      // Sigil = cas spécial (module hors du chemin `Module:Cosmetics/data/*`, forme sans
      // `InternalName` → parseur dédié `parseSigilsLua`, cf. src/cosmetics.mjs).
      const records = k.key === 'sigil'
        ? parseSigilsLua(await fetchLuaAt('Module:Sigils/data'))
        : parseCosmeticsLua(await fetchLua(k.module), k.slotField);
      for (const r of records) {
        allRecords.push({ kind: k.key, group: k.group, frameScoped: !!k.frameScoped, ...r });
      }
    }
    if (!allRecords.length) throw new Error('aucun enregistrement (wiki indisponible ?)');

    const hubWts = await fetchWikitextBatch(['Ephemera', 'Syandana', 'Signa']);
    const acqByHub = new Map();
    for (const wt of hubWts.values()) {
      if (!wt) continue;
      for (const [name, text] of parseCosmeticAcquisitionTable(wt)) acqByHub.set(name, text);
    }

    const perPageKinds = new Set(['warframe_skin', 'warframe_helmet']);
    const perPageTitles = allRecords.filter((r) => perPageKinds.has(r.kind)).map((r) => r.link);
    const perPageWts = await fetchWikitextBatch(perPageTitles);

    // UPSERT par `unique_name`, JAMAIS `DELETE FROM cosmetic;` + réinsertion (2026-08-30, même
    // règle que mod/arcane — cf. commentaire de la table `cosmetic` dans src/db.mjs) : depuis
    // l'ajout de la possession par utilisateur (`user_cosmetic.cosmetic_id`), un DELETE
    // réattribuerait les rowids et viderait silencieusement la collection de tous les joueurs à
    // chaque ré-import. Diff en JS pour la purge (pas `NOT IN (...)` : ~2786 paramètres
    // dépasseraient la limite SQLite de 999), même patron que mod/arcane.
    const insCos = db.prepare(`
      INSERT INTO cosmetic
        (unique_name,name,kind,slot,target,acquisition_method,acquisition_note,description,image_name,wiki_url,introduced)
      VALUES (@unique_name,@name,@kind,@slot,@target,@acquisition_method,@acquisition_note,@description,@image_name,@wiki_url,@introduced)
      ON CONFLICT(unique_name) DO UPDATE SET
        name=excluded.name, kind=excluded.kind, slot=excluded.slot, target=excluded.target,
        acquisition_method=excluded.acquisition_method, acquisition_note=excluded.acquisition_note,
        description=excluded.description, image_name=excluded.image_name, wiki_url=excluded.wiki_url,
        introduced=excluded.introduced`);
    // **Bug réel corrigé (2026-09-22, signalé « je réimporte, mes sigils déjà validés reviennent en
    // new, et ceux que j'avais déjà ne sont plus possédés »)** : `parseSigilsLua` ne connaît QUE le
    // chemin `/Lotus/Synthetic/Sigil/<clé>` synthétique — il ignore totalement qu'un enrich
    // PRÉCÉDENT a pu déjà résoudre ce même sigil vers son VRAI unique_name DE (bloc "RÉSOLUTION DU
    // VRAI unique_name" plus bas, qui fait un `UPDATE ... SET unique_name=?` PAR ID une fois
    // résolu). Sans ce correctif, `insCos.run` upsertait donc CHAQUE enrich sur la clé synthétique
    // fraîche (`ON CONFLICT(unique_name)` ne matchait JAMAIS la ligne déjà résolue, unique_name
    // différent) → une ligne DUPLIQUÉE naissait, non résolue, tandis que `keepCos` ne contenait QUE
    // des clés synthétiques : la purge qui suit supprimait alors la VRAIE ligne résolue (son
    // unique_name n'étant dans `keepCos` d'AUCUNE façon) — `ON DELETE CASCADE` de `user_cosmetic`
    // effaçait alors SILENCIEUSEMENT toute possession de Sigil déjà cochée par un joueur, à CHAQUE
    // ré-enrich (reproductible à 100%, quel que soit ce qui a déclenché ce ré-enrich). La ligne
    // dupliquée se faisait ensuite re-résoudre par le bloc suivant (l'ancienne étant supprimée, plus
    // de conflit d'UNIQUE) → le catalogue avait l'air normal (unique_name réel, pas de doublon
    // visible), mais l'id avait changé entretemps et l'ancienne possession était perdue pour de bon.
    // Même bug, MÊME mécanisme, sur `honorific` (bloc HONORIA juste après) — `unique_name` y est
    // TOUJOURS régénéré en synthétique à chaque enrich, sans jamais consulter la ligne déjà résolue.
    // Fix (Sigils ET Honoria) : avant de (ré)générer le catalogue, on relit les lignes déjà résolues
    // (unique_name RÉEL, PAS `/Lotus/Synthetic/…`) et on les indexe par nom normalisé (même fonction
    // `normalizeFlavourText` que la résolution elle-même, donc aucun nouveau risque de faux match) —
    // si le nom d'un enregistrement fraîchement parsé matche une ligne déjà résolue, on RÉUTILISE
    // son unique_name réel comme clé d'upsert au lieu du synthétique fraîchement calculé : la ligne
    // EXISTANTE est mise à jour en place (id et possession intacts), `keepCos` contient la bonne
    // clé, la purge ne la supprime plus, et le bloc de résolution suivant la saute (déjà résolue).
    const resolvedSigilUn = new Map();
    for (const row of db.prepare("SELECT unique_name, name FROM cosmetic WHERE kind='sigil' AND unique_name NOT LIKE '/Lotus/Synthetic/%'").all()) {
      resolvedSigilUn.set(normalizeFlavourText(row.name), row.unique_name);
    }
    // Garde-fou de plausibilité PAR KIND (même famille que le fix Honoria ci-dessous) : si UN SEUL
    // sous-module (ex. Module:Sigils/data) échoue son fetch même après les 3 tentatives de
    // `fetchLuaAt` (repli silencieux en chaîne vide → `parseSigilsLua('')`/`parseCosmeticsLua('')`
    // → 0 enregistrement pour CE kind précis), le garde-fou global `!allRecords.length` ne voit rien
    // passer (les ~34 AUTRES kinds réussissent, `allRecords` reste énorme) — la purge PARTAGÉE (un
    // seul `keepCos` pour tous les kinds à la fois) supprimerait alors la TOTALITÉ des lignes de ce
    // seul kind, `ON DELETE CASCADE` emportant la possession de chaque joueur pour lui. `protectedKinds`
    // liste les kinds dont le haul frais tombe sous la moitié de ce qui est déjà en base (plancher 5,
    // pour ne jamais bloquer un kind minuscule/tout juste ajouté) — la purge les ignore CE TOUR, un
    // prochain enrich réussi les rattrapera normalement (rien à réparer manuellement).
    const existingCosByKind = new Map();
    for (const row of db.prepare('SELECT kind, COUNT(*) n FROM cosmetic GROUP BY kind').all()) existingCosByKind.set(row.kind, row.n);
    const freshCosByKind = new Map();
    for (const r of allRecords) freshCosByKind.set(r.kind, (freshCosByKind.get(r.kind) || 0) + 1);
    const protectedKinds = new Set();
    for (const [kind, existingN] of existingCosByKind) {
      if ((freshCosByKind.get(kind) || 0) < Math.max(5, existingN * 0.5)) protectedKinds.add(kind);
    }
    if (protectedKinds.size) console.log(`\n  ⚠ kinds protégés de la purge ce tour (fetch dégradé suspecté) : ${[...protectedKinds].join(', ')}`);
    let cosPurged = 0;
    tx(() => {
      const keepCos = new Set();
      for (const r of allRecords) {
        // 'universal' (« équipable sur n'importe quelle Warframe ») ne veut dire quelque chose QUE
        // pour le groupe warframe (armor/syandana/ephemera/emblem/signa) — un skin d'arme ou une
        // livrée de véhicule n'a pas de « Warframe cible », lui poser 'universal' afficherait un
        // tag « Any Warframe » trompeur. `petSpeciesTarget` couvre les 2 seuls sous-modules
        // multi-espèces (gene_masking_kit/fur_pattern, cf. commentaire de la fonction) ; les autres
        // nouveaux kinds (arme/véhicule/autre) restent sans cible (null, repli honnête).
        let target;
        if (r.frameScoped) target = frameFromInternalName(r.internalName, codenameMap);
        else if (r.group === 'operator') target = operatorTarget(r.name, r.internalName, r.description);
        else if (r.group === 'warframe') target = 'universal';
        else if (r.kind === 'gene_masking_kit' || r.kind === 'fur_pattern') target = petSpeciesTarget(r.internalName);
        else target = null;
        let acquisitionText = acqByHub.get(normalizeCosmeticName(r.name)) || null;
        if (!acquisitionText && perPageKinds.has(r.kind)) {
          const wt = perPageWts.get(r.link);
          // `{{PAGENAME}}` (courant sur les pages de skin, ex. Excalibur Proto-Armor Skin) sort de
          // `cleanWikitext` en mot nu « PAGENAME » (règle générique {{tpl}}→tpl, sans résolution de
          // variable magique — comportement PARTAGÉ, pas retouché ici pour ne rien risquer sur les
          // autres domaines) : on connaît le vrai nom ici, autant le réinjecter.
          if (wt) acquisitionText = acqNoteFromWikitext(wt)?.replace(/\bPAGENAME\b/g, r.name) ?? null;
        }
        // Sigil : pas de page individuelle ni de tableau hub par-objet — `anchor` (ancre de
        // section du `Link` d'origine, ex. « Ostron », « Baro Ki'Teer Sigils ») EST le texte
        // d'acquisition, posé par `parseSigilsLua` (cf. src/cosmetics.mjs).
        if (!acquisitionText && r.kind === 'sigil' && r.anchor) acquisitionText = r.anchor;
        const method = classifyCosmeticAcquisition({
          name: r.name, description: r.description, acquisitionText, isTennogen: r.isTennogen,
        });
        const uniqueName = (r.kind === 'sigil' && resolvedSigilUn.get(normalizeFlavourText(r.name))) || r.internalName;
        keepCos.add(uniqueName);
        insCos.run({
          unique_name: uniqueName,
          name: r.name,
          kind: r.kind,
          slot: r.slot || null,
          target: target || null,
          acquisition_method: method,
          acquisition_note: acquisitionText ? capNote(acquisitionText, 400) : null,
          description: r.description || null,
          image_name: r.image || null,
          wiki_url: r.link || null,
          introduced: r.introduced || null,
        });
        cosmeticCount++;
      }
      // Purge ciblée : cosmétiques disparus du sous-module wiki depuis le dernier enrich. Ne
      // supprime QUE ces lignes — les autres gardent leur rowid (donc `user_cosmetic`). `kind`
      // consulté contre `protectedKinds` (cf. garde-fou ci-dessus) : un kind dont le fetch a
      // manifestement échoué ce tour n'est jamais purgé, même si aucune de ses lignes n'apparaît
      // dans `keepCos`.
      const delCos = db.prepare('DELETE FROM cosmetic WHERE id=?');
      for (const r of db.prepare('SELECT id,unique_name,kind FROM cosmetic').all()) {
        if (!keepCos.has(r.unique_name) && !protectedKinds.has(r.kind)) { delCos.run(r.id); cosPurged++; }
      }
    });
    console.log(`${cosmeticCount} cosmétiques importés${cosPurged ? `, ${cosPurged} retirés du catalogue` : ''}`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-sexies) GLYPHS (onglet Acquisition → Glyphs & Honoria, 2026-08-31, demandé « un
  // onglet à côté de cosmetics avec les glyphs et les honoria »). Source WFCD Glyphs.json — seul
  // export structuré des glyphs (ni l'export DE ni le wiki n'en ont un tableau complet). Même
  // filtre que le picker d'avatar de profil (`GLYPH_ORDER`, src/glyphs.mjs, SOURCE UNIQUE) : écarte
  // les ~480 glyphs de partenaires Twitch. UPSERT par `unique_name` (JAMAIS DELETE+réinsertion,
  // référencé par `user_glyph` — même règle que mod/arcane/cosmetic).
  process.stdout.write('→ Glyphs (WFCD Glyphs.json)... ');
  let glyphCount = 0;
  try {
    const all = await (await fetch('https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/Glyphs.json', { signal: AbortSignal.timeout(15000) })).json();
    const records = parseGlyphsWfcd(all);
    if (!records.length) throw new Error('aucun glyph (wiki/CDN indisponible ?)');
    const insGlyph = db.prepare(`
      INSERT INTO glyph (unique_name,name,category,image_name) VALUES (@unique_name,@name,@category,@image_name)
      ON CONFLICT(unique_name) DO UPDATE SET name=excluded.name, category=excluded.category, image_name=excluded.image_name`);
    let glyphPurged = 0;
    tx(() => {
      const keep = new Set();
      for (const r of records) { insGlyph.run(r); keep.add(r.unique_name); glyphCount++; }
      const del = db.prepare('DELETE FROM glyph WHERE id=?');
      for (const r of db.prepare('SELECT id,unique_name FROM glyph').all()) {
        if (!keep.has(r.unique_name)) { del.run(r.id); glyphPurged++; }
      }
    });
    console.log(`${glyphCount} glyphs importés${glyphPurged ? `, ${glyphPurged} retirés du catalogue` : ''}`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-septies) HONORIA (onglet Acquisition → Glyphs & Honoria). Seule source structurée :
  // la page wiki `Honoria` elle-même (pas de module Lua dédié, vérifié — cf. src/honoria.mjs).
  // `unique_name` SYNTHÉTIQUE (aucun identifiant DE, un titre n'est pas un item catalogué) dérivé
  // du nom — même convention que Beast Claws/Tektolyst/Sigil. UPSERT par `unique_name` (référencé
  // par `user_honorific`).
  process.stdout.write('→ Honoria (wiki Module:Honorias/data)... ');
  let honorificCount = 0;
  try {
    // **Réécrit en entier (2026-09-22, signalé « il n'y a toujours que 5 honoria disponibles »,
    // après un 1er correctif retry+garde-fou qui protégeait déjà contre une nouvelle perte mais ne
    // pouvait pas restaurer le catalogue)** : la page `Honoria` (`?action=raw`) a changé de forme —
    // ses tableaux sont désormais rendus par `{{#invoke:Honorias|buildHonoriaTable}}`, invisibles
    // dans le wikitexte brut. L'ancien parseur (`parseHonoriaWiki`, regex sur des lignes `|- | X ||
    // Y || Z`) ne matchait donc plus RIEN — 0 ligne, systématiquement, MÊME avec un fetch HTTP 200
    // parfaitement valide (confirmé en debug : ce n'était jamais un problème réseau — le garde-fou
    // de plausibilité empêchait bien la purge sur ce 0, d'où le catalogue restant figé à 5 au lieu
    // de tomber à 0, mais rien ne pouvait le regonfler). Vraie source : `Module:Honorias/data`, le
    // module Lua que `buildHonoriaTable` consulte réellement — structuré, stable, et portant en
    // prime le VRAI `InternalName` DE pour CHAQUE entrée (200/200 vérifiées), ce que l'ancien
    // pipeline (scrape + résolution séparée via `de-flavour-resolve.mjs`) ne couvrait qu'à 87%
    // (173/199) : `parseHonoriaLua` (src/honoria.mjs) remplace `parseHonoriaWiki`, plus aucun
    // unique_name SYNTHÉTIQUE ni 2ᵉ passe de résolution nécessaires pour Honoria (Sigils continue
    // d'en avoir besoin, ce module n'a pas d'InternalName — cf. le bloc « Résolution unique_name
    // réel » plus bas, désormais Sigils seul). Garde-fou de plausibilité GARDÉ (toujours utile
    // contre un vrai fetch dégradé/page vidée) + retry via `fetchLuaAt` (partagée, cf. son
    // commentaire) — un fetch qui échoue réellement laisse la table honorific INTOUCHÉE plutôt que
    // de la purger sur la foi d'un fragment.
    const existingHonCount = db.prepare('SELECT COUNT(*) n FROM honorific').get().n;
    const records = parseHonoriaLua(await fetchLuaAt('Module:Honorias/data'));
    if (records.length < Math.max(50, existingHonCount * 0.5)) {
      throw new Error(`fetch dégradé (${records.length} entrées contre ${existingHonCount} en base — page wiki vide/tronquée/rate-limitée ?)`);
    }
    const insHon = db.prepare(`
      INSERT INTO honorific (unique_name,name,position,category,requirement)
      VALUES (@unique_name,@name,@position,@category,@requirement)
      ON CONFLICT(unique_name) DO UPDATE SET
        name=excluded.name, position=excluded.position, category=excluded.category, requirement=excluded.requirement`);
    let honPurged = 0;
    tx(() => {
      const keep = new Set();
      for (const rec of records) {
        insHon.run(rec);
        keep.add(rec.unique_name);
        honorificCount++;
      }
      const del = db.prepare('DELETE FROM honorific WHERE id=?');
      for (const row of db.prepare('SELECT id,unique_name FROM honorific').all()) {
        if (!keep.has(row.unique_name)) { del.run(row.id); honPurged++; }
      }
    });
    console.log(`${honorificCount} honorifics importés${honPurged ? `, ${honPurged} retirés du catalogue` : ''}`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-septies-bis) TRAITS/PASSIFS D'ARME (2026-09-05, demandé « les traits passifs
  // exclusifs aux armes sont-ils pris en compte ? ») : UPDATE par nom sur les items DÉJÀ upsertés
  // ci-dessus (jamais un DELETE/UPSERT séparé — `weapon_passive` est une colonne supplémentaire sur
  // `item`, pas un catalogue à part). Un seul fetch couvre TOUTES les armes (page wiki agrégée).
  // Match par nom EXACT puis, à défaut, insensible à la casse (« MK1-Strun » catalogue vs
  // « Mk1-Strun » wiki — 1 seul écart réel observé) : jamais un matching flou au-delà de la casse
  // (2 autres noms du wiki, « Sun & Moon »/« Lizzie », n'ont AUCUN équivalent catalogue — repli
  // silencieux, honnête, pas une supposition de correspondance).
  process.stdout.write('→ Traits/passifs d\'arme (wiki Weapons/Passives)... ');
  try {
    const r = await fetch(`${WIKI}/Weapons/Passives?action=raw`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const wt = await r.text();
    const parsed = parseWeaponPassivesWiki(wt);
    if (!parsed.size) throw new Error('aucun passif (page wiki vide/changée ?)');
    const itemByName = new Map(db.prepare('SELECT id,name FROM item').all().map((row) => [row.name, row]));
    const itemByNameLower = new Map(db.prepare('SELECT id,name FROM item').all().map((row) => [row.name.toLowerCase(), row]));
    const setPassive = db.prepare('UPDATE item SET weapon_passive=? WHERE id=?');
    let passiveCount = 0, passiveUnmatched = 0;
    tx(() => {
      for (const [name, passives] of parsed) {
        const it = itemByName.get(name) || itemByNameLower.get(name.toLowerCase());
        if (!it) { passiveUnmatched++; continue; }
        setPassive.run(JSON.stringify(passives), it.id);
        passiveCount++;
      }
    });
    console.log(`${passiveCount}/${parsed.size} armes mises à jour${passiveUnmatched ? ` (${passiveUnmatched} sans équivalent catalogue)` : ''}`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-septies-ter) PASSIF INNÉ DE WARFRAME (2026-09-05, 2ᵉ moitié de la demande ci-dessus,
  // « les traits passifs exclusifs aux armes/Warframes sont-ils pris en compte ? ») : contrairement
  // aux armes (1 page agrège tout), AUCUNE page n'agrège les Warframes — chaque frame a sa propre
  // page `<Frame>/Abilities` (souvent une simple TRANSCLUSION vers `<Frame>/Abilities/Passive`,
  // cf. src/warframe-passives.mjs pour le détail complet) → 2 fetches BATCHÉS (`fetchWikitextBatch`
  // déjà utilisé ailleurs dans ce script) : 1er batch sur `<Page>/Abilities` de chaque base_name
  // Warframe DISTINCT du catalogue (Prime/Umbra/variantes partagent déjà le même `base_name`, sauf
  // Excalibur Umbra — VRAI base_name séparé qui partage la PAGE wiki d'Excalibur via
  // `WARFRAME_PASSIVE_ALIAS`, cf. module), 2ᵉ batch sur les sous-pages `/Abilities/Passive`
  // réellement transcluses (connu seulement après le 1er batch). UPDATE par `base_name` (toutes
  // les variantes — vanilla/Prime — reçoivent le MÊME passif inné, propriété du kit pas du skin).
  process.stdout.write('→ Passif inné de Warframe (wiki <Frame>/Abilities)... ');
  try {
    const baseNames = db.prepare("SELECT DISTINCT base_name FROM item WHERE category='Warframe'").all().map((r) => r.base_name);
    if (!baseNames.length) throw new Error('aucune Warframe au catalogue');
    const pageOf = new Map(baseNames.map((n) => [n, warframePassivePage(n)]));
    const pages = [...new Set(pageOf.values())];
    const abilitiesWt = await fetchWikitextBatch(pages.map((p) => `${p}/Abilities`));
    const subTargets = new Map(); // page → nom de sous-page à fetcher
    for (const p of pages) {
      const section = extractPassiveSection(abilitiesWt.get(`${p}/Abilities`));
      const target = passiveTranscludeTarget(section);
      if (target) subTargets.set(p, target);
    }
    const subWt = subTargets.size ? await fetchWikitextBatch([...subTargets.values()]) : new Map();
    const setPassive = db.prepare("UPDATE item SET warframe_passive=? WHERE category='Warframe' AND base_name=?");
    let passiveCount = 0, emptyCount = 0;
    tx(() => {
      for (const baseName of baseNames) {
        const page = pageOf.get(baseName);
        const entries = resolveWarframePassive(baseName, abilitiesWt.get(`${page}/Abilities`), subTargets.has(page) ? subWt.get(subTargets.get(page)) : null);
        if (!entries.length) { emptyCount++; continue; }
        setPassive.run(JSON.stringify(entries), baseName);
        passiveCount++;
      }
    });
    console.log(`${passiveCount}/${baseNames.length} frames mises à jour${emptyCount ? ` (${emptyCount} sans passif résolu)` : ''}`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-quater-octies) RÉSOLUTION DU VRAI unique_name DE (Sigils SEUL — 2026-08-31, demandé
  // « sigils/glyphs/honoria récupérables via inventory.json ? »). `cosmetic.kind='sigil'` est créé
  // dans le bloc Cosmetics avec un unique_name SYNTHÉTIQUE (`Module:Sigils/data` n'a pas
  // d'InternalName côté wiki). Un dump d'inventaire authentifié complet (WarframeAPIHelper)
  // référence ces objets par leur VRAI chemin DE (`WeaponSkins[].ItemType`) — sans ce chemin, aucun
  // import possible (`collectOwnedCosmeticNames` matche par unique_name EXACT). `ExportCustoms.json`
  // (warframe-public-export-plus, même dépôt déjà utilisé pour les offres de syndicat ci-dessus)
  // porte CE VRAI unique_name en clé, avec un champ pointant vers `dict.en.json` pour le texte
  // affiché — seule clé commune fiable avec notre catalogue issu du wiki (cf.
  // src/de-flavour-resolve.mjs pour le détail). **UPDATE par id, JAMAIS un ré-UPSERT sous une
  // nouvelle clé** : `cosmetic.id` est référencé par `user_cosmetic` (FK CASCADE) — changer la
  // valeur de `unique_name` sur la ligne EXISTANTE préserve l'id et donc toute possession déjà
  // cochée ; un DELETE+INSERT sous le nouveau unique_name créerait une ligne neuve et orphelinerait
  // silencieusement la possession de tout joueur l'ayant déjà cochée. Couverture partielle honnête
  // (repli sur le synthétique déjà en place si aucun texte ne matche — un Sigil n'expose pas sa
  // page individuelle sur le wiki) : mesuré ~97% du catalogue (2026-08-31, sur l'export du jour).
  // **Honoria retiré d'ici (2026-09-22)** : `parseHonoriaLua` (cf. bloc Honoria plus haut) obtient
  // désormais le VRAI unique_name DIRECTEMENT depuis `Module:Honorias/data` (`InternalName`,
  // 200/200 entrées) — plus besoin de cette résolution séparée ni de son repli à 87%, ce bloc ne
  // touche donc plus que `cosmetic`.
  process.stdout.write('→ Résolution unique_name réel (Sigils, warframe-public-export-plus)... ');
  try {
    const [customsRes, dictRes] = await Promise.all([
      fetch(PE_EXPORT_BASE + 'ExportCustoms.json', { signal: AbortSignal.timeout(20000) }),
      fetch(PE_EXPORT_BASE + 'dict.en.json', { signal: AbortSignal.timeout(20000) }),
    ]);
    if (!customsRes.ok || !dictRes.ok) throw new Error('HTTP non-200 sur un export');
    const [exportCustoms, dict] = await Promise.all([customsRes.json(), dictRes.json()]);
    const sigMap = resolveSigilRealNames(exportCustoms, dict);

    let sigResolved = 0;
    const updCos = db.prepare('UPDATE cosmetic SET unique_name=? WHERE id=?');
    tx(() => {
      for (const row of db.prepare("SELECT id, unique_name, name FROM cosmetic WHERE kind='sigil'").all()) {
        if (!row.unique_name.startsWith('/Lotus/Synthetic/')) continue;
        const real = sigMap.get(normalizeFlavourText(row.name));
        if (real && real !== row.unique_name) { updCos.run(real, row.id); sigResolved++; }
      }
    });
    console.log(`${sigResolved} Sigils résolus vers leur unique_name réel`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant — le catalogue garde son id synthétique
  }

  // 2b-quater-ter) CARTE DE DUVIRI (onglet Duviri). La page `Map:Duviri` du wiki est la page de
  // DONNÉES de son extension de cartes interactives : `?action=raw` renvoie du JSON (image de
  // fond, bornes, catégories, ~470 marqueurs x/y avec prose et captures d'indice). C'est la SEULE
  // source structurée de la géographie de Duviri — ni l'export DE ni WFCD ne décrivent un open
  // world, et il n'existe aucun `Module:Duviri*` Lua (vérifié). Normalisée par src/duviri-map.mjs
  // (PUR testé) puis stockée telle quelle dans meta (catalogue pur, aucun id référencé côté user :
  // le suivi de collection s'ancre sur la clé texte `<categorie>:<id>` du marqueur).
  process.stdout.write('→ Carte de Duviri (wiki Map:Duviri)... ');
  try {
    const r = await fetch(`${WIKI}/Map:Duviri?action=raw`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const map = parseDuviriMap(await r.text());
    if (!map.markers.length) throw new Error('aucun marqueur');
    setMeta('duviri_map', JSON.stringify(map));
    console.log(`${map.markers.length} marqueurs · ${map.categories.length} catégories · ${map.collectibleTotal} à collecter`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant : l'onglet retombe sur « carte indisponible »
  }

  // 2b-quinquies) RELIQUES Void (onglet Acquisition → reliques cliquables d'un Prime).
  // WFCD Relics.json liste chaque relique × 4 raffinements ; on DÉDUPLIQUE par relique
  // de base (« Axi S3 ») → 1 ligne « Axi S3 Relic » (le nom tel qu'il apparaît dans
  // item.acquisition). `locations` (où la relique tombe) n'est rempli que pour les
  // reliques NON vaultées ; une relique est « disponible » si une de ses formes l'est.
  process.stdout.write('→ Reliques (WFCD Relics.json)... ');
  let relicCount = 0;
  try {
    const relicsRes = await fetch(`${WFCD_ITEMS}/Relics.json`);
    if (!relicsRes.ok) throw new Error(`HTTP ${relicsRes.status}`);
    const relics = await relicsRes.json();
    const ducatsBySlug = await fetchDucatsBySlug(); // slug pièce → valeur ducats (onglet Relics)
    const byRelic = new Map();
    for (const r of relics) {
      if (!r.name) continue;
      const refine = (r.name.match(/\s+(Intact|Exceptional|Flawless|Radiant)$/i) || [])[1];
      const base = r.name.replace(/\s+(Intact|Exceptional|Flawless|Radiant|Relic)$/i, '').trim();
      if (!base) continue;
      const name = base + ' Relic';
      let row = byRelic.get(name);
      if (!row) { row = { name, tier: base.split(/\s+/)[0], vaulted: 1, image_name: null, locations: [], rewards: null }; byRelic.set(name, row); }
      if (!r.vaulted) row.vaulted = 0;                       // dispo si une forme n'est pas vaultée
      const loc = Array.isArray(r.locations) ? r.locations : [];
      if (loc.length && !row.locations.length) row.locations = loc; // récupère les sources d'une forme qui en a
      if (!row.image_name && r.imageName) row.image_name = r.imageName;
      // Contenu : on prend la forme Intact (chances de base, non raffinées) ; repli sur la
      // première forme vue si aucune Intact n'existe.
      if (Array.isArray(r.rewards) && r.rewards.length && (!row.rewards || /Intact/i.test(refine || '')))
        row.rewards = normalizeRelicRewards(r.rewards, ducatsBySlug);
    }
    const insRelic = db.prepare(`
      INSERT OR IGNORE INTO relic (name,tier,vaulted,image_name,drops,rewards)
      VALUES (@name,@tier,@vaulted,@image_name,@drops,@rewards)`);
    tx(() => {
      db.exec('DELETE FROM relic;');
      for (const r of byRelic.values()) {
        const d = normalizeDrops(r.locations);
        insRelic.run({ name: r.name, tier: r.tier, vaulted: r.vaulted, image_name: r.image_name, drops: d.length ? JSON.stringify(d) : null, rewards: r.rewards && r.rewards.length ? JSON.stringify(r.rewards) : null });
        relicCount++;
      }
    });
    console.log(`${relicCount} reliques importées`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-sexies) PIÈCES MODULAIRES (kitgun/amp/zaw/moa) — catalogue de choix pour l'assemblage
  // (table modular_part), collectées pendant la passe WFCD ci-dessus (Misc/Melee/Pets). Ce ne
  // sont PAS des items d'arsenal : elles restent exclues de `item` (cf. isModularComponent /
  // amp non-prisme). UPSERT par `unique_name`, JAMAIS `DELETE FROM modular_part;` + réinsertion
  // (2026-08-31, converti pour la même raison que mod/arcane/cosmetic, cf. règle Enrich) : depuis
  // que `user_riven.modular_part_id` référence cette table, un DELETE global réattribuerait les
  // rowids et orphelinerait silencieusement les rivens de Kitgun/Zaw de tous les joueurs.
  process.stdout.write('→ Pièces modulaires (kitgun/amp/zaw/moa)... ');
  try {
    const insPart = db.prepare(`
      INSERT INTO modular_part (unique_name,kind,part_slot,name,image_name,mastery_req,wiki_url,disposition_tier,disposition,grip_class)
      VALUES (@unique_name,@kind,@part_slot,@name,@image_name,@mastery_req,@wiki_url,@disposition_tier,@disposition,@grip_class)
      ON CONFLICT(unique_name) DO UPDATE SET
        kind=excluded.kind, part_slot=excluded.part_slot, name=excluded.name, image_name=excluded.image_name,
        mastery_req=excluded.mastery_req, wiki_url=excluded.wiki_url,
        disposition_tier=excluded.disposition_tier, disposition=excluded.disposition, grip_class=excluded.grip_class`);
    const byKind = {};
    tx(() => {
      const keep = new Set();
      for (const p of modularParts.values()) { insPart.run(p); keep.add(p.unique_name); byKind[p.kind] = (byKind[p.kind] || 0) + 1; }
      // Purge ciblée (diff en JS, esprit mod/arcane) : ne supprime QUE les pièces disparues du
      // catalogue WFCD, jamais toute la table — préserve les rowids des pièces encore présentes.
      const delPart = db.prepare('DELETE FROM modular_part WHERE id=?');
      for (const r of db.prepare('SELECT id,unique_name FROM modular_part').all()) {
        if (!keep.has(r.unique_name)) delPart.run(r.id);
      }
    });
    console.log(`${modularParts.size} pièces (${Object.entries(byKind).map(([k, n]) => `${k}:${n}`).join(', ')})`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-sexies-bis) STATS DE COMBAT Kitgun/Zaw (Chamber+Grip+Loader / Strike+Grip) — 2026-08-31,
  // demandé « recap des stats pour les Kitguns et Zaw… avec les stats qui changent selon les
  // mods ». Source = Module:Modular/data (wiki, MÊME module Lua que disposition_tier/disposition
  // ci-dessus), parsé via luaparse (déjà utilisé pour Arcane/Railjack/Warframes) — jamais à la
  // requête. Chamber = UPSERT `combat_stats={secondary:{...},primary:{...}}` (les 2 versions du
  // MÊME Chamber physique portent des chiffres réellement DIFFÉRENTS, vérifié : Catchmoon change
  // même de Trigger Semi-Auto/Auto selon le Grip choisi) ; Loader = un SEUL jeu de valeurs
  // (vérifié IDENTIQUE entre Primary/Secondary sur les 20 loaders réels) ; Strike/Grip (zaw) idem.
  // UPDATE par NOM (pas unique_name — la donnée Lua ne porte que le nom affiché, ex. "Rattleguts"/
  // "Balla", qui matche exactement `modular_part.name` déjà peuplé juste au-dessus).
  process.stdout.write('→ Stats de combat Kitgun/Zaw (wiki Module:Modular/data)... ');
  try {
    const luaparse = await loadLuaparse();
    if (!luaparse) throw new Error('luaparse absent');
    const data = await loadWikiModule(luaparse, 'Module:Modular/data');
    const updChamber = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='kitgun' AND part_slot='Chamber' AND name=?");
    const updLoader = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='kitgun' AND part_slot='Loader' AND name=?");
    const updStrike = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='zaw' AND part_slot='Strike' AND name=?");
    const updGrip = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='zaw' AND part_slot='Grip' AND name=?");
    const shapeChamberCtx = (c) => ({
      critChance: c.CritChance ?? 0, critMultiplier: c.CritMultiplier ?? 0, statusChance: c.StatusChance ?? 0,
      magazine: c.Magazine || {}, multishot: c.Multishot ?? 1, trigger: c.Trigger || null,
      damage: c.Damage || {}, fireRate: c.FireRate || {},
    });
    let chamberN = 0, loaderN = 0, strikeN = 0, gripN = 0, houndCoreN = 0, houndBracketN = 0, moaCoreN = 0, moaGyroN = 0;
    tx(() => {
      const chamberMerged = new Map(); // name -> {secondary?,primary?}
      for (const [name, c] of Object.entries((data.KitgunSecondary || {}).Chamber || {})) {
        chamberMerged.set(name, { ...(chamberMerged.get(name) || {}), secondary: shapeChamberCtx(c) });
      }
      for (const [name, c] of Object.entries((data.KitgunPrimary || {}).Chamber || {})) {
        chamberMerged.set(name, { ...(chamberMerged.get(name) || {}), primary: shapeChamberCtx(c) });
      }
      for (const [name, obj] of chamberMerged) { if (updChamber.run(JSON.stringify(obj), name).changes) chamberN++; }
      for (const [name, l] of Object.entries((data.KitgunSecondary || {}).Loader || {})) {
        const obj = { critChance: l.CritChance ?? 0, critMultiplier: l.CritMultiplier ?? 0, statusChance: l.StatusChance ?? 0, magazineTier: l.Magazine || null, reload: l.Reload ?? null };
        if (updLoader.run(JSON.stringify(obj), name).changes) loaderN++;
      }
      for (const [name, s] of Object.entries((data.Zaw || {}).Strike || {})) {
        const obj = { damage: s.Damage || {}, critChance: s.CritChance ?? 0, critMultiplier: s.CritMultiplier ?? 0, statusChance: s.StatusChance ?? 0 };
        if (updStrike.run(JSON.stringify(obj), name).changes) strikeN++;
      }
      for (const [name, g] of Object.entries((data.Zaw || {}).Grip || {})) {
        const obj = { speedMult: g.Speed ?? 1, damageBonus: g.Damage ?? 0, type: g.Type || null };
        if (updGrip.run(JSON.stringify(obj), name).changes) gripN++;
      }
      // Hound (Core=base absolue Health/Shield/Armor, Bracket=% modificateur — 2026-08-31, demandé
      // « ajout de l'encart statistiques comme sur les pages companion pour les Hounds et Moas »)
      // et MOA (Core/Gyro=% SEULS, base 350 flat universelle — cf. moaBaseStats/modular-combat.mjs
      // pour l'écart honnête non résolu vs la fourchette globale citée par le wiki). Bracket
      // (hound)/Bracket (moa, polarités seulement) ne portent AUCUNE stat — jamais mis à jour ici.
      const updHoundCore = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='hound' AND part_slot='Core' AND name=?");
      const updHoundBracket = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='hound' AND part_slot='Bracket' AND name=?");
      const updMoaCore = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='moa' AND part_slot='Core' AND name=?");
      const updMoaGyro = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='moa' AND part_slot='Gyro' AND name=?");
      // Piège vérifié (0 UPDATE au 1er run, avant correctif) : contrairement à Kitgun/Zaw (Chamber/
      // Strike/Grip/Loader — noms Lua bruts EXACTS, ex. "Rattleguts"/"Balla"), le catalogue Hound/
      // MOA suffixe le nom du PART_SLOT au nom de la pièce (`cleanName`/enrich, ex. "Adlet Core"/
      // "Cela Bracket"/"Aegron Gyro") — jamais juste "Adlet". D'où `${name} ${slot}` ci-dessous.
      for (const [name, c] of Object.entries((data.Hound || {}).Core || {})) {
        const obj = { health: c.Health ?? 0, shield: c.Shield ?? 0, armor: c.Armor ?? 0 };
        if (updHoundCore.run(JSON.stringify(obj), `${name} Core`).changes) houndCoreN++;
      }
      for (const [name, b] of Object.entries((data.Hound || {}).Bracket || {})) {
        const obj = { healthPct: b.Health ?? 0, shieldPct: b.Shield ?? 0, armorPct: b.Armor ?? 0 };
        if (updHoundBracket.run(JSON.stringify(obj), `${name} Bracket`).changes) houndBracketN++;
      }
      for (const [name, c] of Object.entries((data.MOA || {}).Core || {})) {
        const obj = { healthPct: c.Health ?? 0, shieldPct: c.Shield ?? 0, armorPct: c.Armor ?? 0 };
        if (updMoaCore.run(JSON.stringify(obj), `${name} Core`).changes) moaCoreN++;
      }
      for (const [name, g] of Object.entries((data.MOA || {}).Gyro || {})) {
        const obj = { healthPct: g.Health ?? 0, shieldPct: g.Shield ?? 0, armorPct: g.Armor ?? 0 };
        if (updMoaGyro.run(JSON.stringify(obj), `${name} Gyro`).changes) moaGyroN++;
      }
    });
    console.log(`${chamberN} Chambers, ${loaderN} Loaders, ${strikeN} Strikes Zaw, ${gripN} Grips Zaw, ${houndCoreN} Hound Cores, ${houndBracketN} Hound Brackets, ${moaCoreN} MOA Cores, ${moaGyroN} MOA Gyros`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-sexies-bis) Stats de combat AMP (2026-09-06, demandé « les modulaires (tous) ont-ils leurs
  // stats calculées selon les sous-items ? » — Amp était le seul kind sans, `resolveModular`
  // (server.mjs) le disait déjà « hors données wiki » : FAUX, vérifié en re-fetchant le wiki en
  // direct plutôt que de faire confiance à ce commentaire). Source DIFFÉRENTE du bloc ci-dessus :
  // `Module:Modular/data` n'a AUCUNE section Amp (vérifié) — la vraie source est
  // `Module:Weapons/data/modular`, une sous-page de `Module:Weapons/data` (même infra que
  // Railjack/armes catalogue) dédiée aux 3 familles modulaires Amp/Kitgun/Zaw ; seules les 15
  // entrées `Class="Amp"` nous intéressent ici (Kitgun/Zaw y sont dupliqués, déjà couverts
  // ci-dessus par leur propre source). Prism = mode de tir PRIMAIRE (`combat_stats` = arme
  // complète) ; Scaffold = mode SECONDAIRE (même forme, deviendra `altFire[0]` au calcul, cf.
  // `ampBaseStats`/modular-combat.mjs). UPSERT par NOM exact (déjà la clé `modular_part.name`,
  // même patron que Kitgun/Zaw). Radial (Explosion chaînée à l'attaque directe, ex. Dissic
  // Scaffold/Granmu Prism) capté comme 2ᵉ attaque du tableau ; un 3ᵉ palier chaîné plus loin
  // (« Explosive Fragments » du Dissic) est OMIS, écart minime assumé plutôt qu'une formule de
  // chaînage non vérifiée. **« Mote Amp » = seule exception de nommage** (vérifié : c'est en
  // réalité le Prism du kit de départ, catalogué chez nous « Mote Prism » — le wiki ne modélise
  // AUCUNE entrée « Mote Scaffold » distincte, sa Scaffold reste donc sans combat_stats, panneau
  // masqué comme tout objet sans base_stats connu — repli honnête, pas une valeur inventée).
  process.stdout.write('→ Stats de combat Amp (wiki Module:Weapons/data/modular)... ');
  try {
    const luaparse = await loadLuaparse();
    if (!luaparse) throw new Error('luaparse absent');
    const wdata = await loadWikiModule(luaparse, 'Module:Weapons/data/modular');
    const pickDirect = (attacks) => (Array.isArray(attacks) && attacks.length ? attacks[0] : null);
    const pickRadial = (attacks) => (Array.isArray(attacks)
      ? attacks.find((a, i) => i > 0 && /explosion/i.test(a.AttackName || ''))
      : null);
    const AMP_NAME_OVERRIDES = { 'Mote Amp': 'Mote Prism' };
    const updPrism = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='amp' AND part_slot='Prism' AND name=?");
    const updScaffold = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='amp' AND part_slot='Scaffold' AND name=?");
    let prismN = 0, scaffoldN = 0;
    tx(() => {
      for (const [rawName, w] of Object.entries(wdata || {})) {
        if (!w || w.Class !== 'Amp') continue;
        const direct = pickDirect(w.Attacks);
        if (!direct) continue;
        const name = AMP_NAME_OVERRIDES[rawName] || rawName;
        const radial = pickRadial(w.Attacks);
        const obj = {
          damage: direct.Damage || {}, radial: radial ? (radial.Damage || null) : null,
          critChance: direct.CritChance ?? 0, critMultiplier: direct.CritMultiplier ?? 0, statusChance: direct.StatusChance ?? 0,
          fireRate: direct.FireRate ?? 0, multishot: direct.Multishot ?? 1,
          falloff: direct.Falloff ? { start: direct.Falloff.StartRange ?? 0, end: direct.Falloff.EndRange ?? 0 } : null,
        };
        if (/Scaffold$/.test(name)) { if (updScaffold.run(JSON.stringify(obj), name).changes) scaffoldN++; }
        else if (updPrism.run(JSON.stringify(obj), name).changes) prismN++;
      }
    });
    console.log(`${prismN} Prisms, ${scaffoldN} Scaffolds`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-sexies-ter) Bonus crit/statut des Amp BRACES (2026-09-06) : AUCUNE table structurée nulle
  // part sur le wiki pour ce composant (ni Module:Modular/data ni Module:Weapons/data/modular,
  // vérifié) — seuls 2 des 8 Braces (Certus/Lohrin) buffent crit/statut, en PROSE sur leur page
  // individuelle (« grants an additional 20% to an Amp's Critical Hit chance » / « increases…
  // critical chance and status chance by a flat 12% »). Les 6 autres (Anspatha/Juttni/Mote/Plaga/
  // Clapkra/Suo) modifient seulement l'énergie/le délai de régénération — AUCUN champ du site ne
  // modélise cette mécanique (« Regenerate », ≠ magasin/rechargement classique) → `combat_stats`
  // reste NULL pour elles, repli honnête (rien à ajouter au calcul), jamais une valeur inventée.
  // `flattenWiki` réduit `'''gras'''`/`[[lien|texte]]`/`[[lien]]` en texte brut AVANT le test —
  // la phrase commune aux 8 pages (« is a brace used in Amp construction, which … ») ne varie que
  // par son contenu après « which », jamais par sa forme.
  process.stdout.write('→ Bonus crit/statut des Amp Braces (pages wiki individuelles)... ');
  try {
    const braceNames = db.prepare("SELECT name FROM modular_part WHERE kind='amp' AND part_slot='Brace'").all().map((r) => r.name);
    const pages = await fetchWikitextBatch(braceNames);
    const flattenWiki = (s) => String(s || '')
      .replace(/'''/g, '')
      .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
      .replace(/\[\[([^\]]*)\]\]/g, '$1');
    const updBrace = db.prepare("UPDATE modular_part SET combat_stats=? WHERE kind='amp' AND part_slot='Brace' AND name=?");
    let braceN = 0;
    tx(() => {
      for (const name of braceNames) {
        const wt = pages.get(name);
        if (!wt) continue;
        const m = /used in Amp construction, which ([^.]*)\./i.exec(flattenWiki(wt));
        if (!m) continue;
        const sentence = m[1];
        const hasCrit = /critical/i.test(sentence);
        const hasStatus = /status/i.test(sentence);
        if (!hasCrit && !hasStatus) continue; // brace énergie/délai seul → rien à ajouter au calcul
        const pct = /(\d+(?:\.\d+)?)%/.exec(sentence);
        if (!pct) continue;
        const val = Number(pct[1]) / 100;
        const obj = { critChance: hasCrit ? val : 0, statusChance: hasStatus ? val : 0 };
        if (updBrace.run(JSON.stringify(obj), name).changes) braceN++;
      }
    });
    console.log(`${braceN}/${braceNames.length} Braces avec bonus crit/statut`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant
  }

  // 2b-septies) RIVEN "BEST ATTRIBUTES" (onglet Rivens : mandatory/optional/best-bad-attrs par
  // arme, cf. panneau add-form). Source = Google Sheet communautaire "good rolls for selling"
  // (44bananas#9024 & Xennethkeisere#0717) — la même que credite AlecaFrame pour son propre panneau. 5 onglets en CSV public
  // (endpoint gviz, sans clé). Table catalogue pure `riven_weapon_meta` (clé = nom normalisé,
  // JAMAIS d'id référencé par user_riven → DELETE+réinsertion OK, comme relic/modular_part).
  // Résolution abréviation→tag dépend du gun/mêlée : c'est l'ONGLET du sheet qui tranche (le
  // sheet "melee" = mêlée, les 4 autres = armes à feu), PAS l'arme elle-même (pas d'item ici).
  process.stdout.write('→ Riven "best attributes" (sheet communautaire 44bananas&Xennethkeisere)... ');
  try {
    const { sheetCsvUrl, parseRivenMetaCsv, resolveAbbr, SHEET_TABS } = await import('../public/js/riven-meta.mjs');
    const byWeapon = new Map(); // weaponKey -> {combos:[{mandatory,pool}], badCurses, notes}
    for (const tab of SHEET_TABS) {
      const isMelee = tab === 'melee';
      const rivenType = isMelee ? 'PlayerMeleeWeaponRandomModRare' : 'LotusRifleRandomModRare';
      const res = await fetch(sheetCsvUrl(tab), { signal: AbortSignal.timeout(15000) });
      if (!res.ok) continue;
      const rows = parseRivenMetaCsv(await res.text());
      for (const row of rows) {
        const combos = row.combos
          .map((c) => ({
            mandatory: c.mandatory.map((a) => resolveAbbr(a, rivenType)).filter(Boolean),
            pool: c.pool.map((a) => resolveAbbr(a, rivenType)).filter(Boolean),
          }))
          .filter((c) => c.mandatory.length || c.pool.length);
        if (!combos.length) continue;
        const badCurses = [...new Set(row.badCurses.map((a) => resolveAbbr(a, rivenType)).filter(Boolean).map((u) => u.tag).filter(Boolean))];
        // Une arme n'apparaît qu'une fois par onglet ; les 5 onglets couvrent des armes disjointes
        // (primary/secondary/melee/archgun/robotic) → pas de fusion de doublons à gérer.
        byWeapon.set(row.weaponKey, { combos, badCurses, notes: row.notes });
      }
    }
    const insMeta = db.prepare(`
      INSERT INTO riven_weapon_meta (weapon_key,combos,bad_curses,notes)
      VALUES (@weapon_key,@combos,@bad_curses,@notes)`);
    tx(() => {
      db.exec('DELETE FROM riven_weapon_meta;');
      for (const [weaponKey, m] of byWeapon) {
        insMeta.run({ weapon_key: weaponKey, combos: JSON.stringify(m.combos), bad_curses: JSON.stringify(m.badCurses), notes: m.notes });
      }
    });
    console.log(`${byWeapon.size} armes (5 onglets)`);
  } catch (e) {
    console.log(`ignoré (${e.message})`); // non bloquant : le sheet est tiers, pas d'API stable
  }

  // 2c) Données wiki — POUR LES IMAGES UNIQUEMENT. L'export officiel est désormais
  // republié rapidement (il contient tous les items du jour) → on NE complète PLUS le
  // CATALOGUE depuis le wiki : l'officiel est la source unique des items. Mais la
  // VIGNETTE d'un item tout neuf n'est pas encore servie par le CDN/WFCD le jour J,
  // alors qu'elle existe déjà sur le wiki → on garde le wiki comme SECOURS D'IMAGE.
  // Ici on indexe seulement les candidats d'image des entrées wiki par nom (wikiByName) ;
  // le backfill (2e) y pioche pour les items dont l'image officielle ne résout pas.
  const wikiByName = new Map(); // nom (nettoyé, minuscule) → entrée wiki { Image, Portrait, SquadPortrait }
  const luaparse = await loadLuaparse();
  if (luaparse) {
    process.stdout.write('→ Index images wiki (secours pour les nouveautés)... ');
    const register = (e) => { if (e && e.Name) wikiByName.set(cleanName(e.Name).toLowerCase(), e); };
    try {
      // Frames/Archwings/Necramechs : on fusionne les frames multi-formes par `Link`
      // (ex. Sirius & Orion) pour retrouver l'entrée d'image canonique.
      const frameData = await loadWikiModule(luaparse, 'Module:Warframes/data');
      for (const group of Object.keys(WIKI_FRAME_GROUPS)) {
        const g = frameData[group];
        if (!g) continue;
        const byLink = new Map();
        for (const e of Object.values(g)) {
          const key = e.Link || e.Name;
          if (!byLink.has(key)) byLink.set(key, []);
          byLink.get(key).push(e);
        }
        for (const [link, entries] of byLink) {
          entries.sort((a, b) => String(a.InternalName).localeCompare(String(b.InternalName)));
          register(entries.length > 1 ? { ...entries[0], Name: link } : entries[0]);
        }
      }
      // Armes : primary / secondary / melee / archwing / companion.
      for (const mod of Object.keys(WIKI_WEAPON_MODULES)) {
        try {
          const wdata = await loadWikiModule(luaparse, `Module:Weapons/data/${mod}`);
          for (const e of Object.values(wdata)) register(e);
        } catch { /* un sous-module en échec ne doit pas tout casser */ }
      }
      console.log(`${wikiByName.size} entrées indexées`);
    } catch (e) {
      console.log(`ignoré (${e.message})`); // jamais bloquant
    }
  }

  // 2d) Dédoublonnage final wiki → officiel. Tant que l'export officiel était en
  // retard, le complément wiki a pu ajouter un item sous un unique_name DIFFÉRENT
  // de celui que DE publiera (le wiki forge ses propres InternalName, surtout pour
  // les frames multi-formes : Sirius & Orion = wiki "/Lotus/Powersuits/Orion/Orion"
  // vs officiel "/Lotus/Powersuits/SiriusOrion/SiriusSuit"). Quand l'officiel
  // rattrape, on se retrouve avec DEUX lignes de même `name` (la dédup par nom du
  // complément ne bloque que les NOUVEAUX ajouts, pas la ligne wiki déjà en base).
  // L'officiel fait foi : on supprime la (les) ligne(s) non-officielle(s) homonyme(s),
  // après avoir MIGRÉ la possession / configs / Helminth / objectifs vers la ligne
  // officielle (sinon le ON DELETE CASCADE les perdrait).
  const dupNames = db.prepare('SELECT name FROM item GROUP BY name HAVING COUNT(*) > 1').all().map((r) => r.name);
  let dedup = 0;
  for (const nm of dupNames) {
    const rows = db.prepare('SELECT id, unique_name, image_name, abilities FROM item WHERE name = ?').all(nm);
    const keep = rows.find((r) => officialUniqueNames.has(r.unique_name));
    if (!keep) continue; // pas de version officielle homonyme → cas ambigu, on n'y touche pas
    const victims = rows.filter((r) => r.id !== keep.id && !officialUniqueNames.has(r.unique_name));
    if (!victims.length) continue;
    // La ligne officielle d'un item tout neuf n'a souvent ni image servie ni aptitudes
    // (WFCD pas encore à jour) ; la ligne wiki, elle, a une image qui résout + les
    // capacités. On les ADOPTE sur la ligne officielle (qu'on garde) avant de purger.
    let bestImage = keep.image_name;
    if (!(await imageResolves(bestImage))) {
      for (const v of victims) {
        if (v.image_name && await imageResolves(v.image_name)) { bestImage = v.image_name; break; }
      }
    }
    let bestAbilities = keep.abilities;
    if (!bestAbilities || bestAbilities === '[]') {
      const v = victims.find((x) => x.abilities && x.abilities !== '[]');
      if (v) bestAbilities = v.abilities;
    }
    tx(() => {
      db.prepare('UPDATE item SET image_name = ?, abilities = ? WHERE id = ?').run(bestImage, bestAbilities, keep.id);
      for (const v of victims) {
        // Réaffecte les données utilisateur vers la ligne officielle (OR IGNORE pour
        // les tables à clé (user_id,item_id) si l'utilisateur référence déjà les deux).
        db.prepare('UPDATE OR IGNORE user_item SET item_id = ? WHERE item_id = ?').run(keep.id, v.id);
        db.prepare('UPDATE OR IGNORE user_helminth SET item_id = ? WHERE item_id = ?').run(keep.id, v.id);
        db.prepare('UPDATE config SET item_id = ? WHERE item_id = ?').run(keep.id, v.id);
        db.prepare('UPDATE config SET helminth_id = ? WHERE helminth_id = ?').run(keep.id, v.id);
        db.prepare('UPDATE user_goal SET item_id = ? WHERE item_id = ?').run(keep.id, v.id);
        db.prepare('DELETE FROM item WHERE id = ?').run(v.id);
        dedup++;
      }
    });
  }
  if (dedup) console.log(`→ Doublons wiki→officiel résorbés : ${dedup}`);

  // 2e) Backfill d'IMAGE pour les NOUVEAUTÉS (seul usage restant du wiki). Un item tout
  // neuf de l'export officiel n'a pas de vignette servie : son image_name est le repli
  // « <Nom>.png » (souvent avec espaces → 404 CDN) et la carte reste sans visuel. Le
  // wiki héberge une vignette qui résout. Pour CES seuls items (imageFallbackUNs = ceux
  // que WFCD ne connaît pas → poignée d'items, coût réseau borné), si une entrée wiki
  // homonyme offre une meilleure image, on l'adopte. On RE-ÉVALUE même si l'image
  // actuelle résout déjà : `pickWikiImage` préfère le portrait dérivé du nom COMPLET, ce
  // qui corrige les frames multi-formes (Sirius & Orion : « Orion_Thumb.png » d'une seule
  // forme → « SiriusOrion.png » combiné). On ne remplace JAMAIS par une image qui ne
  // résout pas. UNIQUEMENT l'image : le reste des données vient exclusivement de l'officiel.
  process.stdout.write('→ Backfill image des nouveautés (wiki)... ');
  let backfilled = 0;
  for (const un of imageFallbackUNs) {
    const it = db.prepare('SELECT id, image_name, name FROM item WHERE unique_name = ?').get(un);
    if (!it) continue; // a pu être résorbé par le dédoublonnage
    const e = wikiByName.get((it.name || '').toLowerCase());
    if (!e) continue; // le wiki ne connaît pas encore cet item
    const img = await pickWikiImage(e, null);
    if (!img || img === it.image_name || !(await imageResolves(img))) continue; // rien de mieux qui résout
    tx(() => db.prepare('UPDATE item SET image_name = ? WHERE id = ?').run(img, it.id));
    backfilled++;
  }
  console.log(backfilled ? `${backfilled} image(s) récupérée(s)` : 'aucune (CDN à jour)');

  // 3) Versions (absentes de l'export officiel -> patchlogs WFCD)
  process.stdout.write('→ Versions du jeu (patchlogs WFCD)... ');
  db.exec('DELETE FROM game_version;');
  const logsRes = await fetch(PATCHLOGS);
  const logs = logsRes.ok ? await logsRes.json() : [];
  const arr = Array.isArray(logs) ? logs : (logs.posts || Object.values(logs).find(Array.isArray) || []);
  const insVer = db.prepare(`INSERT INTO game_version (version,major,minor,patch,name,date,url) VALUES (?,?,?,?,?,?,?)`);
  tx(() => {
    for (const p of arr) {
      const v = parseVersion(p.name) || { version: null, major: 0, minor: 0, patch: 0 };
      insVer.run(v.version, v.major, v.minor, v.patch, p.name, p.date || null, p.url || null);
    }
  });
  console.log(`${arr.length} versions`);

  setMeta('enriched_at', new Date().toISOString());
  setMeta('source', 'CDN officiel content.warframe.com/PublicExport (+ patchlogs WFCD pour les versions)');

  const totalItems = db.prepare('SELECT COUNT(*) c FROM item').get().c;
  const totalPrime = db.prepare('SELECT COUNT(*) c FROM item WHERE is_prime=1').get().c;
  const totalAcq = db.prepare('SELECT COUNT(*) c FROM item WHERE acquisition IS NOT NULL').get().c;
  const totalMods = db.prepare('SELECT COUNT(*) c FROM mod').get().c;
  const totalModSrc = db.prepare("SELECT COUNT(*) c FROM mod WHERE (drops IS NOT NULL AND drops!='[]') OR (acquisition_note IS NOT NULL AND acquisition_note!='')").get().c;
  const totalModNote = db.prepare("SELECT COUNT(*) c FROM mod WHERE acquisition_note IS NOT NULL AND acquisition_note!=''").get().c;
  const totalRelics = db.prepare('SELECT COUNT(*) c FROM relic').get().c;
  const totalArcanes = db.prepare('SELECT COUNT(*) c FROM arcane').get().c;
  const latest = db.prepare('SELECT version,name FROM game_version WHERE date IS NOT NULL ORDER BY date DESC LIMIT 1').get();
  console.log('\n✔ Enrichissement (CDN officiel) terminé.');
  console.log(`  Objets : ${totalItems} (dont ${totalPrime} Prime, ${totalAcq} avec acquisition) — ${total} importés ce run`);
  console.log(`  Mods : ${totalMods} (${totalModSrc} avec source : drop ou note ; ${totalModNote} notes wiki) · Reliques : ${totalRelics} · Arcanes : ${totalArcanes}`);
  for (const [k, v] of Object.entries(counts)) console.log(`    - ${k}: ${v}`);
  console.log(`  Dernière version du jeu : ${latest?.version}  (${latest?.name})`);
}

main().catch((e) => { console.error('✘ Erreur :', e.message); process.exit(1); });
