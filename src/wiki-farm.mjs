// Lieux de farm CURÉS des ressources, depuis les SOURCES DE DONNÉES du wiki (pas de scraping de
// HTML rendu). Deux entrées :
//   • la LISTE de nœuds recommandés = args du template {{MissionTable|nœud|nœud|…}} dans le
//     wikitext de la page ressource (curation éditoriale — n'existe nulle part ailleurs) ;
//   • la RÉSOLUTION nœud → planète/type/niveau = « Module:Missions/data » (table Lua que le wiki
//     lui-même utilise pour rendre {{MissionTable}} ; autoritaire, complète — Railjack/Proxima
//     compris, avec MinLevel/MaxLevel). Récupérée en `?action=raw`, pas de rendu HTML fragile.
// Les drops WFCD génériques (« Resource Caches » rotation C) sont TROMPEURS (Tellurium se farme en
// Archwing/Railjack) → cette table curée mène la section « Where to farm », distincte de la
// « Drop table » (chances WFCD). Module PUR (testé). Alimente resource.farm_locations à l'enrich.

// « Module:Missions/data » (texte Lua brut) → Map(nom de nœud minuscule → {node,planet,type,minLevel,maxLevel}).
// Chaque nœud = un enregistrement plat `{ Name = "…", Planet = "…", Type = "…", MinLevel = n, … }` ;
// on autorise UN niveau d'imbrication (NextNodes/PreviousNodes = { … }) dans le corps.
export function parseMissionsData(lua) {
  const map = new Map();
  const re = /\{\s*Name\s*=\s*"([^"]+)"(?:[^{}]|\{[^{}]*\})*\}/g;
  let m;
  while ((m = re.exec(lua || ''))) {
    const rec = m[0], name = m[1];
    const key = name.toLowerCase();
    if (map.has(key)) continue;
    const str = (k) => { const r = new RegExp(k + '\\s*=\\s*"([^"]*)"').exec(rec); return r ? r[1] : null; };
    const num = (k) => { const r = new RegExp(k + '\\s*=\\s*(-?\\d+)').exec(rec); return r ? Number(r[1]) : null; };
    map.set(key, { node: name, planet: str('Planet'), type: str('Type'), minLevel: num('MinLevel'), maxLevel: num('MaxLevel') });
  }
  return map;
}

// Noms de nœuds curés d'un wikitext : args positionnels de toutes les occurrences {{MissionTable|…}}
// (wikiliens [[…]] nettoyés, params nommés x=… ignorés).
export function parseMissionTableNodes(wt) {
  const out = [];
  for (const m of (wt || '').matchAll(/\{\{\s*MissionTable\s*\|([^}]*)\}\}/gi)) {
    for (const raw of m[1].split('|')) {
      const s = raw.replace(/\[\[|\]\]/g, '').trim();
      if (s && !s.includes('=')) out.push(s);
    }
  }
  return out;
}

// Nœuds + carte Missions → [{planet, node, type, level}] (rendu tableau « Where to farm »),
// ordre du wiki (déjà priorisé), dédupliqué ; nœuds inconnus de la carte ignorés.
export function resolveFarmLocations(nodeNames, missionsMap) {
  const seen = new Set(), out = [];
  for (const raw of nodeNames) {
    const hit = missionsMap.get(String(raw).toLowerCase());
    if (!hit || seen.has(hit.node)) continue;
    seen.add(hit.node);
    const level = (hit.minLevel != null && hit.maxLevel != null) ? `${hit.minLevel}–${hit.maxLevel}` : null;
    out.push({ planet: hit.planet, node: hit.node, type: hit.type, level });
  }
  return out;
}

// Raccourci enrich : wikitext ressource + carte Missions → farm_locations.
export function farmLocationsFromWiki(wt, missionsMap) {
  return resolveFarmLocations(parseMissionTableNodes(wt), missionsMap);
}
