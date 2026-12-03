// scripts/audit-base-stats.mjs — Vérifie l'exactitude des `item.base_stats` capturées à l'enrich
// en les recroisant avec les données WFCD autoritaires. Attrape la classe de bug « Acceltra »
// (coup direct périmé dans `attacks` → total de dégâts faux) AVANT qu'elle n'atteigne le readout.
//
// À lancer après chaque `npm run enrich` :
//   node --experimental-sqlite scripts/audit-base-stats.mjs
//   WF_DB_PATH=/chemin/copie.db node --experimental-sqlite scripts/audit-base-stats.mjs
//
// Sort une ligne par écart suspect, groupé par catégorie. Zéro écriture (lecture seule).
// Les cas BÉNINS connus (armes multi-mode / à charge, procs AoE séparés) sont annotés, pas
// masqués : un nouvel écart NON annoté = à investiguer (probable régression de données).

import { getDb } from '../src/db.mjs';

const WFCD = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json';
const WEAPON_FILES = ['Primary', 'Secondary', 'Melee', 'Arch-Gun', 'Arch-Melee'];
const COMPANION_FILES = ['Sentinels', 'Pets', 'Archwing', 'SentinelWeapons'];

// Écarts bénins connus (vérifiés wiki) : armes où le « total » WFCD ne correspond pas au coup de
// base de l'arsenal pour une raison légitime, PAS une donnée fausse. Clé = nom, valeur = raison.
const KNOWN_BENIGN = {
  Sporothrix: 'AoE = proc séparé (total WFCD = coup direct seul ; stored inclut la radiale)',
  'Coda Sporothrix': 'AoE = proc séparé (idem Sporothrix)',
  Grimoire: 'tir primaire = 100 Electricity (WFCD `damage` périmé montre impact/slash ; stored correct)',
  Evensong: 'arme à charge : quick shot 325 vs charged 500 (convention arsenal à confirmer in-game)',
};

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'wf-tracker-audit' } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}
async function loadWfcd(files) {
  const map = new Map();
  for (const f of files) {
    for (const w of await fetchJson(`${WFCD}/${f}.json`)) if (!map.has(w.name)) map.set(w.name, w);
  }
  return map;
}

const sum = (o) => Object.values(o || {}).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
// Égalité tolérante : écart absolu sous max(tol, 2 % de la référence).
const near = (a, b, tol) => a != null && b != null && Math.abs(a - b) <= Math.max(tol, Math.abs(b) * 0.02);

async function main() {
  const db = getDb();
  const [weapons, companions] = await Promise.all([loadWfcd(WEAPON_FILES), loadWfcd(COMPANION_FILES)]);
  const wfFrames = await loadWfcd(['Warframes']);
  const rows = db.prepare('SELECT name, category, base_stats FROM item WHERE base_stats IS NOT NULL').all();

  const flags = { gun: [], frame: [], companion: [] };
  let counts = { gun: 0, frame: 0, companion: 0 };

  for (const r of rows) {
    const b = JSON.parse(r.base_stats);
    if (b.kind === 'frame') {
      // Frame jouable (Warframes.json) : rang 30 = WFCD rang 0 + bonus plats +100/+100/+50 ;
      // Necramech (MechSuits) + companions gardent le WFCD BRUT (pas de bonus vérifié).
      const wf = wfFrames.get(r.name);
      const comp = companions.get(r.name);
      if (wf && r.category === 'Warframe') {
        counts.frame++;
        const bad = [];
        const chk = (lab, got, exp, wfcd) => { if (got != null && Math.abs(got - exp) > 1) bad.push(`${lab} ${got} vs attendu ${exp} (wfcd ${wfcd})`); };
        chk('HP', b.health, (wf.health || 0) + 100, wf.health);
        chk('Shield', b.shield, (wf.shield || 0) + 100, wf.shield);
        chk('Energy', b.energy, (wf.power || 0) + 50, wf.power);
        chk('Armor', b.armor, wf.armor || 0, wf.armor);
        if (bad.length) flags.frame.push(`${r.name}: ${bad.join(' | ')}`);
      } else if (comp) {
        counts.companion++;
        const bad = [];
        const chk = (lab, got, exp) => { if (got != null && exp != null && Math.abs(got - exp) > Math.max(2, Math.abs(exp) * 0.03)) bad.push(`${lab} ${got} vs ${exp}`); };
        chk('HP', b.health, comp.health); chk('Shield', b.shield, comp.shield);
        chk('Armor', b.armor, comp.armor); chk('Energy', b.energy, comp.power);
        if (bad.length) flags.companion.push(`${r.name} [${r.category}]: ${bad.join(' | ')}`);
      }
      continue;
    }
    // Armes : total de dégâts + crit/critMult/status/fireRate vs WFCD.
    const w = weapons.get(r.name);
    if (!w) continue;
    counts.gun++;
    const bad = [];
    if (w.damage && w.damage.total) {
      const stored = sum(b.dmg), wfcd = w.damage.total;
      const err = Math.abs(stored - wfcd) / wfcd;
      // La radiale stockée peut légitimement s'ajouter au total direct WFCD (AoE séparée) :
      // on tolère l'écart si (stored − radiale) recolle au total WFCD.
      const storedMinusRadial = stored - sum(b.radial);
      if (err > 0.05 && Math.abs(storedMinusRadial - wfcd) / wfcd > 0.05) {
        bad.push(`total dégâts ${Math.round(stored * 10) / 10} vs WFCD ${Math.round(wfcd * 10) / 10} (${(err * 100).toFixed(0)}%)`);
      }
    }
    if (w.criticalChance != null && b.crit != null && !near(b.crit, w.criticalChance, 0.005)) bad.push(`crit ${b.crit} vs ${w.criticalChance}`);
    if (w.criticalMultiplier != null && b.critMult != null && !near(b.critMult, w.criticalMultiplier, 0.02)) bad.push(`critMult ${b.critMult} vs ${w.criticalMultiplier}`);
    if (w.procChance != null && b.status != null && !near(b.status, w.procChance, 0.005)) bad.push(`status ${b.status} vs ${w.procChance}`);
    if (w.fireRate != null && b.fireRate != null && b.kind === 'gun' && !near(b.fireRate, w.fireRate, 0.05)) bad.push(`fireRate ${b.fireRate} vs ${Math.round(w.fireRate * 100) / 100}`);
    // Mêlée : combo/range/slide/heavy/followThrough jamais vérifiés jusqu'ici — angle mort qui a
    // laissé passer Cerata comboDuration WFCD 5s vs 2.5s en jeu (signalé par l'utilisateur).
    if (b.kind === 'melee') {
      if (w.comboDuration != null && b.combo != null && !near(b.combo, w.comboDuration, 0.5)) bad.push(`combo ${b.combo} vs ${w.comboDuration}`);
      if (w.range != null && b.range != null && !near(b.range, w.range, 0.05)) bad.push(`range ${b.range} vs ${w.range}`);
      if (w.slideAttack != null && b.slide != null && !near(b.slide, w.slideAttack, w.slideAttack * 0.02)) bad.push(`slide ${b.slide} vs ${w.slideAttack}`);
      if (w.heavyAttackDamage != null && b.heavy != null && !near(b.heavy, w.heavyAttackDamage, w.heavyAttackDamage * 0.02)) bad.push(`heavy ${b.heavy} vs ${w.heavyAttackDamage}`);
      if (w.followThrough != null && b.followThrough != null && !near(b.followThrough, w.followThrough, 0.02)) bad.push(`followThrough ${b.followThrough} vs ${w.followThrough}`);
      // Glaives : mode Throw (direct + explosion Recall) — jamais vérifié, angle mort qui a
      // laissé passer le rayon d'explosion Cerata (correct côté data, mais zéro garde-fou).
      if (b.throw && Array.isArray(w.attacks)) {
        const throwAttack = w.attacks.find((a) => a.name === 'Throw');
        const recall = w.attacks.find((a) => a.name === 'Throw Recall Explosion');
        if (throwAttack && throwAttack.damage) {
          const wTot = sum(throwAttack.damage), bTot = sum(b.throw.dmg);
          if (wTot > 0 && Math.abs(bTot - wTot) / wTot > 0.05) bad.push(`throw dégâts ${bTot} vs ${Math.round(wTot * 10) / 10}`);
          if (throwAttack.crit_chance != null && !near(b.throw.crit, throwAttack.crit_chance / 100, 0.005)) bad.push(`throw crit ${b.throw.crit} vs ${throwAttack.crit_chance / 100}`);
          if (throwAttack.status_chance != null && !near(b.throw.status, throwAttack.status_chance / 100, 0.005)) bad.push(`throw status ${b.throw.status} vs ${throwAttack.status_chance / 100}`);
        }
        if (recall && recall.falloff && b.throw.radius != null && !near(b.throw.radius, recall.falloff.end, 0.1)) {
          bad.push(`throw radius ${b.throw.radius} vs ${recall.falloff.end}`);
        }
      }
      // Charged Throw (12/13 glaives) : même vérif que le Throw normal, jamais vérifiée jusqu'ici.
      if (b.throwCharged && Array.isArray(w.attacks)) {
        const ct = w.attacks.find((a) => a.name === 'Charged Throw');
        const recallC = w.attacks.find((a) => a.name === 'Charged Throw Recall Explosion');
        if (ct && ct.damage) {
          const wTot = sum(ct.damage), bTot = sum(b.throwCharged.dmg);
          if (wTot > 0 && Math.abs(bTot - wTot) / wTot > 0.05) bad.push(`throwCharged dégâts ${bTot} vs ${Math.round(wTot * 10) / 10}`);
          if (ct.crit_chance != null && !near(b.throwCharged.crit, ct.crit_chance / 100, 0.005)) bad.push(`throwCharged crit ${b.throwCharged.crit} vs ${ct.crit_chance / 100}`);
          if (ct.status_chance != null && !near(b.throwCharged.status, ct.status_chance / 100, 0.005)) bad.push(`throwCharged status ${b.throwCharged.status} vs ${ct.status_chance / 100}`);
        }
        if (recallC && recallC.falloff && b.throwCharged.radius != null && !near(b.throwCharged.radius, recallC.falloff.end, 0.1)) {
          bad.push(`throwCharged radius ${b.throwCharged.radius} vs ${recallC.falloff.end}`);
        }
      }
    }
    // Modes de tir secondaires GÉNÉRIQUES (Alt-Fire/Lock-On/Cannon…, cf. `pickAltFireModes` dans
    // enrich-official.mjs) : chaque mode stocké doit correspondre à une entrée `attacks` WFCD dont
    // le total (et crit/status) colle — angle mort qui aurait laissé passer une future régression
    // de `pickAltFireModes` sans alerte, symétrique à la vérif Throw ci-dessus.
    if (b.altFire && Array.isArray(w.attacks)) {
      for (const m of b.altFire) {
        // Retrouve l'attaque WFCD source PAR NOM (jamais par total : deux modes distincts peuvent
        // avoir le total EXACTEMENT identique avec crit/status différents, ex. Argonak Semi-Auto
        // et Full-Auto = 57 chacun — matcher par total y aurait pioché le mauvais candidat). Le nom
        // stocké est nettoyé (« Air Burst Projectile » → « Air Burst », cf. `pickAltFireModes`) :
        // même transformation ici pour comparer.
        const strip = (n) => (n || '').replace(/\s+(projectile|explosion)$/i, '').trim();
        const cand = w.attacks.find((a) => a.damage && strip(a.name) === m.name);
        if (!cand) { bad.push(`altFire "${m.name}" : aucune attaque WFCD correspondante par nom`); continue; }
        if (cand.crit_chance != null && !near(m.crit, cand.crit_chance / 100, 0.005)) bad.push(`altFire "${m.name}" crit ${m.crit} vs ${cand.crit_chance / 100}`);
        if (cand.status_chance != null && !near(m.status, cand.status_chance / 100, 0.005)) bad.push(`altFire "${m.name}" status ${m.status} vs ${cand.status_chance / 100}`);
      }
    }
    if (bad.length) flags.gun.push({ name: r.name, kind: b.kind, msg: bad.join(' | ') });
  }

  const label = { gun: 'ARMES', frame: 'WARFRAMES', companion: 'COMPAGNONS/ARCHWING' };
  let newIssues = 0;
  for (const cat of ['gun', 'frame', 'companion']) {
    const list = flags[cat];
    console.log(`\n=== ${label[cat]} (${counts[cat]} vérifiés · ${list.length} écarts) ===`);
    for (const f of list) {
      const name = typeof f === 'string' ? f.split(/[:\s]/)[0] : f.name;
      const benign = KNOWN_BENIGN[name];
      const line = typeof f === 'string' ? f : `${f.name} [${f.kind}]: ${f.msg}`;
      if (benign) console.log(`  · ${line}  ← BÉNIN : ${benign}`);
      else { console.log(`  ⚠ ${line}`); newIssues++; }
    }
  }
  console.log(`\n${newIssues === 0 ? '✓ Aucun écart non expliqué.' : `⚠ ${newIssues} écart(s) NON annoté(s) à investiguer.`}`);
  process.exit(newIssues === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
