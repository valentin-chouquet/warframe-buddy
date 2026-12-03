// src/fissures.mjs — module PUR (testé test/fissures.test.mjs) : transforme le worldState
// brut de DE (oracle.browse.wf) en liste de Fissures Void exploitable par le front.
//
// Le worldState porte deux tableaux :
//   - `ActiveMissions[]` : Fissures classiques ET Acier (flag `Hard`). `Modifier` = ère (VoidT*).
//   - `VoidStorms[]`      : Void Storms (Railjack/Empyrean). `ActiveMissionTier` = ère. Jamais Acier.
// Les nœuds (SolNode… / CrewBattleNode…) sont résolus via solNodes.json (WFCD) :
//   { value: "Koro (Kuva Fortress)", enemy: "Grineer", type: "Assault" }.
//
// Sortie : objets plats, triés par ère puis expiration. Aucun accès DB/réseau ici — le serveur
// enrichit ensuite chaque fissure des reliques compatibles (cf. eraRelicTiers).

// Modifier / ActiveMissionTier → ère de relique. VoidT6 = « Omnia » (Kuva), accepte toute
// relique NON-Requiem (Lith/Meso/Neo/Axi). Requiem = Kuva Fortress « Requiem » fissures.
export const ERA_BY_TIER = {
  VoidT1: 'Lith',
  VoidT2: 'Meso',
  VoidT3: 'Neo',
  VoidT4: 'Axi',
  VoidT5: 'Requiem',
  VoidT6: 'Omnia',
};

// Ordre d'affichage des ères (comme la console in-game).
export const ERA_ORDER = ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem', 'Omnia'];

// Ère → tiers de reliques réellement compatibles. Omnia accepte les 4 tiers standard.
export function eraRelicTiers(era) {
  if (era === 'Omnia') return ['Lith', 'Meso', 'Neo', 'Axi'];
  return [era];
}

const ms = (v) => Number(v?.$date?.$numberLong) || 0;

// "Koro (Kuva Fortress)" → { nodeName: "Koro", planet: "Kuva Fortress" }. Sans parenthèses,
// tout part dans nodeName (planet vide).
function splitNode(value) {
  const s = String(value || '');
  const m = s.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return m ? { nodeName: m[1], planet: m[2] } : { nodeName: s, planet: '' };
}

// Construit un enregistrement de fissure normalisé, ou null si le nœud est inconnu / la
// fissure déjà expirée (nowMs fourni pour testabilité).
function makeFissure(raw, tierField, { steelPath, storm }, solNodes, nowMs) {
  const node = raw.Node;
  const tier = raw[tierField];
  const era = ERA_BY_TIER[tier];
  if (!node || !era) return null;
  const expiry = ms(raw.Expiry);
  if (expiry && expiry <= nowMs) return null; // déjà tournée
  const info = solNodes[node] || {};
  const { nodeName, planet } = splitNode(info.value);
  return {
    id: `${node}:${storm ? 'storm' : steelPath ? 'sp' : 'n'}`,
    node,
    nodeName: nodeName || node,
    planet,
    enemy: info.enemy || '',
    missionType: info.type || '',
    era,
    tier,
    steelPath: !!steelPath,
    storm: !!storm,
    activation: ms(raw.Activation) || null,
    expiry: expiry || null,
  };
}

// worldState brut + solNodes → liste de fissures triée. `nowMs` = horloge (défaut Date.now()).
export function parseFissures(ws, solNodes = {}, nowMs = Date.now()) {
  const out = [];
  for (const m of (Array.isArray(ws?.ActiveMissions) ? ws.ActiveMissions : [])) {
    const f = makeFissure(m, 'Modifier', { steelPath: !!m.Hard, storm: false }, solNodes, nowMs);
    if (f) out.push(f);
  }
  for (const s of (Array.isArray(ws?.VoidStorms) ? ws.VoidStorms : [])) {
    const f = makeFissure(s, 'ActiveMissionTier', { steelPath: false, storm: true }, solNodes, nowMs);
    if (f) out.push(f);
  }
  const rank = (f) => ERA_ORDER.indexOf(f.era);
  out.sort((a, b) => (rank(a) - rank(b)) || ((a.expiry || 0) - (b.expiry || 0)));
  return out;
}
