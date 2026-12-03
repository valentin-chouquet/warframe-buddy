import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMissionsData, parseMissionTableNodes, resolveFarmLocations, farmLocationsFromWiki } from '../src/wiki-farm.mjs';

// Extrait réel de Module:Missions/data : un nœud normal (avec sous-tables NextNodes/PreviousNodes)
// et un nœud Railjack (plat). Le parseur doit gérer l'imbrication d'un niveau.
const LUA = `
local MissionData = {
  ["Nodes"] = {
    { Name = "Hellas", Link = "Hellas", Planet = "Mars", Type = "Exterminate", MinLevel = 8, MaxLevel = 10, InternalName = "SolNode58", NextNodes = { "Gradivus", "Olympus" }, PreviousNodes = { "Arval" } },
    { Name = "Ophelia", Planet = "Uranus", Type = "Survival", MinLevel = 24, MaxLevel = 29, NextNodes = { "Puck" } },
    { Name = "The Kuva Wytch", Planet = "Uranus Proxima", Type = "Skirmish + Assassinate", MinLevel = 65, MaxLevel = 70, IsRailjack = true },
  }
};
return MissionData`;

test('parseMissionsData : nœuds normaux (imbriqués) ET Railjack (plats)', () => {
  const m = parseMissionsData(LUA);
  assert.equal(m.size, 3);
  assert.deepEqual(m.get('hellas'), { node: 'Hellas', planet: 'Mars', type: 'Exterminate', minLevel: 8, maxLevel: 10 });
  assert.deepEqual(m.get('the kuva wytch'), { node: 'The Kuva Wytch', planet: 'Uranus Proxima', type: 'Skirmish + Assassinate', minLevel: 65, maxLevel: 70 });
});

test('parseMissionTableNodes : args du template, wikiliens & params nommés filtrés', () => {
  assert.deepEqual(
    parseMissionTableNodes("prose {{MissionTable|Hellas|[[Ophelia]]|note=x}} more"),
    ['Hellas', 'Ophelia'],
  );
  assert.deepEqual(parseMissionTableNodes('no template'), []);
});

test('resolveFarmLocations : {planet,node,type,level}, inconnus ignorés, dédup, ordre wiki', () => {
  const m = parseMissionsData(LUA);
  assert.deepEqual(
    resolveFarmLocations(['The Kuva Wytch', 'Unknownia', 'Hellas', 'Hellas'], m),
    [
      { planet: 'Uranus Proxima', node: 'The Kuva Wytch', type: 'Skirmish + Assassinate', level: '65–70' },
      { planet: 'Mars', node: 'Hellas', type: 'Exterminate', level: '8–10' },
    ],
  );
});

test('farmLocationsFromWiki : wikitext + carte → farm_locations', () => {
  const m = parseMissionsData(LUA);
  assert.deepEqual(
    farmLocationsFromWiki('{{MissionTable|Hellas|Ophelia}}', m),
    [
      { planet: 'Mars', node: 'Hellas', type: 'Exterminate', level: '8–10' },
      { planet: 'Uranus', node: 'Ophelia', type: 'Survival', level: '24–29' },
    ],
  );
});
