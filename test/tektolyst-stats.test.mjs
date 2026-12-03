import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFocusSchoolStats, focusStatsPanelHTML, TEKTOLYST_MOD_SCHOOL, TEKTOLYST_MODS } from '../public/js/tektolyst-stats.mjs';

const slot = (name, effectText, rank = 5) => ({ slot: 's', rank, mod: { name }, effectText });

test('TEKTOLYST_MOD_SCHOOL / TEKTOLYST_MODS — 20 mods, 5 écoles à 4 mods chacune', () => {
  assert.equal(Object.keys(TEKTOLYST_MOD_SCHOOL).length, 20);
  assert.equal(Object.keys(TEKTOLYST_MODS).length, 20);
  const bySchool = {};
  for (const s of Object.values(TEKTOLYST_MOD_SCHOOL)) bySchool[s] = (bySchool[s] || 0) + 1;
  assert.deepEqual(bySchool, { Madurai: 4, Vazarin: 4, Naramon: 4, Unairu: 4, Zenurik: 4 });
});

test('computeFocusSchoolStats — mod sans conditionnel : base === full', () => {
  const modSlots = [slot('Evir-Ti', '+60% Operator Jump Height')];
  const { base, full, procs } = computeFocusSchoolStats(modSlots);
  assert.deepEqual(base, [{ label: 'Operator Jump Height', value: 60, unit: 'pct' }]);
  assert.deepEqual(full, base);
  assert.deepEqual(procs, []);
});

test('computeFocusSchoolStats — mod à 2 stats indépendantes (Vikla-Safor), aucune conditionnelle', () => {
  const modSlots = [slot('Vikla-Safor', '+30% Amp Fire Rate\n+30% Amp Ammo Efficiency')];
  const { base } = computeFocusSchoolStats(modSlots);
  assert.deepEqual(base.sort((a, b) => a.label.localeCompare(b.label)), [
    { label: 'Amp Ammo Efficiency', value: 30, unit: 'pct' },
    { label: 'Amp Fire Rate', value: 30, unit: 'pct' },
  ]);
});

test('computeFocusSchoolStats — bonus "for each Mod from a unique School" : base l\'ignore, full le compte (soi-même inclus)', () => {
  // Da-Ren (Vazarin) seul équipé : 1 école distincte (Vazarin) → bonus ignoré (target=school:Unairu, absent).
  const soloDaRen = [slot('Da-Ren', '+300 Operator Shields\n+30 bonus for each Unairu School Mod')];
  assert.deepEqual(computeFocusSchoolStats(soloDaRen).base, [{ label: 'Operator Shields', value: 300, unit: 'flat' }]);
  assert.deepEqual(computeFocusSchoolStats(soloDaRen).full, [{ label: 'Operator Shields', value: 300, unit: 'flat' }]); // 0 mod Unairu équipé → +0

  // + Sey-Taph (Unairu, flat, pas de bonus) équipé aux côtés de Da-Ren → 1 mod Unairu → +30 en full.
  const withUnairu = [
    slot('Da-Ren', '+300 Operator Shields\n+30 bonus for each Unairu School Mod'),
    slot('Sey-Taph', '+30% Void Sling Efficiency'),
  ];
  const r = computeFocusSchoolStats(withUnairu);
  assert.deepEqual(r.base.find((s) => s.label === 'Operator Shields'), { label: 'Operator Shields', value: 300, unit: 'flat' });
  assert.deepEqual(r.full.find((s) => s.label === 'Operator Shields'), { label: 'Operator Shields', value: 330, unit: 'flat' });
});

test('computeFocusSchoolStats — bonus "for each Mod from a unique School" : compte les écoles DISTINCTES (soi-même inclus)', () => {
  // Empazu-Shol (Unairu) seul → 1 école distincte (lui-même) → +2%.
  const solo = [slot('Empazu-Shol', '+12% Tauron Strike Initial Charge.\n+2% bonus for each Mod from a unique School')];
  assert.deepEqual(computeFocusSchoolStats(solo).full.find((s) => s.label === 'Tauron Strike Initial Charge'),
    { label: 'Tauron Strike Initial Charge', value: 12 + 2, unit: 'pct' });
  // + Da-Ren (Vazarin) + Evir-Ti (Naramon) → 3 écoles distinctes → +6%.
  const trio = [
    slot('Empazu-Shol', '+12% Tauron Strike Initial Charge.\n+2% bonus for each Mod from a unique School'),
    slot('Da-Ren', '+300 Operator Shields\n+30 bonus for each Unairu School Mod'),
    slot('Evir-Ti', '+60% Operator Jump Height'),
  ];
  assert.deepEqual(computeFocusSchoolStats(trio).full.find((s) => s.label === 'Tauron Strike Initial Charge'),
    { label: 'Tauron Strike Initial Charge', value: 12 + 3 * 2, unit: 'pct' });
});

test('computeFocusSchoolStats — mod proc (Hok-Kaal) : jamais sommé, dans procs seul', () => {
  const modSlots = [slot('Hok-Kaal', 'After using Void Mode, the next Amp attack deals x3.0 bonus damage (cooldown 5s)')];
  const { base, full, procs } = computeFocusSchoolStats(modSlots);
  assert.deepEqual(base, []);
  assert.deepEqual(full, []);
  assert.deepEqual(procs, [{ name: 'Hok-Kaal', text: 'After using Void Mode, the next Amp attack deals x3.0 bonus damage (cooldown 5s)' }]);
});

test('computeFocusSchoolStats — slots vides/sans mod ignorés', () => {
  const r = computeFocusSchoolStats([{ slot: 's1', mod: null }, { slot: 's2' }]);
  assert.deepEqual(r, { base: [], full: [], procs: [] });
  assert.deepEqual(computeFocusSchoolStats([]), { base: [], full: [], procs: [] });
  assert.deepEqual(computeFocusSchoolStats(undefined), { base: [], full: [], procs: [] });
});

test('focusStatsPanelHTML — aucun mod équipé → placeholder', () => {
  const html = focusStatsPanelHTML([]);
  assert.match(html, /Equip Focus School mods/);
});

test('focusStatsPanelHTML — pas de conditionnelle qui change le total → un seul .bstat, pas de duo', () => {
  const html = focusStatsPanelHTML([slot('Evir-Ti', '+60% Operator Jump Height')]);
  assert.ok(!html.includes('bstat-duo'));
  assert.ok(html.includes('data-cond="0"'));
  assert.ok(html.includes('Operator Jump Height'));
});

test('focusStatsPanelHTML — conditionnelle active (bonus > 0) → duo base/full avec toggle', () => {
  const html = focusStatsPanelHTML([
    slot('Da-Ren', '+300 Operator Shields\n+30 bonus for each Unairu School Mod'),
    slot('Sey-Taph', '+30% Void Sling Efficiency'),
  ]);
  assert.ok(html.includes('bstat-duo'));
  assert.ok(html.includes('bstat-cond-toggle'));
  assert.ok(html.includes('data-cond="0"') && html.includes('data-cond="1"'));
});

test('focusStatsPanelHTML — proc seul (aucune stat additive) → section "Conditional procs" toujours visible', () => {
  const html = focusStatsPanelHTML([slot('Talsek-An', 'Gain knockdown immunity. When knockdown is blocked, enter Void Mode for 3s (cooldown 7.5s)')]);
  assert.ok(html.includes('Conditional procs'));
  assert.ok(html.includes('Talsek-An'));
});
