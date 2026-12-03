// Fixture = extrait RÉEL de `Module:Honorias/data` (?action=raw, capturé 2026-09-22 — la page
// `Honoria` elle-même a cessé de contenir des tableaux wikitexte, cf. src/honoria.mjs pour le
// détail de la réécriture), couvrant les formes de template/lien réellement rencontrées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHonoriaLua } from '../src/honoria.mjs';

const HONORIAS_LUA = `-- Honorias data table for [[WARFRAME]] titles.
local honoriaData = {
	["Disciple Founder"] = {
		_IgnoreEntry = true,
		Name = "Disciple Founder",
		Description = "Awarded for [[Founders|being with us from the beginning]].",
		Position = "Prefix",
		InternalName = "/Lotus/Types/Items/Titles/FounderLvl1Title",
		Tags = { "Founder" },
	},
	["Abyssal Thorn"] = {
		Name = "Abyssal Thorn",
		Description = "",
		Position = "Suffix",
		InternalName = "/Lotus/Types/Items/Titles/RoatheTitles/TitleDagath",
		Price = { ["Vainthorn"] = 75 },
		Tags = { "Roathe" },
	},
	["Seeker of Truth"] = {
		Name = "Seeker of Truth",
		Description = "Purchased from the [[Arbiters of Hexis]] at Rank 5 for {{sc|5000}}.",
		Position = "Prefix",
		InternalName = "/Lotus/Types/Items/Titles/HexisTitle",
		Tags = { "Syndicate" },
	},
	["Marty McFlea"] = {
		Name = "Marty McFlea",
		Description = "{{text||Collect a special piece of loot in [[Fables & Frontiers]].|hover=Obtain Sword of Greater Buttercutting on Day 2.}}",
		Position = "Suffix & Prefix",
		InternalName = "/Lotus/Types/Items/Titles/HexTitle",
		Tags = { "Boss Fight" },
	},
	["No Internal"] = {
		Name = "No Internal",
		Description = "Should never happen but must not crash if it does.",
		Position = "Suffix",
		Tags = { "Miscellaneous" },
	},
}

return honoriaData`;

test('parseHonoriaLua — extrait unique_name/nom/position/catégorie/requirement', () => {
  const rows = parseHonoriaLua(HONORIAS_LUA);
  const abyssal = rows.find((r) => r.name === 'Abyssal Thorn');
  assert.equal(abyssal.unique_name, '/Lotus/Types/Items/Titles/RoatheTitles/TitleDagath');
  assert.equal(abyssal.position, 'Suffix');
  assert.equal(abyssal.category, 'Purchase from La Cathédrale'); // tag Roathe → catégorie curée
  assert.equal(abyssal.requirement, null); // Description vide → null, jamais une chaîne vide
});
test('parseHonoriaLua — _IgnoreEntry exclu (titres retirés du rendu wiki)', () => {
  const rows = parseHonoriaLua(HONORIAS_LUA);
  assert.ok(!rows.some((r) => r.name === 'Disciple Founder'));
});
test('parseHonoriaLua — entrée sans InternalName exclue (garde-fou honnête, jamais un synthétique inventé)', () => {
  const rows = parseHonoriaLua(HONORIAS_LUA);
  assert.ok(!rows.some((r) => r.name === 'No Internal'));
});
test('parseHonoriaLua — tag Syndicate → catégorie Syndicates', () => {
  const rows = parseHonoriaLua(HONORIAS_LUA);
  const seeker = rows.find((r) => r.name === 'Seeker of Truth');
  assert.equal(seeker.category, 'Syndicates');
  assert.equal(seeker.requirement, 'Purchased from the Arbiters of Hexis at Rank 5 for 5000.'); // {{sc|5000}} + wikilien nettoyés
});
test('parseHonoriaLua — position composite (« Suffix & Prefix ») préservée telle quelle', () => {
  const rows = parseHonoriaLua(HONORIAS_LUA);
  const marty = rows.find((r) => r.name === 'Marty McFlea');
  assert.equal(marty.position, 'Suffix & Prefix');
});
test('parseHonoriaLua — template {{text||visible|hover=tooltip}} garde le 1er argument positionnel non nommé', () => {
  const rows = parseHonoriaLua(HONORIAS_LUA);
  const marty = rows.find((r) => r.name === 'Marty McFlea');
  assert.equal(marty.requirement, 'Collect a special piece of loot in Fables & Frontiers.');
});
test('parseHonoriaLua — Lua vide/invalide → tableau vide, jamais une exception', () => {
  assert.deepEqual(parseHonoriaLua(''), []);
  assert.deepEqual(parseHonoriaLua('n\'importe quoi'), []);
});
