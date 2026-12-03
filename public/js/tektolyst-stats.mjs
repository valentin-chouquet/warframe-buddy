// public/js/tektolyst-stats.mjs — Focus School bonuses (Tektolyst Artifact mods, cf. CLAUDE.md
// Tektolyst Artifacts). Module PUR (aucun import, esprit buildstats.mjs) : agrège les 20 mods
// dédiés type='Tektolyst Artifact Mod' en un readout de stats, avec un panneau « Apply
// conditionals » — demandé par l'utilisateur (2026-08-12, « si les mods de la focus school
// améliorent des stats ça soit calculé lorsqu'on coche le apply conditionnal »).
//
// Ces mods ne sont PAS des buffs de combat (aucun rapport avec parseModEffects/computeWeaponStats
// de buildstats.mjs) : ils buffent des stats OPÉRATEUR/AMP (Operator Shields/Health/Armor, Amp
// Crit/Status/Multishot/Fire Rate, Void Sling/Void Mode…) que cette app ne modélise nulle part
// ailleurs (aucune fiche Opérateur) — donc pas de valeur DE BASE à multiplier, seulement la somme
// des bonus accordés par les mods équipés. École de chaque mod vérifiée wiki.warframe.com/w/
// Tektolyst_Artifact (section « Antique Mods » groupée par école, 4 mods/école × 5 écoles = 20).
export const TEKTOLYST_MOD_SCHOOL = {
  'Ubri-Kaneph': 'Madurai', 'Sil-Tabol': 'Madurai', 'Hayan-Dabor': 'Madurai', 'Vikla-Safor': 'Madurai',
  'Metem-Hakh': 'Vazarin', 'Da-Ren': 'Vazarin', 'Lorun-Tash': 'Vazarin', 'Yar Dal': 'Vazarin',
  'Metem-Erun': 'Naramon', 'Omn-Evi': 'Naramon', 'Evir-Ti': 'Naramon', 'Hok-Kaal': 'Naramon',
  'Empazu-Shol': 'Unairu', 'Vik-Anam': 'Unairu', 'Esti Vel-Ikha': 'Unairu', 'Sey-Taph': 'Unairu',
  'Lashta-Vak': 'Zenurik', 'Kaal-Zidi': 'Zenurik', 'Talsek-An': 'Zenurik', 'Ulashta-Shol': 'Zenurik',
};

// Composantes de chaque mod : POSITION des nombres dans son texte (`mod.max_stats`/`level_stats[rank]`,
// même format WFCD que tout le reste du catalogue), PAS les valeurs elles-mêmes — extraites live
// depuis le texte au rang équipé (source unique = la DB, jamais dupliquée ici, cf. modEffectText).
// `target` (optionnel) = clause conditionnelle « for each X » (vérifiée sur les 2 rangs 0/max en
// base, montant CONSTANT quel que soit le rang de CE mod) : {type:'unique'} compte les écoles
// DISTINCTES représentées parmi les 5 slots équipés (soi-même inclus) ; {type:'school',school}
// compte les mods équipés de CETTE école précise (jamais la sienne propre, vérifié sur les 20 —
// aucun mod ne référence sa propre école). Composante SANS `target` = toujours active (pas un vrai
// « conditionnel » procs/combo au sens du reste de l'app, mais l'utilisateur veut ce calcul geré
// par le même toggle « Apply conditionals » que le reste du panneau de build).
// `proc:true` = effet à déclenchement (Void Mode, knockdown…) sans valeur additive sensée — affiché
// en texte seul, jamais sommé dans un total.
export const TEKTOLYST_MODS = {
  'Da-Ren': { components: [
    { label: 'Operator Shields', unit: 'flat' },
    { label: 'Operator Shields', unit: 'flat', target: { type: 'school', school: 'Unairu' } },
  ] },
  'Empazu-Shol': { components: [
    { label: 'Tauron Strike Initial Charge', unit: 'pct' },
    { label: 'Tauron Strike Initial Charge', unit: 'pct', target: { type: 'unique' } },
  ] },
  'Esti Vel-Ikha': { components: [
    { label: 'Void Sling Distance', unit: 'pct' },
    { label: 'Void Sling Radius', unit: 'pct', target: { type: 'unique' } },
  ] },
  'Evir-Ti': { components: [{ label: 'Operator Jump Height', unit: 'pct' }] },
  'Hayan-Dabor': { components: [{ label: 'Amp Multishot', unit: 'pct' }] },
  'Hok-Kaal': { proc: true },
  'Kaal-Zidi': { components: [
    { label: 'Void Mode Efficiency', unit: 'pct' },
    { label: 'Movement Speed in Void Mode', unit: 'pct', target: { type: 'school', school: 'Naramon' } },
  ] },
  'Lashta-Vak': { components: [
    { label: 'Void Sling Pulse Radius', unit: 'flat' },
    { label: 'Void Sling Pulse Radius', unit: 'flat', target: { type: 'unique' } },
  ] },
  'Lorun-Tash': { components: [{ label: 'Operator Armor', unit: 'flat' }] },
  'Metem-Erun': { components: [
    { label: 'Operator Sprint Speed', unit: 'pct' },
    { label: 'Operator Sprint Speed', unit: 'pct', target: { type: 'unique' } },
  ] },
  'Metem-Hakh': { components: [
    { label: 'Operator Health & Shields', unit: 'pct' },
    { label: 'Operator Health & Shields', unit: 'pct', target: { type: 'unique' } },
  ] },
  'Omn-Evi': { components: [
    { label: 'Amp Critical Chance', unit: 'pct' },
    { label: 'Amp Critical Damage', unit: 'pct', target: { type: 'school', school: 'Zenurik' } },
  ] },
  'Sey-Taph': { components: [{ label: 'Void Sling Efficiency', unit: 'pct' }] },
  'Sil-Tabol': { components: [
    { label: 'Amp Status Chance', unit: 'pct' },
    { label: 'Status Damage', unit: 'pct', target: { type: 'school', school: 'Vazarin' } },
  ] },
  'Talsek-An': { proc: true },
  'Ubri-Kaneph': { components: [
    { label: 'Damage to Amps', unit: 'pct' },
    { label: 'Damage to Amps', unit: 'pct', target: { type: 'unique' } },
  ] },
  'Ulashta-Shol': { components: [{ label: 'Transference Static Duration', unit: 'pct' }] },
  'Vik-Anam': { components: [
    { label: 'Maximum Amp Energy', unit: 'pct' },
    { label: 'Amp Energy Regen Rate', unit: 'pct', target: { type: 'school', school: 'Madurai' } },
  ] },
  'Vikla-Safor': { components: [
    { label: 'Amp Fire Rate', unit: 'pct' },
    { label: 'Amp Ammo Efficiency', unit: 'pct' },
  ] },
  'Yar Dal': { components: [{ label: 'Operator Health', unit: 'flat' }] },
};

// Tous les nombres signés du texte, DANS L'ORDRE — mappés 1:1 aux `components` par index (cf.
// TEKTOLYST_MODS). Le texte vient déjà résolu au rang équipé (`modEffectText`, même paliers que
// n'importe quel mod du catalogue).
function extractNumbers(text) {
  return (text || '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
}

// Compte, parmi les AUTRES mods Tektolyst équipés (5 slots max, soi-même inclus pour la variante
// 'unique' — cf. commentaire TEKTOLYST_MODS), ceux qui matchent la cible d'une composante
// conditionnelle. `equipped` = [{name}] des mods dans les slots (déjà résolus, `mod.name`).
function targetCount(target, equipped) {
  if (target.type === 'school') return equipped.filter((m) => TEKTOLYST_MOD_SCHOOL[m.name] === target.school).length;
  if (target.type === 'unique') return new Set(equipped.map((m) => TEKTOLYST_MOD_SCHOOL[m.name]).filter(Boolean)).size;
  return 0;
}

// Agrège les mods Tektolyst équipés (`modSlots` résolus, `{slot,mod,rank}[]`) en stats de Focus
// School. Renvoie { base, full, procs } : `base` = composantes SANS target (toujours actives),
// `full` = base + composantes conditionnelles ('for each X', appliquées seulement si demandé) ;
// chaque entrée `{label, value, unit}` fusionnée par label+unit (une frame peut porter 2 mods
// buffant le même label — aucun cas réel actuellement, mais robuste si un jour dupliqué) ; `procs`
// = mods à déclenchement (Hok-Kaal, Talsek-An), texte affiché tel quel, jamais sommé.
export function computeFocusSchoolStats(modSlots) {
  const equipped = (modSlots || []).filter((s) => s.mod).map((s) => ({ name: s.mod.name, rank: s.rank || 0, text: s.effectText }));
  const sum = (withConditional) => {
    const acc = new Map(); // "label|unit" -> value
    for (const m of equipped) {
      const def = TEKTOLYST_MODS[m.name];
      if (!def || def.proc) continue;
      const nums = extractNumbers(m.text);
      def.components.forEach((c, i) => {
        if (c.target && !withConditional) return;
        const n = nums[i];
        if (n == null) return;
        const amount = c.target ? n * targetCount(c.target, equipped) : n;
        const key = `${c.label}|${c.unit}`;
        acc.set(key, (acc.get(key) || 0) + amount);
      });
    }
    return [...acc.entries()].map(([key, value]) => {
      const [label, unit] = key.split('|');
      return { label, value, unit };
    });
  };
  const procs = equipped.filter((m) => TEKTOLYST_MODS[m.name]?.proc).map((m) => ({ name: m.name, text: m.text }));
  return { base: sum(false), full: sum(true), procs };
}

const tsEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tsNum = (v) => {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r) >= 1000 ? Math.round(r).toLocaleString('en-US') : String(r);
};
const tsRow = (s) => `<div class="bstat-row"><span class="bstat-lab">${tsEsc(s.label)}</span><span class="bstat-val">${s.value >= 0 ? '+' : ''}${tsNum(s.value)}${s.unit === 'pct' ? '%' : ''}</span></div>`;
const tsProcs = (procs) => (procs.length ? `<div class="bstat-sec bstat-abil"><div class="bstat-sechead"><span>Conditional procs</span></div>
  ${procs.map((p) => `<div class="bstat-row bstat-abil-row"><span class="bstat-lab">${tsEsc(p.name)}</span><span class="bstat-val bstat-abil-src">${tsEsc(p.text)}</span></div>`).join('')}</div>` : '');

// Panneau complet (esprit buildStatsPanelHTML) : SANS mod équipé → placeholder ; sinon toggle
// « Apply conditionals » (réutilise .bstat-duo/.bstat-cond-toggle — wireBuildStats/app.js les
// câble déjà génériquement par nom de classe, zéro câblage neuf requis) entre le total BRUT (mods
// pris un par un) et le total PLEIN (bonus « for each X School Mod » appliqués selon le build
// entier). Procs affichés identiques dans les 2 variantes (texte, pas de calcul dépendant du
// toggle). `modSlots` doit porter `effectText` par slot (cf. app.js, modEffectText déjà appelé
// pour le rack — évite de réimporter modEffectText ici, module sans dépendance).
export function focusStatsPanelHTML(modSlots) {
  const { base, full, procs } = computeFocusSchoolStats(modSlots);
  if (!base.length && !full.length && !procs.length) {
    return '<div class="lo-rc-empty">Equip Focus School mods to see their bonuses here.</div>';
  }
  const body = (stats) => `<div class="bstat-sec"><div class="bstat-sechead"><span>Focus School bonuses</span></div>
    ${stats.length ? stats.map(tsRow).join('') : '<div class="bstat-row"><span class="bstat-lab">No flat/percent bonus equipped</span></div>'}</div>${tsProcs(procs)}`;
  const hasConditional = full.length !== base.length || full.some((f) => {
    const b = base.find((x) => x.label === f.label && x.unit === f.unit);
    return !b || b.value !== f.value;
  });
  if (!hasConditional) return `<div class="bstat" data-cond="0">${body(base)}</div>`;
  return `<div class="bstat-duo">
    <button type="button" class="bstat-cond-toggle" aria-pressed="false" data-tip="Applies &quot;for each X School Mod&quot; bonuses based on your other equipped Focus School mods"><span class="bstat-cond-knob" aria-hidden="true"></span>Apply conditionals</button>
    <div class="bstat" data-cond="0">${body(base)}</div><div class="bstat" data-cond="1">${body(full)}</div>
  </div>`;
}
