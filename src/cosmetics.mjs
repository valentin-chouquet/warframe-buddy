// src/cosmetics.mjs — catalogue des cosmétiques (onglet Acquisition → Cosmetics) : skins et
// attachements de Warframe + tenues/visages/accessoires de l'Operator/Drifter. Module PUR
// (dépendance unique : `SYNDICATE_VENDORS` de src/syndicates.mjs, cf. `classifyCosmeticAcquisition`
// ; testé test/cosmetics.test.mjs) : parse le Lua brut de `Module:Cosmetics/data/*` (seule source
// structurée, ni WFCD ni l'export DE ne modélisent les cosmétiques — vérifié, cf. Skins.json de
// WFCD qui mélange skins/emblems/glyphs/ship deco sans discriminant fiable) + les tableaux
// « Acquisition » des pages wiki hub (Ephemera/Syandana/Signa) + `Module:Sigils/data`.
//
// Portée initialement limitée au CORPS d'une Warframe/Operator/Drifter (demandé « les warframes
// et les tenno/drifters avec tous les attachements »), puis ÉLARGIE (2026-08-30, demandé « ajoute
// les filtres/tags » après revue d'une liste des 38 sous-modules réels du wiki) aux skins d'arme/
// Parazon/Sugatra/holster, aux cosmétiques de compagnon (armure/collier/pattern/gene-masking/
// module d'émotion), aux véhicules/montures (K-Drive/Archwing/Necramech/Railjack/Landing Craft/
// Atomicycle/Kaithe), et — décision EXPLICITE de l'utilisateur malgré la portée d'origine — aux
// Animation Sets, skins de la Lotus et armure de Kahl. **Trou trouvé et comblé (2026-08-31,
// demandé « et pour les sigils ? »)** : la revue du 2026-08-30 (« les 38 sous-modules réels sont
// tous couverts ») ne portait que sur les sous-modules `Module:Cosmetics/data/<clé>` — les Sigils
// sont une catégorie DISTINCTE d'Emblem/Signa (vérifié wiki.warframe.com/w/Sigils : « Unlike other
// Warframe cosmetics like Badges and Emblems, Sigils offer a wide range of customization »)
// agrégée par le compilateur Lua du wiki depuis un module à un chemin DIFFÉRENT,
// `Module:Sigils/data` — jamais scanné par l'enrich faute d'y correspondre. Ajoutée (284 entrées).

// Taxonomie (kinds + moyens d'obtention) PARTAGÉE front↔serveur : cf. public/js/cosmetics-data.mjs
// (même patron que buildstats.mjs/riven-data.mjs — module pur dans public/js/, importé ici via
// chemin relatif). Ce fichier (src/) ne garde que ce que le FRONT n'a jamais besoin de refaire :
// parsing Lua/wikitexte, résolution de frame, classification — tout ce qui tourne à l'enrich.
export { COSMETIC_KINDS, COSMETIC_KIND_KEYS, ACQUISITION_METHODS } from '../public/js/cosmetics-data.mjs';
// Liste-déjà-vérifiée des 17 vendeurs canoniques (cf. src/syndicates.mjs) — réutilisée pour
// reconnaître un nom de syndicat DANS un texte d'acquisition (cf. `classifyCosmeticAcquisition`),
// jamais réinventée : cross-import accepté entre modules purs de `src/` (même patron que
// railjack-wiki.mjs → railjack.mjs), à distinguer de la règle « une feuille front n'importe jamais
// une autre feuille » qui ne s'applique qu'à `public/js/*.mjs`.
import { SYNDICATE_VENDORS } from './syndicates.mjs';

// ---------------------------------------------------------------------------------------------
// Parsing du Lua brut `Module:Cosmetics/data/<sous-module>` (?action=raw). Chaque enregistrement
// est de la forme `["Clé"] = { Champ = "valeur", ... },` — pas de Lua imbriqué au-delà d'une table
// `Artists = { "a", "b" }` (jamais lue ici). Extraction par appariement d'accolades (même patron
// que `extractTemplate` de scripts/enrich-official.mjs), pas un vrai parseur Lua : suffisant, cette
// forme est strictement plate.
function matchLuaRecords(lua) {
  const out = [];
  const re = /\[\s*"((?:\\.|[^"\\])*)"\s*\]\s*=\s*\{/g;
  const s = String(lua || '');
  let m;
  while ((m = re.exec(s))) {
    let i = re.lastIndex, depth = 1;
    while (i < s.length && depth > 0) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
      i++;
    }
    out.push({ key: m[1], body: s.slice(re.lastIndex, i - 1) });
    re.lastIndex = i;
  }
  return out;
}
// Chaîne Lua `Champ = "valeur"` → valeur nettoyée (\r\n littéral → saut de ligne, \" → ", \\ → \).
function luaStr(body, field) {
  // `\b` avant le champ : sans lui, chercher "Name" matche aussi la QUEUE de "InternalName".
  const m = new RegExp('\\b' + field + '\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"').exec(body);
  if (!m) return null;
  const v = m[1].replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
  return v || null;
}
function luaBool(body, field) {
  const m = new RegExp('\\b' + field + '\\s*=\\s*(true|false)').exec(body);
  return m ? m[1] === 'true' : false;
}

// Lua d'un sous-module → enregistrements bruts { name, internalName, image, description, type,
// link, introduced, codexSecret, excludeFromCodex, slot, isTennogen }. `slotField` (Part/Type)
// optionnel selon la catégorie (cf. COSMETIC_KINDS). `isTennogen` = présence du champ `Artists`
// dans l'enregistrement LUI-MÊME (signal structurel, plus fiable qu'un mot-clé de description :
// plusieurs sous-modules — ex. facialaccessory — embarquent déjà Artists/SteamLink pour leurs
// entrées communautaires sans passer par `Module:TennoGen/data`).
export function parseCosmeticsLua(lua, slotField) {
  const out = [];
  for (const { key, body } of matchLuaRecords(lua)) {
    const name = luaStr(body, 'Name') || key;
    const internalName = luaStr(body, 'InternalName');
    if (!name || !internalName) continue;
    out.push({
      name,
      internalName,
      image: luaStr(body, 'Image'),
      description: luaStr(body, 'Description'),
      type: luaStr(body, 'Type'),
      link: luaStr(body, 'Link') || name,
      introduced: luaStr(body, 'Introduced'),
      codexSecret: luaBool(body, 'CodexSecret'),
      excludeFromCodex: luaBool(body, 'ExcludeFromCodex'),
      slot: slotField ? luaStr(body, slotField) : null,
      isTennogen: /\bArtists\s*=\s*\{/.test(body),
    });
  }
  return out;
}

// `Module:Sigils/data` — module SÉPARÉ de `Module:Cosmetics/data/*` (le compilateur Lua du wiki
// l'agrège quand même dans la MÊME table `CosmeticsData.Cosmetics`, vérifié en lisant le source de
// `Module:Cosmetics/data` : `SigilData = require('Module:Sigils/data')` rejoint `ExternalPartitions`
// comme n'importe quel autre sous-module) : forme DIFFÉRENTE — **AUCUN champ `InternalName`**
// (284/284 entrées vérifiées, un sigil n'est pas un item catalogué DE, juste un symbole affiché) —
// donc `parseCosmeticsLua` (qui exige ce champ) ne peut pas le lire tel quel. `unique_name`
// synthétique et STABLE dérivé de la clé Lua elle-même (garantie unique par construction d'une
// table Lua), même convention que Beast Claws/Tektolyst (`/Lotus/Synthetic/<Domaine>/<Slug>`).
// Le champ `Link` porte ici une ANCRE de section (`Sigils#Ostron`, `Sigils#Baro Ki'Teer Sigils`…) —
// catégorisation RÉELLE du wiki, bien plus fiable que les mots-clés génériques de
// `classifyCosmeticAcquisition` sur du flavor text — extraite à part (`anchor`) pour servir
// d'`acquisitionText` en amont côté enrich, plutôt que d'être noyée dans un champ `link` qui sert
// ailleurs de nom de page individuelle.
export function parseSigilsLua(lua) {
  const out = [];
  for (const { key, body } of matchLuaRecords(lua)) {
    const name = luaStr(body, 'Name') || key;
    const rawLink = luaStr(body, 'Link');
    const anchor = rawLink && rawLink.includes('#') ? rawLink.split('#').pop().trim() : null;
    out.push({
      name,
      internalName: `/Lotus/Synthetic/Sigil/${key.replace(/[^A-Za-z0-9]/g, '')}`,
      image: luaStr(body, 'Image'),
      description: luaStr(body, 'Description'),
      type: null,
      link: 'Sigils',
      anchor,
      introduced: null,
      codexSecret: false,
      excludeFromCodex: false,
      slot: null,
      isTennogen: false,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Résolution frame : le dossier `/Lotus/Powersuits/<codename>/<segment>` de chaque Warframe DÉJÀ
// EN BASE donne le nom de code interne (« Ninja »→Ash, « Brawler »→Atlas, « YinYang »→Equinox…),
// réutilisé tel quel par `/Lotus/Upgrades/Skins/<codename>/…`. Dérivé de notre PROPRE catalogue
// (zéro table à maintenir à la main, zéro supposition) — canonique = la ligne dont le DERNIER
// segment égale le codename (la frame de base, jamais une variante Prime/Umbra) ; à défaut, le nom
// le plus court du groupe.
export function buildFrameCodenameMap(warframeItems) {
  const groups = new Map();
  for (const it of warframeItems || []) {
    const parts = String(it.unique_name || '').split('/');
    if (parts[2] !== 'Powersuits' || !parts[3]) continue;
    const codename = parts[3];
    if (!groups.has(codename)) groups.set(codename, []);
    groups.get(codename).push(it);
  }
  const map = new Map();
  for (const [codename, list] of groups) {
    const base = list.find((it) => it.unique_name.split('/').pop() === codename)
      || [...list].sort((a, b) => a.name.length - b.name.length)[0];
    if (base) map.set(codename.toLowerCase(), base.name);
  }
  return map;
}
// InternalName d'un skin/helmet/auxiliary → nom de frame, via la carte ci-dessus. null si le
// dossier ne correspond à aucune Warframe connue (ex. regroupements communautaires génériques
// type "SteamWorkshop" plutôt que le codename de la frame — repli honnête, pas une erreur).
export function frameFromInternalName(internalName, codenameMap) {
  const parts = String(internalName || '').split('/');
  const idx = parts.indexOf('Skins');
  const codename = idx >= 0 ? parts[idx + 1] : null;
  if (!codename) return null;
  return codenameMap.get(codename.toLowerCase()) || null;
}

// Operator vs Drifter : convention de nommage VÉRIFIÉE du wiki (l'Operator est montré enfant, le
// Drifter en est la version adulte divergente) — les internalName/description des modules face/
// facialaccessory/transferencesuit portent l'un des 2 signaux, jamais aucun :
//   - suffixe explicite « (Operator) »/« (Drifter) » dans le Name (transferencesuit) ;
//   - préfixe Adult*/Child* de l'internalName (face : AdultFemaleHeadA/ChildMaleHeadB…) ;
//   - texte "An Operator ..."/"A Drifter ..." de la Description (repli).
// 'both' = aucun signal trouvé → l'accessoire s'équipe sur les deux (cas réel, pas une lacune).
export function operatorTarget(name, internalName, description) {
  if (/\(Operator\)\s*$/i.test(name || '')) return 'operator';
  if (/\(Drifter\)\s*$/i.test(name || '')) return 'drifter';
  const seg = String(internalName || '').split('/').pop() || '';
  if (/^Adult/.test(seg)) return 'drifter';
  if (/^Child/.test(seg)) return 'operator';
  if (/\bDrifter\b/.test(description || '')) return 'drifter';
  if (/\bOperator\b/.test(description || '')) return 'operator';
  return 'both';
}

// Espèce de compagnon (gene_masking_kit/fur_pattern) : ces 2 sous-modules couvrent PLUSIEURS
// espèces à la fois dans le MÊME sous-module wiki (contrairement à kubrow_armor/kavat_armor déjà
// séparés) — seul moyen fiable de les distinguer est le préfixe de dossier de l'InternalName
// (vérifié sur les 2 modules réels : `/Lotus/Types/Game/<Espèce>Pet/...`), jamais un champ dédié.
// null = préfixe non reconnu (repli honnête, pas de cible affichée).
export function petSpeciesTarget(internalName) {
  const s = String(internalName || '');
  if (/\/KubrowPet\//i.test(s)) return 'Kubrow';
  if (/\/CatbrowPet\//i.test(s)) return 'Kavat';
  if (/\/InfestedPredatorPet\//i.test(s)) return 'Predasite';
  if (/\/InfestedKavatPet\//i.test(s)) return 'Vulpaphyla';
  if (/\/Khora\//i.test(s)) return 'Venari';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Tableaux « Acquisition » des pages wiki hub (Ephemera/Syandana/Signa : chaque ligne = un objet
// nommé + sa colonne d'obtention, cf. docs/technical-notes.md). Parsing MediaWiki minimal (pas de
// vrai moteur de rendu) : découpe `{| … |}` en lignes `|-`, cellules = segments `|`/`||` d'une
// ligne (+ continuation multi-lignes tant qu'aucun nouveau `|`/`!`/`|-` ne commence).
export function parseWikiTables(wt) {
  const out = [];
  const re = /\{\|[^\n]*\n([\s\S]*?)\n\|\}/g;
  let m;
  while ((m = re.exec(String(wt || '')))) out.push(m[1]);
  return out;
}
// Une cellule MediaWiki peut porter des attributs avant le contenu (`width=20%|Ephemera`,
// `colspan=2 | Name`), séparés par un PREMIER `|` simple hors wikilien/template (un `|` DANS
// `[[a|b]]`/`{{a|b}}` ne compte pas). Sans ce nettoyage, une cellule entière garde son attribut
// collé au texte (« width=20%|Ephemera » au lieu de « Ephemera »).
function stripCellAttrs(cell) {
  let depth = 0;
  for (let i = 0; i < cell.length; i++) {
    if (cell.startsWith('[[', i) || cell.startsWith('{{', i)) { depth++; i++; continue; }
    if (cell.startsWith(']]', i) || cell.startsWith('}}', i)) { depth--; i++; continue; }
    if (cell[i] === '|' && depth === 0) return cell.slice(i + 1).trim();
  }
  return cell.trim();
}
function parseTableRows(tableBody) {
  // `\n` préfixé : le tout premier `|-` du corps n'a pas de saut de ligne devant lui (il suit
  // directement `{|…\n`), sinon il ne serait jamais reconnu comme séparateur de ligne.
  const rowChunks = ('\n' + tableBody).split(/\n\s*\|-[^\n]*/);
  const rows = [];
  for (const chunk of rowChunks) {
    const cells = []; let header = false;
    for (const raw of chunk.split('\n')) {
      const line = raw;
      if (/^\s*!/.test(line)) {
        header = true;
        for (const part of line.replace(/^\s*!/, '').split('!!')) cells.push(stripCellAttrs(part));
      } else if (/^\s*\|(?!\})/.test(line)) {
        for (const part of line.replace(/^\s*\|/, '').split('||')) cells.push(stripCellAttrs(part));
      } else if (cells.length && raw.trim()) {
        cells[cells.length - 1] += ' ' + raw.trim();
      }
    }
    if (cells.length) rows.push({ header, cells });
  }
  return rows;
}
// Wikitexte brut (lien/gras/référence) → prose lisible. Volontairement local à ce module : le
// nettoyeur d'enrich-official.mjs n'est pas exporté et les besoins diffèrent légèrement (templates
// d'icône `{{D|Toxin}}`/`{{A|Razorwing}}` → dernier paramètre).
export function cleanCosmeticText(t) {
  if (!t) return null;
  let s = String(t);
  s = s.replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  s = s.replace(/\{\{[^{}|]+\|([^{}]*)\}\}/g, (_, args) => args.split('|').pop());
  s = s.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1');
  s = s.replace(/'''?/g, '').replace(/<[^>]+>/g, '');
  s = s.replace(/[ \t]+/g, ' ').replace(/^\s+|\s+$/gm, '').trim();
  return s || null;
}
function normalizeCosmeticName(n) {
  return String(n || '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
}
// Page hub → Map(nom normalisé → texte d'acquisition). Ne retient qu'un tableau s'il a une colonne
// visiblement dédiée (« Acquisition »/« Obtained »/« Bundle ») et une cellule de nom porteuse d'un
// wikilien NON-File (l'image a sa propre cellule `[[File:…]]`).
export function parseCosmeticAcquisitionTable(wt) {
  const out = new Map();
  for (const body of parseWikiTables(wt)) {
    const rows = parseTableRows(body);
    const header = rows.find((r) => r.header);
    if (!header) continue;
    const acqIdx = header.cells.findIndex((c) => /acquisition|obtained|bundle/i.test(c));
    if (acqIdx < 0) continue;
    for (const row of rows) {
      if (row.header || acqIdx >= row.cells.length) continue;
      // Une cellule de nom porte souvent 2 liens (`[[File:….png|…]]<br>[[Vrai Nom]]`) : on prend
      // le PREMIER lien qui n'est ni un fichier ni une catégorie, et sa partie affichée (après un
      // éventuel `|` de libellé) — jamais juste le 1er `[[…]]` trouvé (ce serait le File:).
      let name = null;
      for (const cell of row.cells) {
        for (const lm of cell.matchAll(/\[\[([^\]]+)\]\]/g)) {
          if (/^(file|category):/i.test(lm[1])) continue;
          name = lm[1].split('|').pop().trim();
          break;
        }
        if (name) break;
      }
      if (!name) continue;
      const acq = cleanCosmeticText(row.cells[acqIdx]);
      if (acq) out.set(normalizeCosmeticName(name), acq);
    }
  }
  return out;
}
export { normalizeCosmeticName };

// Noms de syndicat CANONIQUES (cf. SYNDICATE_VENDORS, src/syndicates.mjs — la même liste déjà
// vérifiée qui alimente l'onglet Syndicates) — un texte d'acquisition qui NOMME directement un
// syndicat (ex. l'ancre de section des Sigils, « Sigils#Ostron ») est un signal bien plus précis
// que le mot générique "syndicate"/"standing" déjà couvert plus bas ; le préfixe « The » est retiré
// (« The Perrin Sequence »→« Perrin Sequence ») pour matcher la forme courte utilisée par le wiki
// hors de son propre onglet Syndicates.
const SYNDICATE_NAME_RE = new RegExp(
  '\\b(' + Object.keys(SYNDICATE_VENDORS).map((n) => n.replace(/^The\s+/, '')).join('|') + ')\\b', 'i');

// ---------------------------------------------------------------------------------------------
// Moyen d'obtention à partir des signaux disponibles (le plus spécifique gagne) :
//   - `isTennogen` (champ Artists présent) ou texte évoquant Steam/« designed by » → TennoGen ;
//   - mot-clé du texte d'acquisition (Nightwave, Baro, Lich/Sister, Twitch, login, quête,
//     syndicat/nom de syndicat, Founders, Market) — vérifié sur des pages réelles (Ash Bai Hu Skin,
//     Excalibur Proto-Armor Skin, Amir Gemini Skin, Vengeful/Sisters Ephemera, cf. commit) ;
//   - à défaut, `name` contenant « Prime » sans texte d'acquisition = fourni avec l'accès à ce
//     Prime (page wiki inexistante pour ces skins, cf. Ash Prime Skin — repli vérifié, pas deviné) ;
//   - sinon 'other' (honnête : aucune des catégories sans table wiki dédiée — armor/emblem/
//     voidshell/auxiliary/operator_* — n'a de texte d'acquisition par objet, cf. technical-notes).
export function classifyCosmeticAcquisition({ name, description, acquisitionText, isTennogen }) {
  const acq = acquisitionText || '';
  const desc = description || '';
  if (isTennogen || /steam wallet|linked with steam|steam workshop/i.test(acq) || /designed by/i.test(desc)) return 'tennogen';
  if (/nightwave/i.test(acq)) return 'nightwave';
  if (/baro|void trader/i.test(acq)) return 'baro';
  if (/kuva lich|sisters? of parvos|\bsisters\b/i.test(acq)) return 'lich';
  if (/twitch/i.test(acq) || /twitch/i.test(desc)) return 'twitch';
  if (/login reward|daily tribute|anniversary/i.test(acq)) return 'login';
  if (/\bquest\b/i.test(acq)) return 'quest';
  if (/syndicate|standing/i.test(acq) || SYNDICATE_NAME_RE.test(acq)) return 'syndicate';
  if (/founder/i.test(acq)) return 'founders';
  if (/operation |\bevent\b/i.test(acq)) return 'event';
  if (/market|purchased for|available (?:for|in)/i.test(acq)) return 'market';
  if (!acq && /prime/i.test(name || '')) return 'prime_bundle';
  return 'other';
}

// Ensemble de mots normalisé (minuscule, tri alphabétique, jeton « default » retiré) — comparé par
// SET plutôt qu'une égalité de chaîne stricte, cf. `defaultCosmeticOwner` juste en dessous : le nom
// d'un cosmétique « Default » et celui de l'item catalogue correspondant n'ordonnent pas toujours
// leurs mots pareil (vérifié réel : cosmétique « Shade Prisma Skin » vs item catalogue « Prisma
// Shade », DE inverse l'ordre pour CE sentinel précis — aucune règle générale à en tirer, d'où la
// comparaison par ensemble plutôt qu'un simple strip+égalité qui aurait raté ce cas).
export function cosmeticWordKey(text) {
  return (text || '').split(/\s+/).map((w) => w.trim().toLowerCase()).filter((w) => w && w !== 'default').sort().join(' ');
}

// Possession IMPLICITE d'un cosmétique « Default » (le look STOCK, zéro acquisition) — 2026-09-10,
// signalé « les cosmetics de base (skin standard du railjack) ne sont pas cochés comme possédés ».
// Root cause structurelle, pas un bug de scan : DE ne trace JAMAIS la possession de « rien
// d'appliqué » dans `WeaponSkins` (l'inventaire n'y référence que les skins RÉELLEMENT choisis) —
// un import ne peut donc STRUCTURELLEMENT jamais cocher ces entrées, même via un futur correctif de
// parsing ; la seule façon honnête de les montrer possédées est de dériver la possession de
// l'équipement dont c'est le look par défaut, jamais un `user_cosmetic` explicite.
// Repli `null` (pas de possession implicite) pour toute kind SANS signal de possession fiable dans
// cet outil, jamais un « toujours possédé » deviné à l'aveugle :
//   - `armor` (dossier wiki source `WarframeDefaults/` — un piège vérifié : malgré son nom, ce
//     n'est PAS le look de base d'une Warframe, mais des pièces d'armure BUNDLED avec un skin
//     PRÉCIS et payant — ex. "Ember Pyraxis Shoulder Pads" vient avec le skin Deluxe Pyraxis, pas
//     avec Ember de base — les exclure structurellement (aucun `Default` de ce dossier n'entre ici,
//     `uniqueName.includes('Default')` seul ne suffit pas à les capter de toute façon) ;
//   - `landing_craft_livery` hors le Liset (chaque AUTRE coque — Mantis/Scimitar/Xiphos/Parallax/
//     Skaut/vaisseau Nightwave — est un déblocage quête/événement SÉPARÉ que cet outil ne trace
//     jamais, contrairement au Liset qui est le vaisseau de DÉPART gratuit de tout compte) ;
//   - `kubrow_collar`/`kaithe_tack`/`atomicycle_livery`/`holster` (aucune donnée de possession
//     d'accessoire/monture correspondante en base — K-Drive/Kaithe/Atomicycle jamais catalogués
//     comme équipement possédable, cf. CLAUDE.md).
// Retourne `{mode:'always'}` (toujours possédé, aucune vérification) ou `{mode:'item',words}`
// (possédé ssi un item catalogue de la BONNE catégorie a ce même `cosmeticWordKey`) ou
// `{mode:'species',species}` (possédé ssi le joueur a AU MOINS un compagnon de cette espèce) —
// `routes/cosmetics.mjs` (accès DB) résout `item`/`species` contre `user_item`.
export function defaultCosmeticOwner(kind, name, uniqueName, target) {
  if (!uniqueName || !uniqueName.includes('Default')) return null;
  if (kind === 'railjack_skin') return { mode: 'always' };
  if (kind === 'landing_craft_livery') {
    return uniqueName === '/Lotus/Upgrades/Skins/Liset/LisetSkinFlavourItemDefault' ? { mode: 'always' } : null;
  }
  if (kind === 'sentinel_skin' || kind === 'archwing_skin') {
    return { mode: 'item', words: cosmeticWordKey((name || '').replace(/\s+Skin$/i, '')) };
  }
  if (kind === 'necramech_skin') {
    return { mode: 'item', words: cosmeticWordKey((name || '').replace(/\s+Necramech\s+(Skin|Helmet)$/i, '')) };
  }
  // `fur_pattern` : SEULES Predasite/Vulpaphyla ont une entrée « Default » au catalogue (vérifié —
  // Kubrow/Kavat n'en ont structurellement aucune, plusieurs sous-races possibles sans motif
  // universel unique) ; `target` (déjà résolu à l'enrich, `petSpeciesTarget`) porte l'espèce.
  if (kind === 'fur_pattern' && target) return { mode: 'species', species: target };
  return null;
}
