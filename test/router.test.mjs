// test/router.test.mjs — Grammaire d'URL (public/js/router.mjs, module PUR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHash, formatRoute, sameRoute, ROUTE_TABS } from '../public/js/router.mjs';

// ---------- parseHash : cas nominaux ----------

test('hash vide → null (l’appelant décide du repli)', () => {
  assert.equal(parseHash(''), null);
  assert.equal(parseHash('#'), null);
  assert.equal(parseHash(undefined), null);
  assert.equal(parseHash(null), null);
});

test('onglet seul', () => {
  assert.deepEqual(parseHash('#home'), { kind: 'app', tab: 'home', sub: null, modal: null });
  assert.deepEqual(parseHash('arsenal'), { kind: 'app', tab: 'arsenal', sub: null, modal: null });
});

test('onglet + sous-onglet valide', () => {
  assert.deepEqual(parseHash('#arsenal/loadouts'), { kind: 'app', tab: 'arsenal', sub: 'loadouts', modal: null });
  assert.deepEqual(parseHash('#tasks/goals'), { kind: 'app', tab: 'tasks', sub: 'goals', modal: null });
});

test('modale d’objet et de modulaire', () => {
  assert.deepEqual(parseHash('#arsenal/items?item=42').modal, { type: 'item', id: 42 });
  assert.deepEqual(parseHash('#home?item=7').modal, { type: 'item', id: 7 });
  assert.deepEqual(parseHash('#arsenal/items?modular=3').modal, { type: 'modular', id: 3 });
  assert.deepEqual(parseHash('#arsenal/items?modular=new').modal, { type: 'modular', id: 'new' });
});

test('build partagé (prioritaire, court-circuite l’auth)', () => {
  const t = 'a'.repeat(32);
  assert.deepEqual(parseHash('#build=' + t), { kind: 'share', token: t });
  assert.equal(parseHash('#build=nothex'), null);
  assert.equal(parseHash('#build=' + 'a'.repeat(15)), null); // trop court
  assert.equal(parseHash('#build=' + 'a'.repeat(65)), null); // trop long
});

test('players : annuaire et dossier', () => {
  assert.deepEqual(parseHash('#players'), { kind: 'players', username: null });
  assert.deepEqual(parseHash('#players/Hugo'), { kind: 'players', username: 'Hugo' });
  assert.deepEqual(parseHash('#players/a%20b'), { kind: 'players', username: 'a b' });
});

// ---------- parseHash : états invalides (le cœur du sujet) ----------

test('onglet inconnu → null', () => {
  assert.equal(parseHash('#nope'), null);
  assert.equal(parseHash('#nope/loadouts?item=3'), null);
  assert.equal(parseHash('#__proto__'), null); // pas de faux positif via la chaîne de proto
  assert.equal(parseHash('#constructor'), null);
});

test('sous-onglet inconnu → ignoré, l’onglet reste valide', () => {
  assert.deepEqual(parseHash('#arsenal/bogus'), { kind: 'app', tab: 'arsenal', sub: null, modal: null });
  assert.deepEqual(parseHash('#home/loadouts'), { kind: 'app', tab: 'home', sub: null, modal: null }); // home n’a pas de sous-onglet
  assert.equal(parseHash('#arsenal/bogus?item=5').modal.id, 5); // la modale survit au sous-onglet cassé
});

test('id de modale invalide → pas de modale (jamais de NaN)', () => {
  for (const bad of ['0', '-1', '1.5', 'abc', '', '007', '1e3', '9999999999']) {
    assert.equal(parseHash(`#arsenal?item=${bad}`).modal, null, `item=${bad}`);
  }
  assert.equal(parseHash('#arsenal?modular=0').modal, null);
  assert.equal(parseHash('#arsenal?item=').modal, null);
});

test('%-séquence cassée → null plutôt qu’une exception', () => {
  assert.doesNotThrow(() => parseHash('#%E0%A4%A'));
  assert.equal(parseHash('#%E0%A4%A'), null);
  assert.doesNotThrow(() => parseHash('#arsenal?item=%E0%A4%A'));
  assert.equal(parseHash('#arsenal?item=%E0%A4%A').modal, null);
});

test('query bruitée ou dupliquée → dernière valeur, pas de crash', () => {
  assert.equal(parseHash('#arsenal?foo&item=9&bar=').modal.id, 9);
  assert.equal(parseHash('#arsenal?item=1&item=2').modal.id, 2);
});

// ---------- formatRoute ----------

test('formatRoute : canonique', () => {
  assert.equal(formatRoute({ kind: 'app', tab: 'arsenal', sub: 'loadouts' }), '#arsenal/loadouts');
  assert.equal(formatRoute({ kind: 'app', tab: 'home', sub: null }), '#home');
  assert.equal(formatRoute({ kind: 'app', tab: 'home', modal: { type: 'item', id: 12 } }), '#home?item=12');
  assert.equal(formatRoute({ kind: 'app', tab: 'arsenal', sub: 'items', modal: { type: 'modular', id: 'new' } }), '#arsenal/items?modular=new');
  assert.equal(formatRoute({ kind: 'players', username: 'a b' }), '#players/a%20b');
  assert.equal(formatRoute({ kind: 'players', username: null }), '#players');
  assert.equal(formatRoute({ kind: 'share', token: 'ff'.repeat(8) }), '#build=' + 'ff'.repeat(8));
});

test('formatRoute : entrée invalide → #home (jamais d’URL cassée)', () => {
  assert.equal(formatRoute(null), '#home');
  assert.equal(formatRoute({ kind: 'app', tab: 'nope' }), '#home');
  assert.equal(formatRoute({ kind: 'app', tab: 'toString' }), '#home');
  assert.equal(formatRoute({ kind: 'app', tab: 'home', sub: 'bogus' }), '#home'); // sous-onglet impossible → omis
  assert.equal(formatRoute({ kind: 'app', tab: 'arsenal', sub: 'bogus' }), '#arsenal');
  assert.equal(formatRoute({ kind: 'app', tab: 'home', modal: { type: 'item', id: 0 } }), '#home');
  assert.equal(formatRoute({ kind: 'app', tab: 'home', modal: { type: 'item', id: 'x' } }), '#home');
});

// ---------- aller-retour ----------

test('parse ∘ format = identité sur les hash canoniques', () => {
  const canon = [
    '#home', '#arsenal/items', '#arsenal/loadouts', '#arsenal/helminth', '#railjack',
    '#tasks/tasks', '#tasks/goals', '#alerts', '#alerts/cycles', '#alerts/circuit', '#syndicates',
    '#arsenal/liches', '#acquisition', '#admin', '#players', '#players/Hugo',
    '#home?item=3', '#arsenal/items?item=812', '#arsenal/items?modular=4', '#arsenal/items?modular=new',
    '#build=' + '0f'.repeat(8),
  ];
  for (const h of canon) assert.equal(formatRoute(parseHash(h)), h, h);
});

test('sameRoute compare le hash canonique', () => {
  assert.ok(sameRoute(parseHash('#arsenal/bogus'), parseHash('#arsenal')));
  // Alerts a 2 vrais sous-onglets routés (cycles/circuit — bounties a fusionné DANS cycles,
  // 2026-08-29) : un nom inconnu (ancien sous-onglet jamais routé, ou faute, ou bounties devenu
  // caduc) retombe silencieusement sur #alerts nu. Syndicates promu onglet principal a son propre
  // hash, distinct d'Alerts.
  assert.equal(formatRoute(parseHash('#alerts/bounties')), '#alerts');
  assert.equal(formatRoute(parseHash('#alerts/circuit')), '#alerts/circuit');
  assert.equal(formatRoute(parseHash('#alerts/syndicates')), '#alerts');
  assert.equal(formatRoute(parseHash('#syndicates')), '#syndicates');
  assert.ok(!sameRoute(parseHash('#arsenal'), parseHash('#arsenal/loadouts')));
});

test('tous les sous-onglets déclarés sont routables', () => {
  for (const [tab, subs] of Object.entries(ROUTE_TABS)) {
    for (const sub of subs) assert.deepEqual(parseHash(`#${tab}/${sub}`), { kind: 'app', tab, sub, modal: null });
  }
});
