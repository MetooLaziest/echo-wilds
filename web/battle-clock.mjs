import { SKILLS } from './game.mjs';

export const NORMAL_EVASION = 0.15;
export const TIMED_EVASION = 0.80;
export const VOICE_GRACE = 1000;

export function moveTiming(id) {
  const power = SKILLS[id].power;
  return {
    windup: Math.round(power < 20 ? 600 - (20 - power) * 20 : 600 * (power / 20) ** 2.3),
    recovery: Math.round(power < 20 ? 400 - (20 - power) * 15 : 400 * (power / 20) ** 2.3),
  };
}

function attack(id, now, db) {
  const {windup, recovery} = moveTiming(id);
  return {id, db, start:now, hit:now + windup, ready:now + windup + recovery, struck:false};
}

export class BattleClock {
  constructor(enemySkills, now, random = Math.random) {
    this.enemySkills = enemySkills;
    this.random = random;
    this.nextEnemy = now + 1500;
    this.player = null;
    this.enemy = null;
    this.speech = null;
    this.playerReady = now;
  }

  command(id, onset, now, db) {
    if (id === 'escape') return 'escape';
    if (id === 'dodge') {
      const e = this.enemy;
      if (!e || e.struck || e.dodging || onset < e.start || onset > e.hit || now > e.hit + VOICE_GRACE) return 'late';
      e.dodging = true;
      if (this.player && !this.player.struck) this.player = null;
      this.playerReady = Math.max(now + 350, this.player?.ready ?? 0);
      return 'dodge';
    }
    if (onset < this.playerReady || this.player && !this.player.struck) return 'busy';
    this.player = attack(id, now, db);
    this.playerReady = this.player.ready;
    return 'attack';
  }

  advance(now) {
    const events = [];
    const e = this.enemy;
    const p = this.player;
    const waiting = e && this.speech !== null && this.speech >= e.start && this.speech <= e.hit
      && !e.dodging && now < e.hit + VOICE_GRACE;
    if (e && !e.struck && now >= e.hit && !waiting) {
      e.struck = true;
      e.ready = now + moveTiming(e.id).recovery;
      this.nextEnemy = e.ready + 1050;
      const guard = p && now >= p.hit && now < p.ready ? SKILLS[p.id].guard : 0;
      events.push({side:'enemy', id:e.id, at:e.hit, guard, evaded:this.random() < (e.dodging ? TIMED_EVASION : NORMAL_EVASION)});
    }
    if (p && !p.struck && now >= p.hit) {
      p.struck = true;
      events.push({side:'player', id:p.id, at:p.hit, db:p.db});
    }
    if (p?.struck && now >= p.ready) this.player = null;
    if (e?.struck && now >= e.ready) this.enemy = null;
    if (!this.enemy && now >= this.nextEnemy) {
      const id = this.enemySkills[Math.floor(this.random() * this.enemySkills.length)];
      this.enemy = attack(id, now);
    }
    return events.sort((a,b) => a.at - b.at);
  }
}
