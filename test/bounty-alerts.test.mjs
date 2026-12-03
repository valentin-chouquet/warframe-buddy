import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierMissionTypeText, matchBountyAlertRule, matchAllBountyAlerts, bountyAlertSummary, BOUNTY_HUB_LABEL } from '../public/js/bounty-alerts.mjs';

const rescueTier = { tier: 3, missionType: 'Rescue', objective: 'Complete without being detected', node: 'Chrysalith' };
const hollvaniaNoMt = { tier: 5, missionType: null, objective: 'Excavate 400 cryotic', node: 'Exterminate: Scaldra' };

test('tierMissionTypeText: repli sur le nom du nœud quand missionType est null', () => {
  assert.equal(tierMissionTypeText(rescueTier), 'Rescue');
  assert.equal(tierMissionTypeText(hollvaniaNoMt), 'Exterminate: Scaldra');
  assert.equal(tierMissionTypeText(null), '');
});

test('matchBountyAlertRule : filtre vide = joker, chaque filtre posé est ET', () => {
  assert.equal(matchBountyAlertRule({}, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule({ hub: 'ZarimanSyndicate' }, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule({ hub: 'HexSyndicate' }, rescueTier, 'ZarimanSyndicate'), false);
  assert.equal(matchBountyAlertRule({ missionType: 'resc' }, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule({ missionType: 'ReScUe' }, rescueTier, 'ZarimanSyndicate'), true, 'insensible à la casse');
  assert.equal(matchBountyAlertRule({ missionType: 'defense' }, rescueTier, 'ZarimanSyndicate'), false);
  assert.equal(matchBountyAlertRule({ objective: 'detected' }, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule({ objective: 'excavate' }, rescueTier, 'ZarimanSyndicate'), false);
  assert.equal(matchBountyAlertRule({ minTier: 3 }, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule({ minTier: 4 }, rescueTier, 'ZarimanSyndicate'), false);
  // combinaison : tous les filtres doivent passer
  assert.equal(matchBountyAlertRule({ hub: 'ZarimanSyndicate', missionType: 'resc', minTier: 3 }, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule({ hub: 'ZarimanSyndicate', missionType: 'resc', minTier: 4 }, rescueTier, 'ZarimanSyndicate'), false);
});

test('matchBountyAlertRule : missionType matche via le repli nom-de-nœud (Höllvania sans missionType)', () => {
  assert.equal(matchBountyAlertRule({ missionType: 'exterminate' }, hollvaniaNoMt, 'HexSyndicate'), true);
  assert.equal(matchBountyAlertRule({ missionType: 'scaldra' }, hollvaniaNoMt, 'HexSyndicate'), true);
});

test('matchAllBountyAlerts : ignore les règles désactivées, annote chaque hit des règles qui matchent', () => {
  const zones = [
    { key: 'ZarimanSyndicate', syndicate: 'The Holdfasts', tiers: [rescueTier, { tier: 1, missionType: 'Defense', objective: 'Hold the zone', node: 'X' }] },
    { key: 'HexSyndicate', syndicate: 'The Hex', tiers: [hollvaniaNoMt] },
  ];
  const rules = [
    { id: 1, missionType: 'rescue', enabled: true },
    { id: 2, hub: 'HexSyndicate', enabled: true },
    { id: 3, missionType: 'defense', enabled: false }, // désactivée : ne doit jamais matcher
  ];
  const hits = matchAllBountyAlerts(rules, zones);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].zoneKey, 'ZarimanSyndicate');
  assert.deepEqual(hits[0].rules.map((r) => r.id), [1]);
  assert.equal(hits[1].zoneKey, 'HexSyndicate');
  assert.deepEqual(hits[1].rules.map((r) => r.id), [2]);
});

test('matchAllBountyAlerts : aucune règle active → tableau vide, jamais un crash sur zones vides', () => {
  assert.deepEqual(matchAllBountyAlerts([], []), []);
  assert.deepEqual(matchAllBountyAlerts([{ enabled: false }], [{ key: 'X', tiers: [rescueTier] }]), []);
  assert.deepEqual(matchAllBountyAlerts(null, null), []);
});

test('bountyAlertSummary : phrase courte reconstruite depuis les filtres posés, jamais vide', () => {
  assert.equal(bountyAlertSummary({}), 'Any bounty');
  assert.equal(bountyAlertSummary({ hub: 'HexSyndicate' }), BOUNTY_HUB_LABEL.HexSyndicate);
  assert.equal(
    bountyAlertSummary({ missionType: 'Rescue', minTier: 3 }),
    '"Rescue" mission · tier 3+',
  );
  assert.equal(
    bountyAlertSummary({ hub: 'ZarimanSyndicate', objective: 'Excavation' }),
    `${BOUNTY_HUB_LABEL.ZarimanSyndicate} · objective "Excavation"`,
  );
});

// Sélection globale avec exclusion (2026-09-14, demandé « possible de faire une sélection
// globale avec exclusion pour les bounties ») : « Any mission style/objective SAUF X »,
// matchAxis testé via matchBountyAlertRule (l'API publique), pas une fonction interne exposée.
test('matchBountyAlertRule : missionTypeExclude — matche tout SAUF les valeurs exclues (Any + exclusion)', () => {
  const voidCascade = { tier: 2, missionType: 'Void Cascade', objective: 'Use 6 Exolizers', node: 'X' };
  const rule = { missionTypeExclude: ['Void Cascade', 'Void Flood'] };
  assert.equal(matchBountyAlertRule(rule, rescueTier, 'ZarimanSyndicate'), true, 'Rescue pas dans la liste exclue → matche');
  assert.equal(matchBountyAlertRule(rule, voidCascade, 'ZarimanSyndicate'), false, 'Void Cascade exclu → ne matche pas');
  // insensible à la casse/substring, même normalisation que le match direct
  assert.equal(matchBountyAlertRule({ missionTypeExclude: ['void cascade'] }, voidCascade, 'ZarimanSyndicate'), false);
});

test('matchBountyAlertRule : objectiveExclude — même principe sur l\'objectif secondaire', () => {
  const rule = { objectiveExclude: ['excavate 400 cryotic'] };
  assert.equal(matchBountyAlertRule(rule, rescueTier, 'ZarimanSyndicate'), true);
  assert.equal(matchBountyAlertRule(rule, hollvaniaNoMt, 'HexSyndicate'), false);
});

test('matchBountyAlertRule : une valeur SPÉCIFIQUE prime toujours sur son exclusion (jamais les 2 en même temps en pratique, mais le code ne doit pas planter)', () => {
  assert.equal(matchBountyAlertRule({ missionType: 'rescue', missionTypeExclude: ['Rescue'] }, rescueTier, 'ZarimanSyndicate'), true);
});

test('bountyAlertSummary : exclusion affichée en toutes lettres, jamais confondue avec "Any bounty"', () => {
  assert.equal(
    bountyAlertSummary({ missionTypeExclude: ['Void Cascade', 'Void Flood'] }),
    'any mission except "Void Cascade", "Void Flood"',
  );
  assert.equal(
    bountyAlertSummary({ hub: 'ZarimanSyndicate', objectiveExclude: ['Excavation'] }),
    `${BOUNTY_HUB_LABEL.ZarimanSyndicate} · any objective except "Excavation"`,
  );
  // une valeur spécifique reste prioritaire sur l'affichage aussi
  assert.equal(bountyAlertSummary({ missionType: 'Rescue', missionTypeExclude: ['Rescue'] }), '"Rescue" mission');
});

// Exclusion étendue au palier minimum (2026-09-15, demandé « exclude plusieurs éléments de la
// même catégorie, seulement pour les 3 dernières colonnes » — Mission style/Objective/Minimum mob
// level, le hub reste hors de ce mécanisme) : « Any level SAUF le(s) palier(s) X, Y » — sémantique
// DIFFÉRENTE de missionTypeExclude/objectiveExclude (substring) : une liste de paliers EXACTS à
// écarter, pas un seuil inversé.
test('matchBountyAlertRule : minTierExclude — matche tout palier SAUF ceux exclus (Any level + exclusion)', () => {
  const rule = { minTierExclude: [2, 5] };
  assert.equal(matchBountyAlertRule(rule, rescueTier, 'ZarimanSyndicate'), true, 'tier 3 pas dans la liste exclue → matche');
  assert.equal(matchBountyAlertRule(rule, hollvaniaNoMt, 'HexSyndicate'), false, 'tier 5 exclu → ne matche pas');
});

test('matchBountyAlertRule : palier minimum SPÉCIFIQUE (seuil) prime toujours sur son exclusion', () => {
  assert.equal(matchBountyAlertRule({ minTier: 3, minTierExclude: [3] }, rescueTier, 'ZarimanSyndicate'), true);
});

test('bountyAlertSummary : exclusion de palier minimum affichée en toutes lettres', () => {
  assert.equal(
    bountyAlertSummary({ minTierExclude: [2, 5] }),
    'any level except "tier 2+", "tier 5+"',
  );
  // une valeur spécifique de palier reste prioritaire sur l'affichage aussi
  assert.equal(bountyAlertSummary({ minTier: 3, minTierExclude: [3] }), 'tier 3+');
});
