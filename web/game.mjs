import { similarity, validSample } from './voice.mjs';

export const MATCH_THRESHOLD = 0.83;
export const MAX_SAMPLES = 5;
export const MAX_HP = 100;

const skillList = [
  { id: 'bramble', name: '飞叶回旋', power: 20, guard: 0, cost: 1, description: '耳尖的嫩叶旋出一道弧线。' },
  { id: 'tumble', name: '琥珀滚击', power: 18, guard: 2, cost: 1, description: '蜷身撞向对手，岩甲抵消 2 点反击伤害。' },
  { id: 'ripple', name: '潮纹拍击', power: 22, guard: 0, cost: 1, description: '尾鳍拍出一圈层层扩大的水纹。' },
  { id: 'brace', name: '守心一击', power: 14, guard: 5, cost: 1, description: '稳住脚步出击，抵消 5 点反击伤害。' },
  { id: 'gust', name: '逐风突袭', power: 26, guard: 0, cost: 1, description: '踩着风跃起，朝对手发起突袭。' },
  { id: 'chime', name: '空谷共鸣', power: 27, guard: 4, cost: 2, description: '与山谷和声，抵消 4 点反击伤害。' },
];
export const SKILLS = Object.fromEntries(skillList.map(skill => [skill.id, skill]));

export const WILDS = [
  { id: 'grove', preset: 'grove', name: '苔耳狐', maxHp: 46, power: 7, description: '苔耳微微转动，草丛里传来窸窣的脚步声。', skills: ['bramble', 'brace'] },
  { id: 'crag', preset: 'crag', name: '琥珀岩犰', maxHp: 65, power: 10, description: '琥珀色背甲擦过岩壁，滚落几粒碎石。', skills: ['tumble', 'brace'] },
  { id: 'tide', preset: 'tide', name: '月鳍螈', maxHp: 78, power: 13, description: '浅滩泛起银光，一对半透明的尾鳍浮出水面。', skills: ['ripple', 'brace'] },
];

function species(preset) {
  const kind = WILDS.find(wild => wild.preset === preset);
  if (!kind) throw new Error('请选择图鉴中的一种生态预设。');
  return kind;
}

function validateName(value) {
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > 32) {
    throw new Error('请为伙伴取一个 1 至 32 字的名字。');
  }
  return value.trim();
}

function makeMonster({ name, description = '', preset, image = '' }) {
  const kind = species(preset);
  return {
    id: globalThis.crypto.randomUUID(), name: validateName(name), description, preset, image,
    skills: [...kind.skills], training: {}, insight: 0,
  };
}

export function newGame() {
  const starter = makeMonster({ name: '苔耳狐', description: WILDS[0].description, preset: 'grove' });
  return { version: 1, roster: [starter], activeId: starter.id, battle: null, wins: 0, seen: [] };
}

export function currentMonster(state) {
  const monster = state.roster.find(item => item.id === state.activeId);
  if (!monster) throw new Error('存档缺少当前出战的伙伴。');
  return monster;
}

function outsideBattle(state) {
  if (state.battle?.status === 'active') throw new Error('请先完成这场对战，或撤回营地。');
}

export function createMonster(state, options) {
  outsideBattle(state);
  const monster = makeMonster(options);
  state.roster.push(monster);
  state.activeId = monster.id;
  state.battle = null;
  return monster;
}

export function selectMonster(state, id) {
  outsideBattle(state);
  if (!state.roster.some(item => item.id === id)) throw new Error('营地里没有这位伙伴。');
  state.activeId = id;
  state.battle = null;
  return currentMonster(state);
}

export function train(state, skillId, features) {
  outsideBattle(state);
  const monster = currentMonster(state);
  if (!monster.skills.includes(skillId)) throw new Error('伙伴需要先学会这项技能。');
  if (!validSample(features)) throw new Error('没有录到有效的指令，请再试一次。');
  const samples = monster.training[skillId] ?? [];
  monster.training[skillId] = [...samples.slice(1 - MAX_SAMPLES), features.map(frame => [...frame])];
  return monster.training[skillId].length;
}

export function learnSkill(state, skillId) {
  outsideBattle(state);
  const monster = currentMonster(state);
  if (!Object.hasOwn(SKILLS, skillId)) throw new Error('图鉴中没有这项技能。');
  const skill = SKILLS[skillId];
  if (monster.skills.includes(skillId)) throw new Error('伙伴已经学会这项技能。');
  if (monster.insight < skill.cost) throw new Error(`需要 ${skill.cost} 点灵感，可通过野外胜利获得。`);
  monster.insight -= skill.cost;
  monster.skills.push(skillId);
  return skill;
}

function begin(state, kind, enemy) {
  outsideBattle(state);
  const monster = currentMonster(state);
  state.battle = {
    kind, ownerId: monster.id, enemy, hp: MAX_HP, maxHp: MAX_HP, enemyHp: enemy.maxHp,
    turn: 0, status: 'active', log: [`${monster.name}遇见了${enemy.name}。`],
  };
  return state.battle;
}

function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

export function startBattle(state, wildId) {
  const encounter = wildId == null ? pick(WILDS) : WILDS.find(wild => wild.id === wildId);
  if (!encounter) throw new Error('图鉴中没有这种野生怪兽。');
  const battle = begin(state, 'wild', { ...encounter, skills: [...encounter.skills] });
  if (!state.seen.includes(encounter.id)) state.seen.push(encounter.id);
  return battle;
}

function knownSkills(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= skillList.length &&
    ids.every(id => typeof id === 'string' && Object.hasOwn(SKILLS, id)) && new Set(ids).size === ids.length;
}

function spar(state, opponent) {
  if (!opponent || typeof opponent.id !== 'string' || !opponent.id || opponent.id.length > 128 ||
      !knownSkills(opponent.skills)) throw new Error('伙伴卡中的技能或编号无效。');
  if (opponent.id === state.activeId) throw new Error('请挑选另一只伙伴来切磋。');
  species(opponent.preset);
  return begin(state, 'spar', {
    id: opponent.id, name: validateName(opponent.name), preset: opponent.preset, maxHp: MAX_HP,
    skills: [...opponent.skills], image: opponent.image ?? '',
  });
}

export function startSpar(state, monsterId) {
  const opponent = state.roster.find(monster => monster.id === monsterId);
  if (!opponent) throw new Error('营地里没有这位伙伴。');
  return spar(state, opponent);
}

export function startGuestSpar(state, card) {
  if (card?.image !== undefined) {
    const image = card.image;
    const payload = typeof image === 'string' && image.length <= 360000 &&
      /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image)?.[1];
    if (!payload || payload.length % 4 !== 0) throw new Error('伙伴卡缩略图无效，请重新导出伙伴卡。');
  }
  return spar(state, card);
}

export function damageMultiplier(db) {
  if (!Number.isFinite(db)) throw new Error('缺少本次口令的音量，请重新录音。');
  return 1 + Math.min(15, Math.max(0, db - 60)) / 50;
}

function matchSkill(monster, skillId, features) {
  if (!validSample(features)) throw new Error('没有录到有效的指令，请再试一次。');
  const candidates = skillId ? [skillId] : monster.skills;
  let best = { skillId: candidates[0], score: 0 };
  for (const id of candidates) {
    for (const sample of monster.training[id] ?? []) {
      const score = similarity(sample, features);
      if (score > best.score) best = { skillId: id, score };
    }
  }
  return best;
}

export function act(state, { mode = 'free', skillId, features, db } = {}) {
  const battle = state.battle;
  if (battle?.status !== 'active') throw new Error('请先开始一场对战。');
  const monster = currentMonster(state);
  if (skillId != null && !monster.skills.includes(skillId)) throw new Error('伙伴还没有学会这项技能。');
  if (!['free', 'command'].includes(mode)) throw new Error('请选择一种对战方式。');

  const command = mode === 'command';
  const choice = command ? matchSkill(monster, skillId, features) : { skillId: skillId ?? pick(monster.skills), score: null };
  const skill = SKILLS[choice.skillId];
  const matched = !command || choice.score >= MATCH_THRESHOLD;
  const multiplier = command ? damageMultiplier(db) : 0.5;
  const damage = matched ? Math.round(skill.power * multiplier) : 0;
  battle.turn += 1;
  battle.enemyHp = Math.max(0, battle.enemyHp - damage);
  const matchText = command ? `（相似度 ${Math.floor(choice.score * 100)}%）` : '';
  const messages = [matched
    ? `${monster.name}使出「${skill.name}」${matchText}，造成 ${damage} 点伤害。`
    : `口令未匹配${matchText}，「${skill.name}」释放失败。`];
  let enemyDamage = 0;
  if (battle.enemyHp === 0) {
    battle.status = 'won';
    if (battle.kind === 'wild') {
      monster.insight += 1;
      state.wins += 1;
      messages.push(`${monster.name}获得了 1 点灵感。`);
    } else {
      messages.push('伙伴切磋结束。');
    }
  } else {
    const enemySkill = SKILLS[pick(battle.enemy.skills)];
    const power = battle.kind === 'spar' ? Math.round(enemySkill.power * 0.5) : battle.enemy.power;
    enemyDamage = Math.max(0, power - (matched ? skill.guard : 0));
    battle.hp = Math.max(0, battle.hp - enemyDamage);
    messages.push(`${battle.enemy.name}用「${enemySkill.name}」反击，造成 ${enemyDamage} 点伤害。`);
    if (battle.hp === 0) {
      battle.status = 'lost';
      messages.push(`${monster.name}回到营地休息。`);
    }
  }
  battle.log.push(`第 ${battle.turn} 回合 · ${messages.join(' ')}`);
  return { ...choice, matched, multiplier, damage, enemyDamage };
}

export function endBattle(state) {
  state.battle = null;
}

function nonnegative(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validMonster(monster) {
  if (!monster || typeof monster.id !== 'string' || !monster.id || !knownSkills(monster.skills) ||
    typeof monster.name !== 'string' || !monster.name.trim() || typeof monster.description !== 'string' ||
    typeof monster.image !== 'string' || !WILDS.some(wild => wild.preset === monster.preset) ||
    !nonnegative(monster.insight) || !monster.training || typeof monster.training !== 'object' ||
    Array.isArray(monster.training)) return false;
  return Object.entries(monster.training).every(([id, samples]) => monster.skills.includes(id) &&
    Array.isArray(samples) && samples.length <= MAX_SAMPLES && samples.every(validSample));
}

function validBattle(battle, activeId) {
  if (battle === null) return true;
  if (!battle || battle.ownerId !== activeId || !['wild', 'spar'].includes(battle.kind) ||
    !['active', 'won', 'lost'].includes(battle.status) || !nonnegative(battle.turn) ||
    battle.maxHp !== MAX_HP || !nonnegative(battle.hp) || battle.hp > battle.maxHp ||
    !Array.isArray(battle.log) || !battle.log.every(message => typeof message === 'string')) return false;
  const enemy = battle.enemy;
  if (!enemy || typeof enemy.name !== 'string' || typeof enemy.id !== 'string' ||
    !WILDS.some(wild => wild.preset === enemy.preset) || !knownSkills(enemy.skills) ||
    !nonnegative(enemy.maxHp) || enemy.maxHp === 0 || !nonnegative(battle.enemyHp) ||
    battle.enemyHp > enemy.maxHp || (battle.kind === 'wild' && !nonnegative(enemy.power))) return false;
  if (battle.status === 'won') return battle.enemyHp === 0 && battle.hp > 0;
  if (battle.status === 'lost') return battle.hp === 0 && battle.enemyHp > 0;
  return battle.hp > 0 && battle.enemyHp > 0;
}

export function restoreGame(raw) {
  if (raw == null) return newGame();
  const state = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
  if (!state || state.version !== 1 || !Array.isArray(state.roster) || state.roster.length === 0 ||
    !state.roster.every(validMonster) || new Set(state.roster.map(m => m.id)).size !== state.roster.length ||
    !state.roster.some(m => m.id === state.activeId) || !nonnegative(state.wins) ||
    !Array.isArray(state.seen) || !state.seen.every(id => WILDS.some(wild => wild.id === id)) ||
    !validBattle(state.battle, state.activeId)) throw new Error('无法读取营地存档，请检查存档格式。');
  return state;
}
