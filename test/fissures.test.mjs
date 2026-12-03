import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFissures, eraRelicTiers, ERA_BY_TIER } from '../src/fissures.mjs';

const NODES = {
  SolNode741: { value: 'Koro (Kuva Fortress)', enemy: 'Grineer', type: 'Assault' },
  SolNode705: { value: 'Xini (Eris)', enemy: 'Infested', type: 'Interception' },
  CrewBattleNode519: { value: "Korm's Belt (Earth)", enemy: 'Grineer', type: 'Skirmish' },
};

// nowMs fixe. exp1 futur, expOld passé.
const NOW = 1_000_000;
const dt = (n) => ({ $date: { $numberLong: String(n) } });

const WS = {
  ActiveMissions: [
    { Node: 'SolNode741', Modifier: 'VoidT4', Hard: true, Activation: dt(NOW - 100), Expiry: dt(NOW + 5000) }, // Axi Steel Path
    { Node: 'SolNode705', Modifier: 'VoidT1', Activation: dt(NOW - 100), Expiry: dt(NOW + 3000) }, // Lith normal
    { Node: 'SolNode705', Modifier: 'VoidT1', Expiry: dt(NOW - 1) }, // expiré → écarté
    { Node: 'SolNodeUnknown', Modifier: 'VoidT1', Expiry: dt(NOW + 9000) }, // nœud inconnu → gardé (repli)
    { Node: 'SolNode705', Modifier: 'VoidZZ', Expiry: dt(NOW + 9000) }, // tier inconnu → écarté
  ],
  VoidStorms: [
    { Node: 'CrewBattleNode519', ActiveMissionTier: 'VoidT3', Expiry: dt(NOW + 4000) }, // Neo storm
  ],
};

test('parseFissures : mappe ères, flags acier/storm, résout nœuds, écarte expirés/tier inconnu', () => {
  const f = parseFissures(WS, NODES, NOW);
  // gardés : Axi SP, Lith, SolNodeUnknown (repli), Neo storm = 4
  assert.equal(f.length, 4);

  const axi = f.find((x) => x.node === 'SolNode741');
  assert.equal(axi.era, 'Axi');
  assert.equal(axi.steelPath, true);
  assert.equal(axi.storm, false);
  assert.equal(axi.nodeName, 'Koro');
  assert.equal(axi.planet, 'Kuva Fortress');
  assert.equal(axi.missionType, 'Assault');

  const storm = f.find((x) => x.storm);
  assert.equal(storm.era, 'Neo');
  assert.equal(storm.nodeName, "Korm's Belt");

  // nœud inconnu : repli sur l'id, planet vide
  const unk = f.find((x) => x.node === 'SolNodeUnknown');
  assert.equal(unk.nodeName, 'SolNodeUnknown');
  assert.equal(unk.planet, '');
});

test('parseFissures : tri par ordre d\'ère', () => {
  const eras = parseFissures(WS, NODES, NOW).map((x) => x.era);
  // Lith avant Neo avant Axi
  assert.ok(eras.indexOf('Lith') < eras.indexOf('Neo'));
  assert.ok(eras.indexOf('Neo') < eras.indexOf('Axi'));
});

test('eraRelicTiers : Omnia = 4 tiers, sinon lui-même', () => {
  assert.deepEqual(eraRelicTiers('Omnia'), ['Lith', 'Meso', 'Neo', 'Axi']);
  assert.deepEqual(eraRelicTiers('Axi'), ['Axi']);
  assert.equal(ERA_BY_TIER.VoidT6, 'Omnia');
});

test('parseFissures : worldState vide → tableau vide', () => {
  assert.deepEqual(parseFissures({}, NODES, NOW), []);
  assert.deepEqual(parseFissures(null, NODES, NOW), []);
});
