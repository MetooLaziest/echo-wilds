import test from 'node:test';
import assert from 'node:assert/strict';
import {
  act, createMonster, currentMonster, damageMultiplier, endBattle, learnSkill, MAX_SAMPLES,
  newGame, restoreGame, selectMonster, SKILLS, startBattle, startGuestSpar, startSpar, train,
} from '../web/game.mjs';

function sample(band) {
  return Array.from({ length: 8 }, () => Array.from({ length: 16 }, (_, i) => Number(i === band || i === 15)));
}

test('free moves deal half damage, and a refreshed battle resumes on the same turn', () => {
  let state = newGame();
  startBattle(state, 'grove');
  const move = act(state, { skillId: 'bramble' });
  assert.equal(move.damage, 10);
  state = restoreGame(JSON.stringify(state));
  assert.equal(state.battle.enemyHp, 36);
  assert.equal(state.battle.turn, 1);
  assert.equal(state.battle.hp, 93);
  assert.throws(() => startBattle(state), /对战/);
  assert.throws(() => train(state, 'bramble', sample(2)), /对战/);
  assert.deepEqual(state.seen, ['grove']);
});

test('recorded commands auto-select a skill, use the volume bonus, and keep the most recent five samples', () => {
  const state = newGame();
  for (let i = 0; i <= MAX_SAMPLES; i++) train(state, 'bramble', sample(i));
  const monster = currentMonster(state);
  assert.equal(monster.training.bramble.length, MAX_SAMPLES);
  assert.deepEqual(monster.training.bramble[0], sample(1));
  train(state, 'brace', sample(8));
  startBattle(state, 'tide');
  const attack = act(state, { mode: 'command', features: sample(2), db: 65 });
  assert.equal(attack.score, 1);
  assert.equal(attack.skillId, 'bramble');
  assert.equal(attack.damage, 22);
  const guard = act(state, { mode: 'command', features: sample(8), db: 60 });
  assert.equal(guard.skillId, 'brace');
  assert.equal(guard.damage, 14);
  assert.equal(guard.enemyDamage, 8);
  assert.equal(damageMultiplier(30), 1);
  assert.equal(damageMultiplier(65), 1.1);
  assert.equal(damageMultiplier(70), 1.2);
  assert.equal(damageMultiplier(88), 1.3);
});

test('untrained and low-similarity commands fail, and each failure costs a turn', () => {
  const state = newGame();
  train(state, 'bramble', sample(2));
  startBattle(state, 'tide');
  for (const skillId of ['brace', 'bramble']) {
    const failed = act(state, { mode: 'command', skillId, db: 75, features: sample(10) });
    assert.equal(failed.damage, 0);
    assert.equal(failed.matched, false);
    assert.equal(failed.enemyDamage, 13);
  }
  assert.equal(state.battle.turn, 2);
  assert.throws(() => act(state, { mode: 'command', features: sample(10), db: NaN }), /音量/);
  assert.equal(state.battle.turn, 2);
  while (state.battle.status === 'active') act(state, { mode: 'command', db: 65, features: sample(10) });
  assert.equal(state.battle.status, 'lost');
  assert.equal(state.wins, 0);
});

test('wild victories reward one insight exactly once, which buys a permanent skill', () => {
  const state = newGame();
  const monster = currentMonster(state);
  assert.throws(() => learnSkill(state, 'gust'), /灵感/);
  assert.throws(() => train(state, 'gust', sample(2)), /学会/);
  startBattle(state, 'grove');
  while (state.battle.status === 'active') act(state, { skillId: 'bramble' });
  assert.equal(state.battle.status, 'won');
  assert.throws(() => act(state), /对战/);
  assert.equal(monster.insight, 1);
  assert.equal(state.wins, 1);
  endBattle(state);
  learnSkill(state, 'gust');
  assert.equal(monster.insight, 0);
  assert.throws(() => learnSkill(state, 'gust'), /已经/);
  const restored = currentMonster(restoreGame(JSON.stringify(state)));
  assert.ok(restored.skills.includes('gust'));
  assert.equal(restored.level, undefined);
});

test('each partner has separate training, skills and insight, and sparring gives no reward', () => {
  const state = newGame();
  const first = currentMonster(state);
  train(state, 'bramble', sample(2));
  const second = createMonster(state, { name: '石头', preset: 'crag', description: '爱在碎石间打滚' });
  assert.deepEqual(second.training, {});
  assert.ok(second.skills.includes('tumble'));
  assert.equal(state.activeId, second.id);
  train(state, 'tumble', sample(4));
  const battle = startSpar(state, first.id);
  assert.equal(battle.enemy.name, '苔耳狐');
  while (battle.status === 'active') act(state, { mode: 'command', skillId: 'tumble', db: 65, features: sample(4) });
  assert.equal(battle.status, 'won');
  assert.equal(state.wins, 0);
  assert.equal(second.insight, 0);
  selectMonster(state, first.id);
  assert.deepEqual(currentMonster(state).training.bramble, [sample(2)]);
  assert.deepEqual(state.seen, []);
});

test('foreign sparring cards contain only known skills and use them at free-mode power', () => {
  const state = newGame();
  const card = { id: 'external-id', name: '月月', preset: 'tide', skills: ['gust'] };
  assert.throws(() => startGuestSpar(state, { ...card, skills: ['__proto__'] }), /无效/);
  assert.throws(() => startGuestSpar(state, { ...card, id: state.activeId }), /另一只/);
  assert.throws(() => startGuestSpar(state, { ...card, name: '' }), /名字/);
  assert.equal(state.battle, null);
  startGuestSpar(state, card);
  assert.equal(act(state, { skillId: 'bramble' }).enemyDamage, SKILLS.gust.power / 2);
  endBattle(state);
  assert.equal(state.wins, 0);
});

test('sparring keeps the embedded portrait across a reload and rejects malformed or remote thumbnails', () => {
  const state = newGame();
  const card = { id: 'other', name: '溪溪', preset: 'tide', skills: ['ripple'] };
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Xh0AAAAASUVORK5CYII=';
  for (const bad of ['https://example.org/portrait.png', 'data:image/svg+xml;base64,YQ==',
    'data:image/png;base64,===', 'data:image/png;base64,AA#A', 'data:image/png;base64,A', image + 'A'.repeat(360000)]) {
    assert.throws(() => startGuestSpar(state, { ...card, image: bad }), /缩略图无效/);
    assert.equal(state.battle, null);
  }
  startGuestSpar(state, { ...card, image });
  assert.equal(restoreGame(JSON.stringify(state)).battle.enemy.image, image);
});

test('failed commands just below the match threshold show a percentage below 83', () => {
  const state = newGame();
  const original = sample(1);
  const near = original.map(frame => frame.map((value, index) => index === 1 ? value + 0.187 : value));
  train(state, 'bramble', original);
  startBattle(state, 'grove');
  const turn = act(state, { mode: 'command', db: 65, features: near });
  assert.ok(turn.score > 0.825 && turn.score < 0.83);
  assert.equal(turn.matched, false);
  assert.match(state.battle.log.at(-1), /相似度 82%/);
});

test('corrupt saves fail explicitly and a new trainer starts with an independent roster', () => {
  const state = restoreGame(null);
  const second = newGame();
  train(state, 'brace', sample(3));
  assert.deepEqual(currentMonster(second).training, {});
  assert.throws(() => restoreGame('garbage'), SyntaxError);
  assert.throws(() => restoreGame({ ...state, activeId: 'missing' }), /存档/);
  const wrong = structuredClone(state);
  wrong.roster[0].training.brace = [[[]]];
  assert.throws(() => restoreGame(wrong), /存档/);
  startBattle(state, 'crag');
  state.battle.enemy.skills = ['invalid'];
  assert.throws(() => restoreGame(state), /存档/);
});
