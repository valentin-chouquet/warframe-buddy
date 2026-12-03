import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuviriMap, moodsFromText, availableUnder, MOODS } from '../src/duviri-map.mjs';

// Extrait réduit de Map:Duviri (mêmes champs, mêmes formes que la page réelle).
const RAW = {
  mapImage: 'Duviri map with caves.png',
  mapBounds: [[0, 0], [4000, 4000]],
  origin: 'bottom-left',
  coordinateOrder: 'xy',
  categories: [
    { id: 'eevani', name: 'Eevani Farming Spots', color: '#a97000', symbol: '1', icon: 'File:EevaniMarker.png' },
    { id: 'yao_shrub', name: 'Yao Shrub Farming Spots', color: '#5100a9', symbol: '' },
    { id: 'somachord', name: 'Somachord', color: '#fff', icon: 'File:SomachordMarker.png' },
    { id: 'settings', name: 'Settings' },
    { id: 'tombstones', name: 'Tombstones' }, // déclarée, aucun marqueur → écartée
  ],
  markers: [
    {
      id: 'settings', categoryId: 'settings', position: [0, 0],
      popup: { title: 'ORIGIN', description: '', link: { url: '', label: '' } },
      config: { collectibleCategories: ['somachord'], enableSearch: 'true' },
    },
    {
      id: '266', categoryId: 'eevani', position: [1000, 3000],
      popup: {
        title: 'Archarbor',
        description: 'Around Archarbor, only available during Joy, Envy, and Sorrow mood spirals',
        link: { url: 'Eevani', label: 'Eevani' },
      },
    },
    {
      id: '260', categoryId: 'yao_shrub', position: [2000, 2000],
      popup: {
        title: 'Yao Shrub',
        description: 'Around Titan’s Rest, available during all moods',
        link: { url: 'Yao Shrub', label: 'Yao Shrub' },
        image: 'File:Image 2023-06-03 084116031.png',
      },
    },
    {
      id: '352', categoryId: 'somachord', position: [0, 4000],
      popup: { title: 'Below The Thunder  Somachord  N 3', description: '', link: { url: '', label: '' } },
    },
    { id: 'x', categoryId: 'unknown_cat', position: [10, 10], popup: {} }, // catégorie absente → écarté
    { id: 'y', categoryId: 'eevani', position: ['nope', 5] },              // position invalide → écarté
  ],
};

test('parseDuviriMap : bornes, origine retournée, pourcentages', () => {
  const m = parseDuviriMap(RAW);
  assert.equal(m.image, 'Duviri map with caves.png');
  assert.equal(m.width, 4000);
  assert.equal(m.height, 4000);

  const eevani = m.markers.find((k) => k.key === 'eevani:266');
  assert.equal(eevani.x, 25);   // 1000 / 4000
  assert.equal(eevani.y, 25);   // origine bas-gauche : (4000 - 3000) / 4000
  const soma = m.markers.find((k) => k.key === 'somachord:352');
  assert.equal(soma.x, 0);
  assert.equal(soma.y, 0);      // y=4000 en bas-gauche = tout en haut
});

test('parseDuviriMap : catégories nettoyées, settings écarté, vides retirées', () => {
  const m = parseDuviriMap(RAW);
  const ids = m.categories.map((c) => c.id);
  assert.deepEqual(ids, ['eevani', 'yao_shrub', 'somachord']);
  assert.equal(m.categories.find((c) => c.id === 'eevani').icon, 'EevaniMarker.png');
  assert.equal(m.categories.find((c) => c.id === 'yao_shrub').icon, null);
  assert.equal(m.categories.find((c) => c.id === 'eevani').count, 1);
});

test('parseDuviriMap : collectibleCategories vient du marqueur settings', () => {
  const m = parseDuviriMap(RAW);
  assert.equal(m.categories.find((c) => c.id === 'somachord').collectible, true);
  assert.equal(m.categories.find((c) => c.id === 'eevani').collectible, false);
  assert.equal(m.collectibleTotal, 1);
});

test('parseDuviriMap : marqueurs invalides écartés, clés stables', () => {
  const m = parseDuviriMap(RAW);
  assert.equal(m.markers.length, 3);
  assert.deepEqual(m.markers.map((k) => k.key).sort(), ['eevani:266', 'somachord:352', 'yao_shrub:260']);
});

test('parseDuviriMap : titre normalisé (espaces doubles, « N 3 » → « #3 »)', () => {
  const m = parseDuviriMap(RAW);
  assert.equal(m.markers.find((k) => k.key === 'somachord:352').title, 'Below The Thunder Somachord #3');
});

test('parseDuviriMap : image d’indice et lien wiki remontés', () => {
  const m = parseDuviriMap(RAW);
  const yao = m.markers.find((k) => k.key === 'yao_shrub:260');
  assert.equal(yao.img, 'Image 2023-06-03 084116031.png');
  assert.equal(yao.wiki, 'Yao Shrub');
  assert.equal(m.markers.find((k) => k.key === 'somachord:352').img, null);
});

test('moodsFromText : « only available during » seul déclenche la restriction', () => {
  assert.deepEqual(moodsFromText('only available during Joy, Envy, and Sorrow mood spirals'), ['joy', 'envy', 'sorrow']);
  assert.equal(moodsFromText('available during all moods'), null);
  assert.equal(moodsFromText('Appears when current Spiral is not Envy.'), null); // pas une disponibilité
  assert.equal(moodsFromText(''), null);
});

test('availableUnder : sans restriction = toujours', () => {
  assert.equal(availableUnder({ moods: null }, 'anger'), true);
  assert.equal(availableUnder({ moods: ['joy'] }, 'joy'), true);
  assert.equal(availableUnder({ moods: ['joy'] }, 'anger'), false);
  assert.equal(availableUnder({ moods: ['joy'] }, null), true); // humeur inconnue → on n'exclut rien
});

test('MOODS = les 5 humeurs de la Spirale', () => {
  assert.deepEqual(MOODS, ['joy', 'anger', 'envy', 'sorrow', 'fear']);
});

test('parseDuviriMap : origine top-left ne retourne pas y', () => {
  const m = parseDuviriMap({ ...RAW, origin: 'top-left' });
  assert.equal(m.markers.find((k) => k.key === 'eevani:266').y, 75);
});
