// test/warframe-passives.test.mjs — src/warframe-passives.mjs (module PUR). Fixtures = formes
// RÉELLES rencontrées en calibrant contre les 66 frames du catalogue (2026-09-05) : plain (Ash),
// tabber standard (Chroma), tabber SANS séparateur avant le 1ᵉʳ onglet (Volt), Excalibur/Excalibur
// Umbra (alias partagé, filtré par mention explicite), Augment/Bugs exclus, accolade non appariée
// résiliente (Uriel), infobox de compagnon annexe imbriquée abandonnée (Sevagoth/Khora).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePassiveContent, passiveTranscludeTarget, resolveWarframePassive,
  warframePassivePage, filterSharedPageEntries, WARFRAME_PASSIVE_ALIAS,
} from '../src/warframe-passives.mjs';

test('parsePassiveContent — bloc SANS tabber = un seul trait "Passive", inconditionnel', () => {
  const wt = `{{D|Slash}} procs inflicted by {{WF|Ash}}'s weapons deal '''25%''' more damage.\n*Works in [[Archwing]] missions.`;
  assert.deepEqual(parsePassiveContent(wt), [
    { tag: 'Passive', text: "Slash procs inflicted by Ash's weapons deal 25% more damage.\n*Works in Archwing missions.", unconditional: true },
  ]);
});

test('parsePassiveContent — tabber standard, plusieurs traits nommés, tous CONDITIONNELS', () => {
  const wt = `<div class="tabber-borderless" >\n{{#tag:tabber|\n{{!-!}} Dragon's Flight = \nExtra jump.\n\n{{!-!}} Element Cycling =\nCan alter element.\n}}</div>`;
  assert.deepEqual(parsePassiveContent(wt), [
    { tag: "Dragon's Flight", text: 'Extra jump.', unconditional: false },
    { tag: 'Element Cycling', text: 'Can alter element.', unconditional: false },
  ]);
});

test('parsePassiveContent — tabber SANS séparateur avant le 1er onglet (syntaxe stricte, ex. Volt)', () => {
  const wt = `Traveling builds static {{D|Electricity}} damage.\n\n<div class="tabber-borderless">\n{{#tag:tabber|Info =\n*Named Static Discharge.\n{{!-!}}Increasing Damage =\nMore info.\n}}</div>`;
  assert.deepEqual(parsePassiveContent(wt), [
    { tag: 'Passive', text: 'Traveling builds static Electricity damage.', unconditional: true },
    { tag: 'Info', text: '*Named Static Discharge.', unconditional: false },
    { tag: 'Increasing Damage', text: 'More info.', unconditional: false },
  ]);
});

test('parsePassiveContent — onglets « Augment »/« Bugs » EXCLUS (pas un vrai trait de jeu)', () => {
  const wt = `Real passive text before.\n\n{{#tag:tabber|\n{{!-!}} Augment = \n{{main|Some Mod}}\n{{!-!}} Bugs =\nKnown issue text.\n}}`;
  assert.deepEqual(parsePassiveContent(wt), [
    { tag: 'Passive', text: 'Real passive text before.', unconditional: true },
  ]);
});

test('parsePassiveContent — accolade `}}` NON appariée résiliente (ne désynchronise pas les templates suivants)', () => {
  const wt = `*Some text.\n}}\n*More with {{A|Infernalis}} ability link and {{M|Pressure Point}} mod link.`;
  assert.deepEqual(parsePassiveContent(wt), [
    { tag: 'Passive', text: '*Some text.\n\n*More with Infernalis ability link and Pressure Point mod link.', unconditional: true },
  ]);
});

test('parsePassiveContent — infobox de compagnon annexe imbriquée (résidu de tabber natif) → onglet DROPPÉ', () => {
  const wt = `Real prose.\n\n{{#tag:tabber|\n{{!-!}} Shadow =\nVanilla=WarframeInfobox|name=X\n{{!-!}} Claws =\nReal claws text.\n}}`;
  assert.deepEqual(parsePassiveContent(wt), [
    { tag: 'Passive', text: 'Real prose.', unconditional: true },
    { tag: 'Claws', text: 'Real claws text.', unconditional: false },
  ]);
});

test('passiveTranscludeTarget — {{Transclude|X}} → nom de sous-page ; texte direct → null', () => {
  assert.equal(passiveTranscludeTarget('{{Transclude|Ash/Abilities/Passive}}'), 'Ash/Abilities/Passive');
  assert.equal(passiveTranscludeTarget("Slash procs inflicted by Ash's weapons deal more damage."), null);
  assert.equal(passiveTranscludeTarget(null), null);
});

test('warframePassivePage / filterSharedPageEntries — Excalibur Umbra partage la page Excalibur, filtré par mention explicite', () => {
  assert.equal(warframePassivePage('Excalibur Umbra'), 'Excalibur');
  assert.equal(warframePassivePage('Ash'), 'Ash');
  assert.deepEqual(Object.keys(WARFRAME_PASSIVE_ALIAS), ['Excalibur Umbra']);
  const entries = [
    { tag: 'Swordsmanship', text: 'Excalibur and Excalibur Prime gain melee bonuses.', unconditional: false },
    { tag: "Umbra's Sentience", text: 'Excalibur Umbra exhibits sentience.', unconditional: false },
  ];
  assert.deepEqual(filterSharedPageEntries('Excalibur', entries), [entries[0]]);
  assert.deepEqual(filterSharedPageEntries('Excalibur Umbra', entries), [entries[1]]);
  assert.deepEqual(filterSharedPageEntries('Ash', entries), entries); // autre frame : inchangé
});

test('resolveWarframePassive — pipeline complet, transclusion résolue via la sous-page fournie', () => {
  const abilitiesWt = `{{WarframeTopNav}}\n==Passive==\n{{Transclude|Zephyr/Abilities/Passive}}\n\n==Abilities==\n...`;
  const subpageWt = `While airborne, {{WF|Zephyr}} falls slower and gains a '''150%''' [[Critical Chance]] bonus.`;
  assert.deepEqual(resolveWarframePassive('Zephyr', abilitiesWt, subpageWt), [
    { tag: 'Passive', text: 'While airborne, Zephyr falls slower and gains a 150% Critical Chance bonus.', unconditional: true },
  ]);
});

test('resolveWarframePassive — section Passive absente/page vide → []', () => {
  assert.deepEqual(resolveWarframePassive('X', '{{WarframeTopNav}}\n==Abilities==\n...', null), []);
  assert.deepEqual(resolveWarframePassive('X', null, null), []);
  assert.deepEqual(resolveWarframePassive('X', '{{Transclude|X/Abilities/Passive}}', null), []); // sous-page jamais résolue
});

test('resolveWarframePassive — Excalibur vs Excalibur Umbra, bout en bout depuis le wikitexte réel', () => {
  const abilitiesWt = `{{WarframeTopNav}}\n==Passive==\n{{Transclude|Excalibur/Abilities/Passive}}\n\n==Abilities==\n...`;
  const subpageWt = `<div class="tabber-borderless" >\n{{#tag:tabber|\n{{!-!}} Swordsmanship = \nExcalibur and Excalibur Prime has improved mastery.\n{{!-!}} Umbra's Sentience =\nExcalibur Umbra exhibits sentience.\n}}</div>`;
  assert.deepEqual(resolveWarframePassive('Excalibur', abilitiesWt, subpageWt), [
    { tag: 'Swordsmanship', text: 'Excalibur and Excalibur Prime has improved mastery.', unconditional: false },
  ]);
  assert.deepEqual(resolveWarframePassive('Excalibur Umbra', abilitiesWt, subpageWt), [
    { tag: "Umbra's Sentience", text: 'Excalibur Umbra exhibits sentience.', unconditional: false },
  ]);
});
