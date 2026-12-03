// Nœuds Empyrean (Proxima) — dérivés de la SOURCE, jamais devinés.
//
// Les drops WFCD étiquettent les caches d'Empyrean sur leur planète de BASE :
// « Saturn/Kasio's Rest (Caches) », sans le mot « Proxima ». Ambigu avec le star-chart
// normal (un joueur croit y aller par la carte des étoiles alors que c'est une mission
// Railjack). La seule source qui distingue les deux = WFCD solNodes : les nœuds Proxima y
// vivent sous des clés `CrewBattleNode*` (≠ `SolNode*` du star-chart), MAIS leur `value`
// = « Kasio's Rest (Saturn) » ne porte PAS « Proxima ». On tire donc la liste du PRÉFIXE DE
// CLÉ, puis on requalifie « Saturn » → « Saturn Proxima » dans les lieux de drop à l'enrich.

const CREW_NODE = /^CrewBattleNode/;
const NAME_PLANET = /^(.*?)\s*\(([^)]+)\)\s*$/;   // « Kasio's Rest (Saturn) » → nom, planète

// Clé de comparaison insensible à la casse « planète|nœud » (appariement planète ET nœud pour
// écarter une homonymie improbable sur une autre planète).
export function proximaKey(planet, node) {
  return `${String(planet).trim().toLowerCase()}|${String(node).trim().toLowerCase()}`;
}

// solNodes WFCD → Set de clés « planète|nœud » qui sont des nœuds Proxima.
export function parseProximaNodes(solNodes) {
  const set = new Set();
  for (const [key, v] of Object.entries(solNodes || {})) {
    if (!CREW_NODE.test(key)) continue;
    const m = NAME_PLANET.exec((v && v.value) || '');
    if (!m) continue;
    set.add(proximaKey(m[2], m[1]));
  }
  return set;
}

// Requalifie un lieu de drop « Planète/Nœud (descripteur) » en « Planète Proxima/… » si le nœud
// est Proxima. Neutre sur : lieu vide, sans « / » (nom d'ennemi/boss), déjà « … Proxima », ou
// nœud absent du Set. Le nom de nœud comparé = tout ce qui précède le premier descripteur
// entre parenthèses (« Kasio's Rest (Caches) » → « Kasio's Rest »).
export function proximaLabel(location, proximaSet) {
  if (!location || !proximaSet || !proximaSet.size) return location;
  const slash = location.indexOf('/');
  if (slash < 0) return location;
  const planet = location.slice(0, slash).trim();
  if (/\bProxima$/i.test(planet)) return location;
  const rest = location.slice(slash + 1);
  const node = rest.replace(/\s*\(.*$/, '').trim();
  if (!proximaSet.has(proximaKey(planet, node))) return location;
  return `${planet} Proxima/${rest}`;
}
