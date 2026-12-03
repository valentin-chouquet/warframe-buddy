// routes/bounty-alerts.mjs — CRUD des règles d'alerte de bounties (onglet Alerts → sous-onglet
// dédié « Bounty Alerts », 2026-09-13, demandé « configurer une alerte pour un style de mission /
// des objectifs secondaires spéciaux et un palier minimum »). Cette route ne porte QUE les règles
// elles-mêmes (scopées user.id) — le MATCH contre le cycle de bounties EN COURS est fait client-
// side (public/js/bounty-alerts.mjs, module PUR) contre le payload PUBLIC déjà servi par
// `GET /api/bounties` (routes/public.mjs), même principe que les favoris de nœud de Fissures.

// Clés de zone valides — DOIVENT rester synchro avec BOUNTY_ZONES/EntratiSyndicate (server.mjs
// getBounties). Petite duplication assumée (même famille que les autres petites tables de
// constantes dupliquées front↔serveur du projet, ex. POLARITIES). **Bug réel corrigé (2026-09-14,
// trouvé en creusant « cetus : afficher plutôt la liste avec le nom »)** : `CetusSyndicate` avait
// été ajouté au hub-select du front (`BOUNTY_HUB_LABEL`, public/js/bounty-alerts.mjs) et au
// catalogue serveur (`bountyCatalog`) le même jour, mais JAMAIS ici — choisir Cetus dans le
// formulaire posait silencieusement `hub:null` (« Any hub ») à l'enregistrement, sans erreur ni
// avertissement, la sélection de l'utilisateur disparaissant sans trace. **Cetus remplacé par
// Deimos (2026-09-15, demandé)** : `EntratiSyndicate` (Necralisk · Cambion Drift, cf. server.mjs
// `deimosBountyZone`) prend la place de `CetusSyndicate`.
const VALID_HUBS = new Set(['ZarimanSyndicate', 'EntratiLabSyndicate', 'HexSyndicate', 'EntratiSyndicate']);
const MAX_LABEL = 60;
const MAX_TEXT = 60; // mission_type / objective : sous-chaîne cherchée, pas besoin de plus long
// Plafond GÉNÉREUX, pas un compte exact (2026-09-15, adapté au hub) : Zariman/Cavia s'arrêtent à
// 5 paliers, Höllvania à 7 — mais Deimos (`deimosBountyZone`, server.mjs) tire son nombre de
// paliers du worldstate LIVE (`SyndicateMissions[…].Jobs`), PAS d'un catalogue figé comme les 3
// autres zones (9 au moment d'écrire ceci) — le vrai plafond n'est donc pas une constante connue à
// l'avance. Même esprit que MAX_EXCLUDE juste en dessous : une marge large plutôt qu'un chiffre
// collé à l'état actuel du jeu, qui redeviendrait faux au moindre ajustement DE côté Deimos.
const MAX_TIER = 20;
const MAX_EXCLUDE = 40; // large marge (le hub le plus riche, Höllvania, a 9 types/11 objectifs)

function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, max);
  return s || null;
}

function cleanHub(v) {
  return typeof v === 'string' && VALID_HUBS.has(v) ? v : null;
}

function cleanMinTier(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n)) return null;
  return Math.min(MAX_TIER, Math.max(1, n));
}

// Sélection globale avec exclusion (2026-09-14, demandé « possible de faire une sélection
// globale avec exclusion pour les bounties ») : liste de valeurs à EXCLURE quand le champ
// SPÉCIFIQUE correspondant (mission_type/objective) est vide — « Any mission style sauf Void
// Cascade et Void Flood ». Nettoyée comme `cleanText` (même longueur/troncature) par entrée,
// dédupliquée (insensible casse, garde la 1ʳᵉ graphie) et plafonnée en nombre — jamais une
// liste illimitée côté requête. `[]`/absence → NULL en base (pas de ligne "exclude" vide à
// traîner), jamais une chaîne JSON "[]" qui compliquerait `ruleToJson`/le matching pour rien.
function cleanExcludeList(v) {
  if (!Array.isArray(v)) return null;
  const seen = new Set();
  const out = [];
  for (const raw of v) {
    const s = cleanText(raw, MAX_TEXT);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= MAX_EXCLUDE) break;
  }
  return out.length ? JSON.stringify(out) : null;
}

function parseExcludeList(raw) {
  if (!raw) return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; }
  catch { return []; }
}

// Même mécanique d'exclusion, étendue au palier minimum (2026-09-15, demandé « exclude plusieurs
// éléments de la même catégorie, seulement pour les 3 dernières colonnes » — Mission style/
// Objective/Minimum mob level ; le hub reste hors de ce mécanisme). Chaque entrée doit être un
// palier VALIDE (1..MAX_TIER) — contrairement à mission_type/objective (texte libre), une valeur
// hors bornes n'a aucun sens à traîner en base, aussi silencieusement écartée plutôt qu'une erreur.
function cleanMinTierExcludeList(v) {
  if (!Array.isArray(v)) return null;
  const seen = new Set();
  const out = [];
  for (const raw of v) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > MAX_TIER) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out.length ? JSON.stringify(out) : null;
}

// Résout {missionType, missionTypeExclude} depuis le body reçu (ou la ligne existante en édition
// partielle) — un axe (type OU objectif) ne peut JAMAIS porter les 2 formes à la fois : poser une
// valeur spécifique vide silencieusement son exclusion, et vice-versa (le front les bascule déjà
// mutuellement, ce garde-fou serveur ne fait que refuser toute confiance aveugle dans le client).
function resolveAxis(b, keySpecific, keyExclude, curSpecific, curExclude) {
  const hasSpecific = keySpecific in b;
  const hasExclude = keyExclude in b;
  let specific = hasSpecific ? cleanText(b[keySpecific], MAX_TEXT) : curSpecific;
  let exclude = hasExclude ? cleanExcludeList(b[keyExclude]) : curExclude;
  // Une valeur spécifique POSÉE dans CETTE requête prime et efface toute exclusion (même déjà en
  // base) ; une exclusion POSÉE dans CETTE requête (et aucune valeur spécifique fournie en même
  // temps) efface la valeur spécifique existante — l'un ou l'autre, jamais les deux ensemble.
  if (hasSpecific && specific) exclude = null;
  else if (hasExclude && exclude) specific = null;
  return { specific, exclude };
}

// Même garde-fou/convention que `resolveAxis` ci-dessus, mais spécialisé pour le palier minimum
// (numérique, validation par bornes 1..MAX_TIER — pas `cleanText`).
function resolveMinTierAxis(b, curSpecific, curExclude) {
  const hasSpecific = 'minTier' in b;
  const hasExclude = 'minTierExclude' in b;
  let specific = hasSpecific ? cleanMinTier(b.minTier) : curSpecific;
  let exclude = hasExclude ? cleanMinTierExcludeList(b.minTierExclude) : curExclude;
  if (hasSpecific && specific != null) exclude = null;
  else if (hasExclude && exclude) specific = null;
  return { specific, exclude };
}

function ruleToJson(r) {
  return {
    id: r.id,
    label: r.label || '',
    hub: r.hub || null,
    missionType: r.mission_type || null,
    // Exclusion — n'a de sens que quand le champ spécifique est vide (« Any »), donc jamais
    // exposée en même temps qu'une valeur spécifique (cohérent avec l'écriture, cf. plus bas :
    // les 2 champs d'un même axe se vident mutuellement à chaque save).
    missionTypeExclude: r.mission_type ? [] : parseExcludeList(r.mission_type_exclude),
    objective: r.objective || null,
    objectiveExclude: r.objective ? [] : parseExcludeList(r.objective_exclude),
    minTier: r.min_tier ?? null,
    minTierExclude: r.min_tier != null ? [] : parseExcludeList(r.min_tier_exclude),
    enabled: !!r.enabled,
  };
}

export async function handle(ctx, req, res, seg, method, url, user) {
  const { json, db, readBody } = ctx;
  if (seg[0] !== 'bounty-alerts') return;

  // GET /api/bounty-alerts — toutes les règles de l'utilisateur.
  if (!seg[1] && method === 'GET') {
    const rows = db.prepare('SELECT * FROM user_bounty_alert WHERE user_id=? ORDER BY id').all(user.id);
    return json(res, { rules: rows.map(ruleToJson) });
  }

  // POST /api/bounty-alerts — crée une règle. Au moins UN filtre doit être posé (hub/mission
  // type/exclusion de type/objectif/exclusion d'objectif/palier minimum/exclusion de palier)
  // sinon elle matcherait tout, jamais utile et jamais voulu.
  if (!seg[1] && method === 'POST') {
    const b = await readBody(req);
    const label = cleanText(b.label, MAX_LABEL) || '';
    const hub = cleanHub(b.hub);
    const { specific: missionType, exclude: missionTypeExclude } = resolveAxis(b, 'missionType', 'missionTypeExclude', null, null);
    const { specific: objective, exclude: objectiveExclude } = resolveAxis(b, 'objective', 'objectiveExclude', null, null);
    const { specific: minTier, exclude: minTierExclude } = resolveMinTierAxis(b, null, null);
    if (!hub && !missionType && !missionTypeExclude && !objective && !objectiveExclude && minTier == null && !minTierExclude) {
      return json(res, { error: 'At least one filter (hub, mission type, objective or minimum tier) is required.' }, 400);
    }
    const enabled = b.enabled === false ? 0 : 1;
    const info = db.prepare(`INSERT INTO user_bounty_alert(user_id,label,hub,mission_type,mission_type_exclude,objective,objective_exclude,min_tier,min_tier_exclude,enabled,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(user.id, label, hub, missionType, missionTypeExclude, objective, objectiveExclude, minTier, minTierExclude, enabled, new Date().toISOString());
    const row = db.prepare('SELECT * FROM user_bounty_alert WHERE id=?').get(info.lastInsertRowid);
    return json(res, { rule: ruleToJson(row) });
  }

  // Au-delà : opérations sur une règle précise (vérif de propriété systématique).
  const ruleId = Number(seg[1]);
  const rule = Number.isInteger(ruleId) ? db.prepare('SELECT * FROM user_bounty_alert WHERE id=? AND user_id=?').get(ruleId, user.id) : null;
  if (!rule) return json(res, { error: 'unknown rule' }, 404);

  // PUT /api/bounty-alerts/:id — met à jour un ou plusieurs champs (clés absentes préservées,
  // même convention que PUT /api/fissures/pref/:node). Même garde-fou « au moins un filtre ».
  if (!seg[2] && method === 'PUT') {
    const b = await readBody(req);
    const label = 'label' in b ? (cleanText(b.label, MAX_LABEL) || '') : rule.label;
    const hub = 'hub' in b ? cleanHub(b.hub) : rule.hub;
    const { specific: missionType, exclude: missionTypeExclude } = resolveAxis(b, 'missionType', 'missionTypeExclude', rule.mission_type, rule.mission_type_exclude);
    const { specific: objective, exclude: objectiveExclude } = resolveAxis(b, 'objective', 'objectiveExclude', rule.objective, rule.objective_exclude);
    const { specific: minTier, exclude: minTierExclude } = resolveMinTierAxis(b, rule.min_tier, rule.min_tier_exclude);
    if (!hub && !missionType && !missionTypeExclude && !objective && !objectiveExclude && minTier == null && !minTierExclude) {
      return json(res, { error: 'At least one filter (hub, mission type, objective or minimum tier) is required.' }, 400);
    }
    const enabled = 'enabled' in b ? (b.enabled ? 1 : 0) : rule.enabled;
    db.prepare(`UPDATE user_bounty_alert SET label=?, hub=?, mission_type=?, mission_type_exclude=?, objective=?, objective_exclude=?, min_tier=?, min_tier_exclude=?, enabled=?
      WHERE id=? AND user_id=?`)
      .run(label, hub, missionType, missionTypeExclude, objective, objectiveExclude, minTier, minTierExclude, enabled, ruleId, user.id);
    const row = db.prepare('SELECT * FROM user_bounty_alert WHERE id=?').get(ruleId);
    return json(res, { rule: ruleToJson(row) });
  }

  // DELETE /api/bounty-alerts/:id
  if (!seg[2] && method === 'DELETE') {
    db.prepare('DELETE FROM user_bounty_alert WHERE id=? AND user_id=?').run(ruleId, user.id);
    return json(res, { ok: true });
  }
}
