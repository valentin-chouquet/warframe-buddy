import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProximaNodes, proximaKey, proximaLabel } from '../src/proxima-nodes.mjs';

const SOLNODES = {
  SolNode10: { value: 'Cambria (Earth)', enemy: 'Grineer', type: 'Defense' },
  CrewBattleNode530: { value: "Kasio's Rest (Saturn)", enemy: 'Grineer', type: 'Skirmish' },
  CrewBattleNode502: { value: 'Sover Strait (Earth)', enemy: 'Grineer', type: 'Skirmish' },
  CrewBattleNode524: { value: 'Sovereign Grasp (Neptune)', enemy: 'Corpus', type: 'Volatile' },
  CrewBattleNodeBad: { value: 'no parens here' },
};

test('parseProximaNodes ne garde que les CrewBattleNode avec (planète)', () => {
  const s = parseProximaNodes(SOLNODES);
  assert.equal(s.size, 3);
  assert.ok(s.has(proximaKey('Saturn', "Kasio's Rest")));
  assert.ok(s.has(proximaKey('Earth', 'Sover Strait')));
  assert.ok(!s.has(proximaKey('Earth', 'Cambria')));       // star-chart normal exclu
});

test('parseProximaNodes tolère null/vide', () => {
  assert.equal(parseProximaNodes(null).size, 0);
  assert.equal(parseProximaNodes({}).size, 0);
});

test('proximaLabel requalifie un nœud Proxima', () => {
  const s = parseProximaNodes(SOLNODES);
  assert.equal(proximaLabel("Saturn/Kasio's Rest (Caches)", s), "Saturn Proxima/Kasio's Rest (Caches)");
  assert.equal(proximaLabel('Earth/Sover Strait (Caches)', s), 'Earth Proxima/Sover Strait (Caches)');
});

test('proximaLabel neutre hors Proxima', () => {
  const s = parseProximaNodes(SOLNODES);
  assert.equal(proximaLabel('Earth/Cambria (Defense)', s), 'Earth/Cambria (Defense)'); // star-chart
  assert.equal(proximaLabel('Lith H2 Relic', s), 'Lith H2 Relic');                     // pas de /
  assert.equal(proximaLabel('Grineer Manic', s), 'Grineer Manic');                     // ennemi
  assert.equal(proximaLabel('', s), '');
});

test('proximaLabel idempotent (déjà Proxima)', () => {
  const s = parseProximaNodes(SOLNODES);
  const once = proximaLabel("Saturn/Kasio's Rest (Caches)", s);
  assert.equal(proximaLabel(once, s), once);
});

test('proximaLabel neutre si Set vide', () => {
  assert.equal(proximaLabel("Saturn/Kasio's Rest (Caches)", new Set()), "Saturn/Kasio's Rest (Caches)");
});
