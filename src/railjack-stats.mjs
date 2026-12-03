// src/railjack-stats.mjs — Panneau de stats du vaisseau (2026-09-07, demandé « ajouter une
// colonne stats comme sur le screenshot »). Module PUR, testé : ne touche ni au réseau ni à la DB
// (`routes/railjack.mjs` lui passe les lignes `rj_component` déjà lues).
//
// Base fixe (wiki Railjack/Main, infobox — Health/Shield/Armor/Engines/Engine Boost/Forge
// Capacity, vérifié stable) : c'est la fiche d'un Railjack Sigma tout juste construit, avant tout
// composant fabriqué/salvagé. Aucun composant n'affecte Forge Capacity (absent de TOUTES les
// tables de tier des 4 composants) — reste fixe quel que soit l'équipement.
export const RJ_BASE_STATS = {
  health: 1050, shield: 1000, shieldRecharge: 5.0, shieldRechargeDelay: 5.0,
  armor: 650, engineSpeed: 150, engineBoost: 1.3, forgeCapacity: 200,
};

// Tag du fingerprint (`UpgradeFingerprint.buffs[].Tag`, cf. collectRailjackComponents) → libellé
// EXACT du tableau de tier wiki (`rj_component.stats[].label`) — 2 sources différentes doivent
// s'accorder par ce nom, jamais par position. `PowerDuration` est un nom DEVINÉ par analogie avec
// `PowerStr`/`PowerRange` (convention DE `Power<Stat>`) : jamais observé sur un vrai dump (le seul
// compte vérifié a un reactor Zetki, dont la Duration est FIXE à 0% — aucun buff nécessaire pour
// elle, donc rien à confirmer sur ce tag précis) — sans incidence si le nom est faux : `rollValue`
// retombe sur la fourchette [min,max] (jamais un chiffre inventé) dès qu'aucun roll n'est trouvé
// pour un stat qui EN A besoin (min≠max).
export const RJ_COMPONENT_TAGS = {
  plating: { Hull: 'Hull (Health)', Armour: 'Armor' },
  shield: { ShieldMax: 'Shield Capacity', ShieldRegenDelay: 'Shield Recharge Delay Reduction', ShieldRegenRate: 'Shield Recharge per second' },
  engines: { EngineSpeed: 'Engine Speed', BoostSpeed: 'Engine Boost' },
  reactor: { PowerStr: 'Strength', PowerRange: 'Range', PowerDuration: 'Duration' },
};
// Groupe préféré quand un même label existe dans 2 groupes (Engines : « Item Stats » = bonus du
// composant seul, « Equipped Stats » = valeur TOTALE du vaisseau une fois équipé — c'est cette
// 2e forme qu'on veut, jamais besoin d'ajouter une base séparément).
const PREFERRED_GROUP = { engines: 'Equipped Stats' };

function findStat(compStats, slot, label) {
  const list = Array.isArray(compStats) ? compStats : [];
  const pref = PREFERRED_GROUP[slot];
  if (pref) { const hit = list.find((s) => s.label === label && s.group === pref); if (hit) return hit; }
  return list.find((s) => s.label === label) || null;
}
// Valeur d'un stat : `roll` (q∈[0,1]) connu ET la fourchette a une vraie variance → point exact
// (`min+q*(max-min)`). Fourchette figée (min===max, ex. Duration 0% d'un Zetki) → la valeur SEULE
// possible, avec ou sans roll connu. Sinon (roll inconnu sur une VRAIE fourchette) → la fourchette
// elle-même (`{min,max}`), jamais un point deviné — un composant posé À LA MAIN (house/mk seuls,
// sans import réel) n'a structurellement aucun roll connu.
function rollValue(stat, roll) {
  if (!stat || stat.min == null || stat.max == null) return null;
  if (stat.min === stat.max) return stat.min;
  if (roll == null || !Number.isFinite(roll)) return { min: stat.min, max: stat.max };
  return stat.min + Math.max(0, Math.min(1, roll)) * (stat.max - stat.min);
}

// `components` = `user_railjack.components` (résolu, `{slot:{house,mk,rolls?}}`) ; `compRows` =
// lignes `rj_component` catalogue (`{comp_slot,house,mk,stats}`, déjà JSON-parsées). Un slot sans
// composant équipé (ou dont le house/mk n'a pas de ligne catalogue — base non ré-enrichie) ne
// contribue rien : les stats concernées restent à leur valeur DE BASE seule.
export function computeShipStats(components, compRows) {
  const out = { ...RJ_BASE_STATS };
  const rowFor = (slot, house, mk) => (compRows || []).find((r) => r.comp_slot === slot && r.house === house && r.mk === mk) || null;

  const plating = components && components.plating;
  if (plating) {
    const row = rowFor('plating', plating.house, plating.mk);
    if (row) {
      const hull = rollValue(findStat(row.stats, 'plating', RJ_COMPONENT_TAGS.plating.Hull), plating.rolls && plating.rolls.Hull);
      const armor = rollValue(findStat(row.stats, 'plating', RJ_COMPONENT_TAGS.plating.Armour), plating.rolls && plating.rolls.Armour);
      if (hull != null) out.health = hull;
      if (armor != null) out.armor = armor;
    }
  }
  const shield = components && components.shield;
  if (shield) {
    const row = rowFor('shield', shield.house, shield.mk);
    if (row) {
      const cap = rollValue(findStat(row.stats, 'shield', RJ_COMPONENT_TAGS.shield.ShieldMax), shield.rolls && shield.rolls.ShieldMax);
      const rate = rollValue(findStat(row.stats, 'shield', RJ_COMPONENT_TAGS.shield.ShieldRegenRate), shield.rolls && shield.rolls.ShieldRegenRate);
      const delayReduction = rollValue(findStat(row.stats, 'shield', RJ_COMPONENT_TAGS.shield.ShieldRegenDelay), shield.rolls && shield.rolls.ShieldRegenDelay);
      if (cap != null) out.shield = cap;
      if (rate != null) out.shieldRecharge = rate;
      // « Shield Recharge Delay Reduction » : une RÉDUCTION du délai de base, jamais le délai
      // final directement (seul stat du panneau à fonctionner par SOUSTRACTION plutôt que
      // remplacement — le libellé wiki le dit explicitement, contrairement à Hull/Armor/Shield
      // Capacity qui sont bien le TOTAL du vaisseau une fois le composant posé).
      if (delayReduction != null) {
        out.shieldRechargeDelay = typeof delayReduction === 'object'
          ? { min: RJ_BASE_STATS.shieldRechargeDelay - delayReduction.max, max: RJ_BASE_STATS.shieldRechargeDelay - delayReduction.min }
          : RJ_BASE_STATS.shieldRechargeDelay - delayReduction;
      }
    }
  }
  const engines = components && components.engines;
  if (engines) {
    const row = rowFor('engines', engines.house, engines.mk);
    if (row) {
      const speed = rollValue(findStat(row.stats, 'engines', RJ_COMPONENT_TAGS.engines.EngineSpeed), engines.rolls && engines.rolls.EngineSpeed);
      const boost = rollValue(findStat(row.stats, 'engines', RJ_COMPONENT_TAGS.engines.BoostSpeed), engines.rolls && engines.rolls.BoostSpeed);
      if (speed != null) out.engineSpeed = speed;
      if (boost != null) out.engineBoost = boost;
    }
  }
  const reactor = components && components.reactor;
  const battle = { strength: 100, duration: 100, range: 100 }; // 100% = neutre, avant tout bonus de reactor
  if (reactor) {
    const row = rowFor('reactor', reactor.house, reactor.mk);
    if (row) {
      const str = rollValue(findStat(row.stats, 'reactor', RJ_COMPONENT_TAGS.reactor.PowerStr), reactor.rolls && reactor.rolls.PowerStr);
      const rng = rollValue(findStat(row.stats, 'reactor', RJ_COMPONENT_TAGS.reactor.PowerRange), reactor.rolls && reactor.rolls.PowerRange);
      const dur = rollValue(findStat(row.stats, 'reactor', RJ_COMPONENT_TAGS.reactor.PowerDuration), reactor.rolls && reactor.rolls.PowerDuration);
      const add = (base, bonus) => (bonus == null ? base : (typeof bonus === 'object' ? { min: base + bonus.min, max: base + bonus.max } : base + bonus));
      battle.strength = add(100, str);
      battle.range = add(100, rng);
      battle.duration = add(100, dur);
    }
  }
  return { ship: out, battle };
}
