import test from 'node:test';
import assert from 'node:assert/strict';
import {
  act, createMonster, currentMonster, damageMultiplier, endBattle, MAX_SAMPLES,
  addLessonTemplate, attemptLesson, chooseStarter, newGame, restoreGame, selectMonster,
  SHOP_SKILLS, SKILLS, startBattle, startGuestSpar, startLesson, startSpar, train,
} from '../web/game.mjs';

function sample(band) {
  return Array.from({ length: 8 }, () => Array.from({ length: 16 }, (_, i) => Number(i === band || i === 15)));
}

function v1Monster(id, preset, skills, insight = 0) {
  return { id, name: id, description: '旧营地伙伴', preset, image: '', training: {}, skills, insight };
}

function oldSave() {
  return {
    version: 1, roster: [
      v1Monster('旧友', 'grove', ['bramble', 'brace'], 2),
      v1Monster('石头', 'crag', ['tumble', 'brace'], 3),
    ], activeId: '旧友', battle: null, wins: 3, seen: [],
  };
}

function camp() { return restoreGame(oldSave()); }

test('choose one of three starters, bind tackle once, then finish a real first battle before entering camp', () => {
  for (const preset of ['grove', 'crag', 'tide']) {
    let state = restoreGame(null);
    assert.equal(currentMonster(state), null);
    assert.deepEqual(state, restoreGame(JSON.stringify(state)));
    assert.equal(state.stage, 'choose');
    assert.throws(() => startBattle(state), /先选择/);
    assert.throws(() => startSpar(state, 'external'), /伙伴/);
    assert.throws(() => startLesson(state, 'gust'), /初次/);
    const partner = chooseStarter(state, preset);
    assert.equal(partner.preset, preset);
    assert.deepEqual(partner.skills, ['tackle']);
    assert.equal(state.stage, 'starter-training');
    assert.throws(() => chooseStarter(state, 'grove'), /已经/);
    assert.throws(() => startBattle(state), /录下/);
    assert.throws(() => addLessonTemplate(state, []), /有效/);
    state = restoreGame(state);
    addLessonTemplate(state, sample(1));
    assert.equal(state.stage, 'first-battle');
    assert.equal(state.lesson, null);
    assert.deepEqual(currentMonster(state).training.tackle, [sample(1)]);
    startBattle(state, 'grove');
    act(state, { mode: 'tactic', command: 'escape' });
    assert.equal(state.battle.status, 'escaped');
    assert.equal(state.wallet, 0);
    endBattle(state);
    assert.equal(state.stage, 'first-battle');
    startBattle(state, 'grove');
    while (state.battle.status === 'active') act(state, { mode: 'command', db: 65, features: sample(1) });
    assert.equal(state.stage, 'camp');
    assert.equal(state.wallet, 1);
    assert.equal(state.wins, 1);
    assert.throws(() => act(state), /对战/);
    assert.throws(() => createMonster(state, {}), /后续版本/);
    assert.equal(state.wallet, 1);
  }
});

test('paid course reserves currency once and learns only after a complete rolling five-trial window', () => {
  let state = camp();
  const id = currentMonster(state).id;
  assert.equal(SHOP_SKILLS.length, 6);
  const original = sample(2);
  startLesson(state, 'chime');
  assert.equal(state.wallet, 3);
  assert.equal(state.lesson.ownerId, id);
  assert.equal(state.lesson.template, null);
  assert.throws(() => selectMonster(state, '石头'), /完成/);
  assert.throws(() => startLesson(state, 'gust'), /当前课程/);
  assert.equal(state.wallet, 3);
  assert.throws(() => attemptLesson(state, original), /范本/);
  addLessonTemplate(state, original);
  assert.throws(() => addLessonTemplate(state, sample(9)), /已经/);
  assert.throws(() => attemptLesson(state, []), /有效/);
  assert.equal(state.lesson.attempts, 0);
  for (const correct of [false, false, true, false, true]) {
    const result = attemptLesson(state, correct ? original : sample(8));
    assert.equal(result.passed, correct);
    assert.equal(result.status, 'ongoing');
  }
  state = restoreGame(JSON.stringify(state));
  assert.equal(state.lesson.attempts, 5);
  const result = attemptLesson(state, original);
  assert.deepEqual(result.recent, [false, true, false, true, true]);
  assert.equal(result.status, 'learned');
  assert.equal(state.lesson, null);
  assert.equal(state.wallet, 3);
  assert.deepEqual(currentMonster(state).training.chime, [original]);
  assert.ok(currentMonster(state).skills.includes('chime'));
  assert.throws(() => startLesson(state, 'chime'), /已经/);
});

test('trial 20 may graduate; an unsuccessful course ends and retry charges again', () => {
  for (const shouldLearn of [false, true]) {
    const state = camp();
    startLesson(state, 'gust');
    addLessonTemplate(state, sample(1));
    for (let i = 1; i <= 20; i++) {
      const result = attemptLesson(state, sample(shouldLearn && i >= 18 ? 1 : 8));
      assert.equal(result.status, i < 20 ? 'ongoing' : shouldLearn ? 'learned' : 'failed');
    }
    assert.equal(state.wallet, 4);
    assert.equal(state.lesson, null);
    assert.equal(currentMonster(state).skills.includes('gust'), shouldLearn);
    if (!shouldLearn) {
      startLesson(state, 'gust');
      assert.equal(state.wallet, 3);
      assert.equal(state.lesson.attempts, 0);
    }
  }
  const poor = camp();
  poor.wallet = 0;
  assert.throws(() => startLesson(poor, 'chime'), /灵感/);
  assert.equal(poor.lesson, null);
});

test('v1 migrates all partners, learned skills, recordings, currency and a live battle exactly once', () => {
  const raw = oldSave();
  raw.roster[1].training.tumble = [sample(4)];
  raw.roster[1].image = 'data:image/png;base64,YQ==';
  const original = camp();
  startBattle(original, 'crag');
  act(original);
  raw.battle = original.battle;
  delete raw.battle.lastAction;
  const state = restoreGame(raw);
  assert.equal(state.wallet, 5);
  assert.equal(state.roster.length, 2);
  assert.equal(state.battle.turn, 1);
  assert.equal(state.battle.lastAction, null);
  assert.deepEqual(state.roster[1].training, raw.roster[1].training);
  assert.deepEqual(state.roster[1].skills, raw.roster[1].skills);
  assert.equal(state.roster[1].image, raw.roster[1].image);
  assert.equal(restoreGame(state).wallet, 5);
  assert.equal(raw.version, 1);
  assert.equal(raw.roster[0].insight, 2);
});

test('first battle allows tactical voice references and matching dodge/escape, independent of skill slots', t => {
  t.mock.method(Math, 'random', () => 0.3);
  const state = newGame();
  const partner = chooseStarter(state, 'tide');
  addLessonTemplate(state, sample(1));
  startBattle(state, 'tide');
  train(state, 'dodge', sample(2));
  train(state, 'escape', sample(3));
  assert.deepEqual(partner.skills, ['tackle']);
  const dodge = act(state, { mode: 'command', db: 65, features: sample(2) });
  assert.equal(dodge.action, 'dodge');
  assert.equal(dodge.evaded, true);
  assert.equal(dodge.damage + dodge.enemyDamage, 0);
  assert.ok(dodge.enemySkillId);
  assert.equal(state.battle.hp, 100);
  const miss = act(state, { mode: 'command', db: 65, features: sample(5), skillId: 'dodge' });
  assert.equal(miss.evaded, false);
  assert.equal(miss.matched, false);
  assert.ok(miss.enemyDamage > 0);
  const escape = act(state, { mode: 'command', db: 65, features: sample(3) });
  assert.equal(escape.action, 'escape');
  assert.equal(escape.enemySkillId, null);
  assert.equal(state.battle.status, 'escaped');
  assert.equal(state.battle.turn, 3);
  assert.equal(state.stage, 'first-battle');
  assert.deepEqual(restoreGame(state).battle.lastAction, state.battle.lastAction);
  assert.equal(state.wallet, 0);
});

test('dodge has a 65% chance for direct and voice commands, and a failed dodge takes a counterattack', t => {
  let roll = 0;
  t.mock.method(Math, 'random', () => roll);
  const state = camp();
  train(state, 'dodge', sample(3));
  startBattle(state, 'crag');
  for (const mode of ['command', 'tactic']) {
    const command = { mode, command: 'dodge', features: sample(3), db: 65 };
    roll = 0.649;
    const hit = act(state, command);
    assert.equal(hit.evaded, true);
    assert.equal(hit.enemyDamage, 0);
    roll = 0.65;
    const miss = act(state, command);
    assert.equal(miss.action, 'dodge');
    assert.equal(miss.matched, true);
    assert.equal(miss.evaded, false);
    assert.equal(miss.damage, 0);
    assert.equal(miss.enemyDamage, 10);
    assert.equal(state.battle.status, 'active');
    assert.ok(miss.enemySkillId);
  }
  assert.equal(state.battle.hp, 80);
});

test('free moves deal half damage, and a refreshed battle resumes on the same turn', () => {
  let state = camp();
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
  const state = camp();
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
  const state = camp();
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
  assert.equal(state.wins, 3);
});

test('sparring with another camp partner gives no reward and preserves individual skills and voices', () => {
  const state = camp();
  const first = currentMonster(state);
  train(state, 'bramble', sample(2));
  selectMonster(state, '石头');
  train(state, 'tumble', sample(4));
  const battle = startSpar(state, first.id);
  assert.equal(battle.enemy.name, '旧友');
  while (battle.status === 'active') act(state, { mode: 'command', db: 65, features: sample(4) });
  assert.equal(battle.status, 'won');
  assert.equal(state.wallet, 5);
  assert.equal(state.wins, 3);
  selectMonster(state, first.id);
  assert.deepEqual(currentMonster(state).training.bramble, [sample(2)]);
  assert.deepEqual(state.seen, []);
});

test('foreign sparring cards contain only known skills and use them at free-mode power', () => {
  const state = camp();
  const card = { id: 'external-id', name: '月月', preset: 'tide', skills: ['gust'] };
  assert.throws(() => startGuestSpar(state, { ...card, skills: ['__proto__'] }), /无效/);
  assert.throws(() => startGuestSpar(state, { ...card, id: state.activeId }), /另一只/);
  assert.throws(() => startGuestSpar(state, { ...card, name: '' }), /名字/);
  assert.equal(state.battle, null);
  startGuestSpar(state, card);
  assert.equal(act(state, { skillId: 'bramble' }).enemyDamage, SKILLS.gust.power / 2);
  endBattle(state);
  assert.equal(state.wins, 3);
});

test('sparring keeps the embedded portrait across a reload and rejects malformed or remote thumbnails', () => {
  const state = camp();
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

test('75% matches in lessons and combat, and a near miss still displays below the threshold', () => {
  const state = camp();
  const template = [Array(16).fill(0)];
  // For a one-frame sample, exp(-distance) is its exact similarity score.
  function recording(score) {
    const frame = [...template[0]];
    frame[0] = -Math.log(score);
    return [frame];
  }
  startLesson(state, 'chime');
  addLessonTemplate(state, template);
  const trials = [0.7499, 0.75, 0.7601, 0.74, 0.7601];
  for (const [index, score] of trials.entries()) {
    const result = attemptLesson(state, recording(score));
    assert.equal(result.passed, score >= 0.75);
    assert.equal(result.status, index === 4 ? 'learned' : 'ongoing');
  }
  startBattle(state, 'tide');
  for (const [score, matched, display] of [[0.7499, false, 74], [0.75, true, 75], [0.7601, true, 76]]) {
    const turn = act(state, { mode: 'command', db: 65, features: recording(score) });
    assert.equal(turn.skillId, 'chime');
    assert.equal(turn.matched, matched);
    assert.equal(turn.damage > 0, matched);
    assert.ok(state.battle.log.at(-1).includes(`相似度 ${display}%`));
  }
});

test('corrupt saves fail explicitly and a new trainer starts with an independent roster', () => {
  const state = camp();
  const second = camp();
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
