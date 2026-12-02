import { similarity, validSample } from './voice.mjs';

export const MATCH_THRESHOLD = 0.75;
export const MAX_SAMPLES = 5;
export const MAX_HP = 100;

export const CREATION_COST = 20;
export const DODGE_CHANCE = 0.65;
export const COMMANDS = {
  dodge: { id: 'dodge', name: '快闪开' },
  escape: { id: 'escape', name: '逃跑' },
};
const skillList = [
  { id: 'tackle', name: '撞击', power: 20, guard: 0, cost: 1, description: '冲向对手，用肩膀撞击。' },
  { id: 'bramble', name: '飞叶回旋', power: 20, guard: 0, cost: 1, description: '耳尖的嫩叶旋出一道弧线。' },
  { id: 'tumble', name: '琥珀滚击', power: 18, guard: 2, cost: 1, description: '蜷身撞向对手，岩甲抵消 2 点反击伤害。' },
  { id: 'ripple', name: '潮纹拍击', power: 22, guard: 0, cost: 1, description: '尾鳍拍出一圈层层扩大的水纹。' },
  { id: 'brace', name: '守心一击', power: 14, guard: 5, cost: 1, description: '稳住脚步出击，抵消 5 点反击伤害。' },
  { id: 'gust', name: '逐风突袭', power: 26, guard: 0, cost: 1, description: '踩着风跃起，朝对手发起突袭。' },
  { id: 'chime', name: '空谷共鸣', power: 27, guard: 4, cost: 2, description: '与山谷和声，抵消 4 点反击伤害。' },
];
export const SKILLS = Object.fromEntries(skillList.map(skill => [skill.id, skill]));

export const SHOP_SKILLS = skillList.map(skill => skill.id).filter(id => id !== 'tackle');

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

export function newGame() {
  return { version: 2, stage: 'choose', roster: [], activeId: null, battle: null, wins: 0, seen: [], wallet: 0, lesson: null };
}

export function currentMonster(state) {
  return state.roster.find(item => item.id === state.activeId) ?? null;
}

function openLesson(ownerId, skillId, cost) {
  return { ownerId, skillId, cost, template: null, attempts: 0, recent: [] };
}

export function chooseStarter(state, preset) {
  if (state.stage !== 'choose' || state.roster.length) throw new Error('你已经选择了同行的伙伴。');
  const kind = species(preset);
  // randomUUID is available on HTTPS/localhost; getRandomValues also works on the robot's LAN origin.
  const id = globalThis.crypto.randomUUID?.() ?? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const starter = { id, name: kind.name, description: kind.description, preset, image: '', skills: ['tackle'], training: {} };
  state.roster.push(starter);
  state.activeId = id;
  state.stage = 'starter-training';
  state.lesson = openLesson(id, 'tackle', 0);
  return starter;
}

function outsideBattle(state) {
  if (state.battle?.status === 'active') throw new Error('请先完成这场对战，或撤回营地。');
}

function requireCamp(state) {
  if (state.stage !== 'camp') throw new Error('请先完成初次训练与野外对战。');
}

export function createMonster() {
  throw new Error('花费 20 点灵感创造伙伴将在后续版本开放。');
}

export function selectMonster(state, id) {
  requireCamp(state);
  outsideBattle(state);
  if (!state.roster.some(item => item.id === id)) throw new Error('营地里没有这位伙伴。');
  if (state.lesson && state.lesson.ownerId !== id) throw new Error('请先完成当前伙伴的学习。');
  state.activeId = id;
  state.battle = null;
  return currentMonster(state);
}

function checkSample(features) {
  if (!validSample(features)) throw new Error('没有录到有效的指令，请再试一次。');
}

function saveSample(monster, id, features) {
  const samples = monster.training[id] ?? [];
  monster.training[id] = [...samples.slice(1 - MAX_SAMPLES), features.map(frame => [...frame])];
  return monster.training[id].length;
}

export function train(state, id, features) {
  const battleTactic = Object.hasOwn(COMMANDS, id) && state.battle?.status === 'active';
  if (!battleTactic) {
    outsideBattle(state);
    requireCamp(state);
  }
  const monster = currentMonster(state);
  if (!monster.skills.includes(id) && !Object.hasOwn(COMMANDS, id)) throw new Error('伙伴需要先学会这项技能。');
  checkSample(features);
  return saveSample(monster, id, features);
}

export function startLesson(state, id) {
  outsideBattle(state);
  requireCamp(state);
  if (state.lesson) throw new Error('请先完成当前课程。');
  if (!SHOP_SKILLS.includes(id)) throw new Error('这项技能没有开放学习。');
  const monster = currentMonster(state);
  if (monster.skills.includes(id)) throw new Error('伙伴已经学会这项技能。');
  const cost = SKILLS[id].cost;
  if (state.wallet < cost) throw new Error(`学习这项技能需要 ${cost} 点灵感。`);
  state.wallet -= cost;
  state.lesson = openLesson(monster.id, id, cost);
  return state.lesson;
}

function currentLesson(state, features) {
  outsideBattle(state);
  if (!state.lesson || state.lesson.ownerId !== state.activeId) throw new Error('当前伙伴没有进行中的课程。');
  checkSample(features);
  return state.lesson;
}

export function addLessonTemplate(state, features) {
  const lesson = currentLesson(state, features);
  if (lesson.template) throw new Error('本次课程已经录入口令范本。');
  if (state.stage === 'starter-training') {
    saveSample(currentMonster(state), lesson.skillId, features);
    state.lesson = null;
    state.stage = 'first-battle';
  } else {
    lesson.template = features.map(frame => [...frame]);
  }
}

export function attemptLesson(state, features) {
  const lesson = currentLesson(state, features);
  if (!lesson.template) throw new Error('请先录下本次课程的口令范本。');
  const score = similarity(lesson.template, features);
  const passed = score >= MATCH_THRESHOLD;
  lesson.attempts += 1;
  lesson.recent = [...lesson.recent.slice(-4), passed];
  let status = 'ongoing';
  if (lesson.recent.length === 5 && lesson.recent.filter(Boolean).length >= 3) {
    const monster = currentMonster(state);
    monster.skills.push(lesson.skillId);
    saveSample(monster, lesson.skillId, lesson.template);
    state.lesson = null;
    status = 'learned';
  } else if (lesson.attempts >= 20) {
    state.lesson = null;
    status = 'failed';
  }
  return { score, passed, attempts: lesson.attempts, recent: [...lesson.recent], status };
}

function begin(state, kind, enemy) {
  outsideBattle(state);
  const monster = currentMonster(state);
  state.battle = {
    mode:state.stage === 'first-battle' ? 'command' : 'free', kind, firstEncounter: state.stage === 'first-battle', ownerId: monster.id, enemy, hp: MAX_HP, maxHp: MAX_HP, enemyHp: enemy.maxHp,
    turn: 0, status: 'active', lastAction: null, log: [`${monster.name}遇见了${enemy.name}。`],
  };
  return state.battle;
}

function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

export function startBattle(state, wildId) {
  if (!['first-battle', 'camp'].includes(state.stage)) throw new Error('请先选择伙伴并录下撞击口令。');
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
  requireCamp(state);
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

export function matchSkill(monster, skillId, features) {
  if (!validSample(features)) throw new Error('没有录到有效的指令，请再试一次。');
  const candidates = skillId ? [skillId] : [...monster.skills, ...Object.keys(COMMANDS)];
  let best = { skillId: candidates[0], score: 0 };
  for (const id of candidates) {
    for (const sample of monster.training[id] ?? []) {
      const score = similarity(sample, features);
      if (score > best.score) best = { skillId: id, score };
    }
  }
  return best;
}

function finishFight(state, outcome) {
  state.battle.status = outcome;
  if (state.stage === 'first-battle') state.stage = 'camp';
  if (outcome === 'lost') return currentMonster(state).name + '回到营地休息。';
  if (state.battle.kind === 'spar') return '伙伴切磋结束。';
  state.wallet += 1;
  state.wins += 1;
  return '训练家获得了 1 点灵感。';
}

// Only impacts advance the saved battle. The foreground clock owns unfinished animations.
export function resolveImpact(state, {side, id, db, guard = 0, evaded = false}) {
  const battle = state.battle;
  if (battle?.status !== 'active') return;
  let message;
  if (id === 'escape') {
    battle.status = 'escaped';
    message = '伙伴听从指令，脱离了对战。';
  } else {
    const player = side === 'player';
    const skill = SKILLS[id];
    const damage = player ? Math.round(skill.power * damageMultiplier(db))
      : evaded ? 0 : Math.max(0, (battle.kind === 'spar' ? Math.round(skill.power * 0.5) : battle.enemy.power) - guard);
    const hp = player ? 'enemyHp' : 'hp';
    battle[hp] = Math.max(0, battle[hp] - damage);
    message = evaded ? '伙伴闪开了「' + skill.name + '」！'
      : (player ? currentMonster(state).name : battle.enemy.name) + '使出「' + skill.name + '」，造成 ' + damage + ' 点伤害。';
    if (!battle[hp]) message += finishFight(state, player ? 'won' : 'lost');
  }
  battle.turn++;
  battle.lastAction = null;
  battle.log.push(message);
}

export function act(state, { mode = 'free', skillId, command, features, db } = {}) {
  const battle = state.battle;
  if (battle?.status !== 'active') throw new Error('请先开始一场对战。');
  const monster = currentMonster(state);
  let choice;
  let multiplier;
  if (mode === 'free') {
    if (skillId != null && !monster.skills.includes(skillId)) throw new Error('伙伴还没有学会这项技能。');
    choice = { skillId: skillId ?? pick(monster.skills), score: null };
    multiplier = 0.5;
  } else if (mode === 'command') {
    if (skillId != null && !monster.skills.includes(skillId) && !Object.hasOwn(COMMANDS, skillId)) {
      throw new Error('伙伴还没有学会这项技能。');
    }
    multiplier = damageMultiplier(db);
    choice = matchSkill(monster, skillId, features);
  } else if (mode === 'tactic' && Object.hasOwn(COMMANDS, command)) {
    choice = { skillId: command, score: null };
    multiplier = 0;
  } else {
    throw new Error('请选择一种对战方式。');
  }

  const matched = mode !== 'command' || choice.score >= MATCH_THRESHOLD;
  const action = Object.hasOwn(COMMANDS, choice.skillId) ? choice.skillId : 'skill';
  const skill = SKILLS[choice.skillId];
  const damage = matched && skill ? Math.round(skill.power * multiplier) : 0;
  const evaded = matched && action === 'dodge' && Math.random() < DODGE_CHANCE;
  battle.turn += 1;
  battle.enemyHp = Math.max(0, battle.enemyHp - damage);
  const matchText = mode === 'command' ? `（相似度 ${Math.floor(choice.score * 100)}%）` : '';
  const messages = [];
  if (!matched) {
    messages.push(`口令未匹配${matchText}，伙伴停下动作。`);
  } else if (action === 'escape') {
    battle.status = 'escaped';
    messages.push(`${monster.name}听从撤离指令${matchText}，脱离了对战。`);
  } else if (action === 'dodge') {
    messages.push(`${monster.name}听从闪避指令${matchText}，向侧面跃开。`);
  } else {
    messages.push(`${monster.name}使出「${skill.name}」${matchText}，造成 ${damage} 点伤害。`);
  }

  let enemyDamage = 0;
  let enemySkillId = null;
  if (battle.enemyHp === 0) {
    messages.push(finishFight(state, 'won'));
  } else if (battle.status === 'active') {
    enemySkillId = pick(battle.enemy.skills);
    const enemySkill = SKILLS[enemySkillId];
    const power = battle.kind === 'spar' ? Math.round(enemySkill.power * 0.5) : battle.enemy.power;
    enemyDamage = evaded ? 0 : Math.max(0, power - (matched && skill ? skill.guard : 0));
    battle.hp = Math.max(0, battle.hp - enemyDamage);
    messages.push(evaded
      ? `${monster.name}闪开了${battle.enemy.name}的「${enemySkill.name}」。`
      : `${battle.enemy.name}用「${enemySkill.name}」反击，造成 ${enemyDamage} 点伤害。`);
    if (battle.hp === 0) {
      messages.push(finishFight(state, 'lost'));
    }
  }
  battle.log.push(`第 ${battle.turn} 回合 · ${messages.join(' ')}`);
  battle.lastAction = { skillId: choice.skillId, enemySkillId, matched, damage, enemyDamage, action, evaded };
  return { ...battle.lastAction, multiplier, score: choice.score };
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
    !monster.training || typeof monster.training !== 'object' ||
    Array.isArray(monster.training)) return false;
  return Object.entries(monster.training).every(([id, samples]) => (monster.skills.includes(id) || Object.hasOwn(COMMANDS, id)) &&
    Array.isArray(samples) && samples.length <= MAX_SAMPLES && samples.every(validSample));
}

function validBattle(battle, activeId) {
  if (battle === null) return true;
  if (!battle || battle.ownerId !== activeId || !['wild', 'spar'].includes(battle.kind) ||
    !['active', 'won', 'lost', 'escaped'].includes(battle.status) || !nonnegative(battle.turn) ||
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

function validLesson(state) {
  const lesson = state.lesson;
  if (lesson === null) return state.stage !== 'starter-training';
  if (!lesson || lesson.ownerId !== state.activeId || !nonnegative(lesson.attempts) || lesson.attempts >= 20 ||
    !Array.isArray(lesson.recent) || lesson.recent.length !== Math.min(5, lesson.attempts) ||
    !lesson.recent.every(value => typeof value === 'boolean') ||
    (lesson.template === null ? lesson.attempts !== 0 : !validSample(lesson.template))) return false;
  if (state.stage === 'starter-training') {
    return lesson.skillId === 'tackle' && lesson.cost === 0 && lesson.template === null;
  }
  return state.stage === 'camp' && Object.hasOwn(SKILLS, lesson.skillId) &&
    nonnegative(lesson.cost) && !currentMonster(state).skills.includes(lesson.skillId);
}

function migrate(state) {
  if (!Array.isArray(state.roster) || !state.roster.length ||
      !state.roster.every(monster => monster && nonnegative(monster.insight))) throw new Error('旧版营地余额或伙伴数据损坏。');
  state.wallet = state.roster.reduce((total, monster) => total + monster.insight, state.wallet ?? 0);
  for (const monster of state.roster) delete monster.insight;
  state.version = 2;
  state.stage = 'camp';
  state.lesson = null;
  if (state.battle) state.battle.lastAction ??= null;
}

export function restoreGame(raw) {
  if (raw == null) return newGame();
  const state = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
  if (state?.version === 1) migrate(state);
  if (!state || state.version !== 2 || !['choose', 'starter-training', 'first-battle', 'camp'].includes(state.stage) ||
    !Array.isArray(state.roster) || !state.roster.every(validMonster) ||
    new Set(state.roster.map(m => m.id)).size !== state.roster.length || !nonnegative(state.wins) || !nonnegative(state.wallet) ||
    !Array.isArray(state.seen) || !state.seen.every(id => WILDS.some(wild => wild.id === id)) ||
    !validBattle(state.battle, state.activeId)) throw new Error('无法读取营地存档，请检查存档格式。');
  if (state.stage === 'choose') {
    if (state.roster.length || state.activeId !== null || state.battle !== null || state.lesson !== null) throw new Error('初始存档中的伙伴数据有误。');
  } else {
    const monster = currentMonster(state);
    if (!monster || !validLesson(state)) throw new Error('伙伴或课程存档损坏。');
    if (state.stage === 'starter-training' && (state.battle !== null || !monster.skills.includes('tackle'))) throw new Error('初始课程存档损坏。');
    if (state.stage === 'first-battle' && (!monster.training.tackle?.length || (state.battle && state.battle.kind !== 'wild'))) throw new Error('初战存档损坏。');
  }
  return state;
}
