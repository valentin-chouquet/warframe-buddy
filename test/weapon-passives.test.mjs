// test/weapon-passives.test.mjs — src/weapon-passives.mjs (module PUR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWeaponPassivesWiki } from '../src/weapon-passives.mjs';

// Fixture = extrait RÉEL de wiki.warframe.com/w/Weapons/Passives (relevé 2026-09-05, action=raw),
// couvrant les cas structurels vérifiés : multi-armes sur une ligne, plusieurs balises, balise
// double sur une clause (Incarnon), section « Under Question » qui doit être EXCLUE.
const FIXTURE = `{{!-!}}Primary=
<div class="tabber-borderless">
<tabber>

|-|Bow=
{| class="wikitable" style="width:100%"
! style="width:20%" | Weapon
! style="width:80%" | Passive
|-
| {{Weapon|Cernos Prime}}
|
* '''[Headshot]''' Deals '''+50%''' bonus damage on headshots.
* '''[On Kill]''' Ragdolls targets; bodies follow the projectile, damaging enemies in their path and pinning corpses to walls.
|-
| {{Weapon|Nagantaka}}, {{Weapon|Nagantaka Prime}}
|
* '''[Always Active]''' Guaranteed {{D|Impact}} proc.
* '''[Warframe Synergy]''' Innate '''1m''' punch through when wielded by {{WF|Garuda}} or {{WF|Garuda Prime}}.
|}
</tabber>
</div>

{{!-!}}Incarnon=
<div class="tabber-borderless">
<tabber>

|-|Melee=
{| class="wikitable" style="width:100%"
! style="width:20%" | Weapon
! style="width:80%" | Passive
|-
| {{Weapon|Innodem}}
|
* '''[Alternate Fire Gauge]''' '''[Alternate Fire]''' Increasing Melee Combo Count fills the Transmutation gauge.
|}
</tabber>
</div>

== Under Question ==
''Some mechanics may be present but are not clear enough to place in the main tables yet.''
{| class="wikitable sortable" style="width:100%"
! style="width:20%" | Weapon
! style="width:80%" | Question
|-
| {{Weapon|Kestrel Prime}}
| Base {{Weapon|Kestrel}} has knockdown on thrown hits; needs checking.
|}

== Passive Archetypes ==
''Weapons may appear in more than one archetype.''
`;

test('parseWeaponPassivesWiki — extrait tag+texte, nettoie le wikitexte', () => {
  const m = parseWeaponPassivesWiki(FIXTURE);
  assert.deepEqual(m.get('Cernos Prime'), [
    { tag: 'Headshot', text: 'Deals +50% bonus damage on headshots.' },
    { tag: 'On Kill', text: 'Ragdolls targets; bodies follow the projectile, damaging enemies in their path and pinning corpses to walls.' },
  ]);
});

test('parseWeaponPassivesWiki — une ligne à plusieurs armes partage le MÊME texte (Nagantaka/Nagantaka Prime)', () => {
  const m = parseWeaponPassivesWiki(FIXTURE);
  const expected = [
    { tag: 'Always Active', text: 'Guaranteed Impact proc.' },
    { tag: 'Warframe Synergy', text: 'Innate 1m punch through when wielded by Garuda or Garuda Prime.' },
  ];
  assert.deepEqual(m.get('Nagantaka'), expected);
  assert.deepEqual(m.get('Nagantaka Prime'), expected);
});

test('parseWeaponPassivesWiki — 2 balises sur une clause fusionnées ("Tag1 / Tag2")', () => {
  const m = parseWeaponPassivesWiki(FIXTURE);
  assert.deepEqual(m.get('Innodem'), [
    { tag: 'Alternate Fire Gauge / Alternate Fire', text: 'Increasing Melee Combo Count fills the Transmutation gauge.' },
  ]);
});

test('parseWeaponPassivesWiki — section "Under Question" EXCLUE (données non confirmées par le wiki lui-même)', () => {
  const m = parseWeaponPassivesWiki(FIXTURE);
  assert.equal(m.has('Kestrel Prime'), false);
  assert.equal(m.has('Kestrel'), false);
});

test('parseWeaponPassivesWiki — page inattendue (marqueur absent) → Map vide, jamais un crash', () => {
  assert.deepEqual(parseWeaponPassivesWiki('n\'importe quoi'), new Map());
  assert.deepEqual(parseWeaponPassivesWiki(''), new Map());
  assert.deepEqual(parseWeaponPassivesWiki(null), new Map());
});
