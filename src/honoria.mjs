// src/honoria.mjs — catalogue des Honoria (titres cosmétiques préfixe/suffixe affichés sur le
// profil, cf. wiki.warframe.com/w/Honoria : « Honoria is a cosmetic title system. When selected,
// the player's chosen Honoria is displayed on their profile »). Module PUR (testé
// test/honoria.test.mjs). Onglet Acquisition → Glyphs & Honoria (2026-08-31, demandé).
//
// **Réécrit en entier (2026-09-22, signalé « il n'y a toujours que 5 honoria disponibles »)** :
// la page `Honoria` (`?action=raw`) ne contient plus de vrais tableaux wikitexte depuis une
// refonte du wiki — chaque section invoque désormais `{{#invoke:Honorias|buildHonoriaTable|
// tag=…}}`, qui RENDU côté serveur wiki (jamais visible dans le brut `?action=raw`). L'ex-parseur
// wikitexte (`parseHonoriaWiki`, regex sur des lignes `|- | X || Y || Z`) ne matchait donc plus
// RIEN — 0 ligne à chaque fetch, systématiquement, quel que soit le nombre de tentatives (vérifié :
// le fetch lui-même réussit, HTTP 200, contenu complet — c'est bien un problème de FORME, pas de
// réseau). Le garde-fou de plausibilité (cf. CLAUDE.md, correctif du même jour) a empêché que ce
// 0 systématique ne purge le catalogue davantage, mais ne pouvait évidemment pas le RESTAURER —
// d'où le symptôme "toujours 5" malgré ce garde-fou déjà en place.
//
// **Vraie source, trouvée en creusant** : `Module:Honorias/data` (`?action=raw` — un module Lua,
// PAS une page de prose) — celle que `buildHonoriaTable` consulte pour construire chaque tableau
// rendu. Structurée, stable, et **porte le VRAI `InternalName` DE pour CHAQUE entrée** (200/200
// vérifiées) — un progrès net sur l'ancien pipeline (scrape wikitexte + résolution séparée via
// `de-flavour-resolve.mjs`/`ExportFlavour.json`, qui ne couvrait que 173/199 = 87%) : plus besoin
// d'unique_name SYNTHÉTIQUE ni de 2ᵉ passe de résolution, la clé stable vient directement de la
// source. `parseHonoriaLua` remplace `parseHonoriaWiki`. Parsing par appariement d'accolades
// (`matchLuaRecords`/`luaStr`/`luaBool`/`luaArr`), même patron que `src/cosmetics.mjs`
// (`Module:Sigils/data`) — PAS le vrai parseur `luaparse` (optionnel, cf. scripts/enrich-
// official.mjs) : cette forme reste strictement plate, la regex suffit et ne dépend d'aucun
// paquet npm additionnel.

// `["Clé"] = { Champ = "valeur", ... },` → `{key, body}` par enregistrement. Copie volontaire de
// `matchLuaRecords`/`luaStr`/`luaBool` de src/cosmetics.mjs : garder ce module 100% indépendant
// (pas de cross-import, contrairement à `classifyCosmeticAcquisition` qui a une vraie raison
// d'importer `SYNDICATE_VENDORS` — un simple parseur Lua ne justifie pas un couplage entre 2
// domaines par ailleurs sans rapport).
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
// `Tags = { "Adversary", "Kuva" }` ou `Tags = {"Nightwave"}` → tableau de chaînes (ordre gardé,
// le 1er élément = la catégorie primaire, cf. TAG_CATEGORY).
function luaArr(body, field) {
  const m = new RegExp('\\b' + field + '\\s*=\\s*\\{([^}]*)\\}').exec(body);
  if (!m) return [];
  const out = [];
  const re = /"((?:\\.|[^"\\])*)"/g;
  let mm;
  while ((mm = re.exec(m[1]))) out.push(mm[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
  return out;
}

// Wikitexte brut (lien/gras/référence/template) → prose lisible. Vérifié contre les 6 formes de
// template/lien RÉELLEMENT présentes dans `Description` sur les 200 entrées du module (aucune
// autre forme observée) : `{{WF|Harrow}}`/`{{sc|5000}}`/`{{Resource|X}}`/`{{cc|X}}` (1 seul
// argument positionnel, visible = cet argument) et `{{text||Visible|hover=Tooltip}}` (2 pipes,
// 1er slot VIDE + slot nommé `hover=` à ignorer — le visible est le seul argument positionnel non
// vide et non nommé). Règle générale retenue : parmi les arguments d'un template, le PREMIER
// positionnel (pas nommé `clé=valeur`) non vide gagne — couvre les 2 formes d'un coup, sans cas
// spécial par nom de template.
function cleanHonoriaText(t) {
  if (t == null) return null;
  let s = String(t);
  s = s.replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  s = s.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => {
    const parts = inner.split('|').slice(1); // 0 = nom du template
    const visible = parts.find((p) => p && !/^[a-z][\w-]*=/i.test(p));
    return visible || '';
  });
  s = s.replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1'); // lien externe [http://url texte] → texte
  s = s.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1'); // wikilien
  s = s.replace(/'''?/g, '').replace(/<[^>]+>/g, '');
  s = s.replace(/[ \t]+/g, ' ').replace(/^\s+|\s+$/gm, '').trim();
  return s || null;
}

// Tag primaire (`Tags[0]`) → catégorie affichée, alignée sur la hiérarchie de sections `===`/`====`
// que la page `Honoria` présente encore (vérifié : la structure de sections a survécu à la refonte
// du wiki vers `{{#invoke}}`, seul le contenu des tableaux est devenu dynamique) — table CURÉE
// plutôt qu'un usage brut de `Tags[0]` (22 valeurs distinctes trouvées, trop fines pour un filtre
// utile : « Hunhow »/« KIM »/« Perita »/« Insign » n'ont chacune qu'1-3 entrées). `Tags[0]` inconnu
// → repli `Miscellaneous` (jamais une catégorie vide/inventée).
const TAG_CATEGORY = {
  Roathe: 'Purchase from La Cathédrale',
  Hunhow: 'Purchase from Pontis Tower',
  Syndicate: 'Syndicates',
  KIM: 'Syndicates',
  Nightwave: 'Syndicates',
  Adversary: 'Adversary System',
  Quest: 'Quests and Missions',
  "Follie's Hunt": 'Quests and Missions',
  Descendia: 'Quests and Missions',
  Perita: 'Quests and Missions',
  Archimedea: 'Quests and Missions',
  'Boss Fight': 'Quests and Missions',
  Focus: 'Focus',
  'Tektolyst Artifact': 'Focus',
  Mastery: 'Account Milestones',
  Insign: 'Miscellaneous',
  Prime: 'Miscellaneous',
  'Open World': 'Miscellaneous',
  Miscellaneous: 'Miscellaneous',
  Event: 'Events',
  Founder: 'Exclusive',
  Staff: 'Exclusive',
};

// `Module:Honorias/data` (Lua brut, `?action=raw`) → `[{unique_name,name,position,category,
// requirement}]`. `_IgnoreEntry=true` (5/200 : 4 paliers Founder + Staff) = titres que le wiki
// lui-même retire du rendu (`CodexSecret`+`ExcludeFromCodex`, plus obtenables) — exclus ici pour
// matcher ce qu'un joueur voit RÉELLEMENT sur la page (même filtre que l'ancien scrape, qui ne
// pouvait de toute façon capter que les lignes visibles du tableau rendu).
export function parseHonoriaLua(lua) {
  const out = [];
  for (const { key, body } of matchLuaRecords(lua)) {
    if (luaBool(body, '_IgnoreEntry')) continue;
    const unique_name = luaStr(body, 'InternalName');
    if (!unique_name) continue; // jamais vu en pratique (200/200 en ont un) — garde-fou honnête
    const tags = luaArr(body, 'Tags');
    out.push({
      unique_name,
      name: luaStr(body, 'Name') || key,
      position: luaStr(body, 'Position'),
      category: TAG_CATEGORY[tags[0]] || 'Miscellaneous',
      requirement: cleanHonoriaText(luaStr(body, 'Description')),
    });
  }
  return out;
}
