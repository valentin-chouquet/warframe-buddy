// test/bounty-wiki.test.mjs — src/bounty-wiki.mjs (parseur de la table curée communautaire
// « Objectives and Mission Types » du wiki, cf. commentaire d'en-tête du module). Fixture
// test/fixtures/bounty.wiki.txt = extrait RÉEL de wiki.warframe.com/w/Bounty?action=raw (section
// Zariman/Chrysalith, wikitext brut inchangé), suffisant pour couvrir toutes les formes de cellule
// « Mission Type » réellement rencontrées sur cette page (All, All avec cas particuliers, un type
// unique, plusieurs types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  parseWikiTable,
  extractHubTable,
  cleanWikiText,
  stripTierCounts,
  resolveMissionTypeCell,
  parseHubMissionObjectives,
} from '../src/bounty-wiki.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(join(__dirname, 'fixtures/bounty.wiki.txt'), 'utf8');
const ZARIMAN_TYPES = ['Exterminate', 'Mobile Defense', 'Void Armageddon', 'Void Cascade', 'Void Flood'];

test('cleanWikiText strips wikilinks/templates/bold and normalizes <br>', () => {
  assert.equal(cleanWikiText('[[Void Angel]]s'), 'Void Angels');
  assert.equal(cleanWikiText('[[Mastery Rank|progress]]'), 'progress');
  assert.equal(cleanWikiText("'''bold'''"), 'bold');
  assert.equal(cleanWikiText('{{Keybind|X}}text'), 'text');
  assert.equal(cleanWikiText('A<br />B'), 'A|SEP|B');
  assert.equal(cleanWikiText('a   b\n c'), 'a b c');
});

test('stripTierCounts removes digit/tier-count segments, keeps core phrase', () => {
  assert.equal(stripTierCounts('Close 3 (T1-2) / 6 (T3) / 9? (T4) / 12 (T5) Ruptures'), 'Close Ruptures');
  assert.equal(stripTierCounts('Kill 100 (T1-2) / 150 (T3) Enemies'), 'Kill Enemies');
  // Cellule RÉELLE de la fixture (test/fixtures/bounty.wiki.txt:44) : hyphen ASCII, pas le tiret
  // typographique « – » utilisé dans la seule PROSE d'introduction de la page (jamais dans une
  // cellule de table réelle).
  assert.equal(stripTierCounts('Find and activate 1 (T1-3) / 2 (T4-5) Lohk Surges'), 'Find and activate Lohk Surges');
});

test('resolveMissionTypeCell: "All" resolves to every real type', () => {
  assert.deepEqual(resolveMissionTypeCell('All', ZARIMAN_TYPES).sort(), [...ZARIMAN_TYPES].sort());
});

test('resolveMissionTypeCell: a single named type matches only itself (substring, case-insensitive)', () => {
  assert.deepEqual(resolveMissionTypeCell('Void Armageddon', ZARIMAN_TYPES), ['Void Armageddon']);
  assert.deepEqual(resolveMissionTypeCell('void flood', ZARIMAN_TYPES), ['Void Flood']);
});

test('resolveMissionTypeCell: "All (except X and Y)" excludes the named types', () => {
  const out = resolveMissionTypeCell('All (except Void Cascade and Void Flood)', ZARIMAN_TYPES).sort();
  assert.deepEqual(out, ['Exterminate', 'Mobile Defense', 'Void Armageddon']);
});

test('resolveMissionTypeCell: <br>-joined compound labels match every real type they mention (substring)', () => {
  const types = ['Exterminate', 'Defense', 'Assassination'];
  const out = resolveMissionTypeCell('Techrot Exterminate<br />Stage Defense', types).sort();
  assert.deepEqual(out, ['Defense', 'Exterminate']);
});

test('parseWikiTable parses header + rows from a raw wikitable block', () => {
  const wt = `{| class="wikitable"
! A !! B
|-
| style="text-align:left;" | v1
| v2
|-
| v3
| v4
|}`;
  const { header, rows } = parseWikiTable(wt);
  assert.deepEqual(header, ['A', 'B']);
  assert.deepEqual(rows, [['v1', 'v2'], ['v3', 'v4']]);
});

test('extractHubTable finds the Objectives and Mission Types table for the Zariman heading', () => {
  const tableWt = extractHubTable(FIXTURE, /^==Chrysalith Bounties/m);
  assert.ok(tableWt);
  assert.match(tableWt, /^\{\|/);
  assert.match(tableWt, /Zariman Mission Type/);
});

test('extractHubTable returns null when the heading is absent', () => {
  assert.equal(extractHubTable(FIXTURE, /^==Sanctum Anatomica Bounties/m), null);
});

test('parseHubMissionObjectives: real Zariman fixture — type-exclusive rows never leak into other types', () => {
  const byType = parseHubMissionObjectives(FIXTURE, /^==Chrysalith Bounties/m, ZARIMAN_TYPES);
  // Objectifs marqués "All" dans la fixture (Wake and Banish, Boost Melica's morale...) atterrissent
  // dans TOUS les types.
  assert.ok(byType.Exterminate.includes('Awaken a Dormant Void Angel and Defeat it'));
  assert.ok(byType['Void Armageddon'].includes('Awaken a Dormant Void Angel and Defeat it'));
  // Les lignes marquées "Void Armageddon" seul (fixture réelle) n'apparaissent QUE là.
  assert.ok(byType['Void Armageddon'].some((o) => /Collect Argozene Canisters/i.test(o)
    || /Kill Void Angels/i.test(o) || /Armament/i.test(o)));
  for (const t of ['Exterminate', 'Mobile Defense', 'Void Cascade', 'Void Flood']) {
    assert.ok(!byType[t].some((o) => /Armament Types Active/i.test(o)),
      `${t} must not carry the Void Armageddon-exclusive objective`);
  }
  // Les lignes marquées "Void Flood" seul (fixture réelle : "Fight Void Flood Efficiently") sont
  // exclusives à Void Flood.
  assert.ok(byType['Void Flood'].some((o) => /Ruptures/i.test(o)));
  for (const t of ['Exterminate', 'Mobile Defense', 'Void Armageddon', 'Void Cascade']) {
    assert.ok(!byType[t].some((o) => /Ruptures/i.test(o)),
      `${t} must not carry the Void Flood-exclusive Ruptures objective`);
  }
});

test('parseHubMissionObjectives: a row whose Bounty Name is the wiki\'s "?" placeholder is skipped '
  + '(2026-09-15, signalé "Collect Credits" proposé à tort sous Exterminate)', () => {
  const byType = parseHubMissionObjectives(FIXTURE, /^==Chrysalith Bounties/m, ZARIMAN_TYPES);
  for (const t of ZARIMAN_TYPES) {
    assert.ok(!byType[t].some((o) => /credit/i.test(o)),
      `${t} must not carry the unconfirmed "Collect ? (T?) Credits" placeholder row`);
  }
});

test('parseHubMissionObjectives returns {} when the table cannot be located', () => {
  assert.deepEqual(parseHubMissionObjectives('no table here', /^==Chrysalith Bounties/m, ZARIMAN_TYPES), {});
  assert.deepEqual(parseHubMissionObjectives(FIXTURE, /^==Nonexistent Hub/m, ZARIMAN_TYPES), {});
});
