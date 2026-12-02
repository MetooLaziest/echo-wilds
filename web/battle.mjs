import {
  WILDS, SKILLS, COMMANDS, DODGE_CHANCE, MATCH_THRESHOLD, act, currentMonster, endBattle, train,
  startBattle, startGuestSpar, startSpar,
} from './game.mjs';
import { escapeHtml, pageHead, art, tag, places, icon } from './ui.mjs';
import { liveControls, mountLive } from './live-battle.mjs';
import { mountRecorder } from './training.mjs';

function encounterCards() {
  return WILDS.map(wild => `
    <article class="panel">
      <img class="card-img" src="${art(wild)}" alt="${wild.name}">
      <div class="micro">${escapeHtml(places[wild.preset])}</div>
      <div class="card-name"><h2>${wild.name}</h2>${tag(wild.preset)}</div>
      <p class="caption">${wild.description}</p>
      <div class="panel-foot"><span class="hp-num">HP ${wild.maxHp}</span>
        <button class="btn outline small" data-wild="${wild.id}" aria-label="挑战${wild.name}">挑战</button></div>
    </article>`).join('');
}

function field(state, onChest) {
  if (state.stage === 'first-battle') {
    return pageHead('FIRST ENCOUNTER', '初次对战', '伙伴已准备好在萤光林地使用撞击。') +
      '<section class="panel"><h2>萤光林地 · 野生苔耳狐</h2><div class="actions"><button class="btn primary" data-wild="grove">开始初次对战</button></div></section>';
  }
  const partners = state.roster.filter(monster => monster.id !== state.activeId);
  return `${pageHead('FIELD ENCOUNTERS', '野外探索', '选择栖息地，带上伙伴迎战原野里的怪兽。')}
    <div class="panelhead">
      <h2>野生怪兽</h2><button class="btn primary small" data-action="random">${icon('shuffle')}随机遭遇</button>
    </div>
    <div class="encounters">${encounterCards()}</div>
    ${partners.length || !onChest ? `<section class="panel cardsub">
      <div class="panelhead"><h2>伙伴切磋</h2></div>
      <p class="caption">${onChest ? '选择营地里的另一位伙伴与它交手。' : '选择营地里的另一位伙伴，或导入好友分享的伙伴卡，与它的已学技能交手。'}切磋结束后体力恢复，双方灵感不变。</p>
      ${partners.length ? `<label class="field">切磋对手<select id="spar-partner">
        ${partners.map(monster => `<option value="${escapeHtml(monster.id)}">${escapeHtml(monster.name)}</option>`).join('')}
      </select></label>` : ''}
      <div class="actions">
        ${partners.length ? '<button class="btn primary" data-action="spar">开始伙伴切磋</button>' : ''}
        ${onChest ? '' : `<button class="btn outline" data-action="import">导入伙伴卡切磋</button>
        <input class="file" id="guest-card" type="file" accept=".json,application/json" aria-label="选择伙伴卡 JSON 文件">`}
      </div>
    </section>` : ''}`;
}

function healthPanel(monster, hp, max, label, side) {
  const fill = hp / max * 100;
  return `<div class="battle-hud battle-hud--${side}">
    <div class="battle-hud__inside">
      <div class="battle-hud__name"><span class="battle-hud__mark" aria-hidden="true"></span><h2>${escapeHtml(monster.name)}</h2></div>
      <div class="battle-hud__meta"><span>${label}</span>${tag(monster.preset)}</div>
      <div class="battle-hud__health">
        <b aria-hidden="true">HP</b>
        <div class="battle-hud__track" role="meter" aria-label="${escapeHtml(monster.name)}的体力" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${hp}">
          <i class="${fill <= 25 ? 'low' : ''}" style="width:${fill}%"></i>
        </div>
        <span>${hp} / ${max}</span>
      </div>
    </div>
  </div>`;
}

function battler(monster, side) {
  const portrait = art(monster);
  const custom = portrait.startsWith('data:');
  const pose = side === 'enemy' ? 'front' : 'back';
  const source = custom ? portrait : `art/${monster.preset}-${pose}.webp`;
  return `<div class="battler battler--${side}" aria-hidden="true">
    <div class="battler__figure${custom ? ' battler__portrait' : ''}">
      <img src="${source}" alt="" draggable="false">
    </div>
  </div>`;
}

function knownCommands(monster) {
  const available = [...monster.skills, ...Object.keys(COMMANDS)].filter(id => monster.training[id]?.length);
  const commands = available.map(id => (SKILLS[id] || COMMANDS[id]).name).join('、');
  return commands ? `可识别口令：${commands}。` : '可以先为战术绑定口令，或在训练场录入技能口令。';
}

function controls(state, monster, mode, reference) {
  const battle = state.battle;
  if (battle.status !== 'active') {
    if (battle.status === 'escaped' && state.stage === 'first-battle') {
      return '<h2>安全撤离</h2><p class="caption">初次对战尚未完成。伙伴已恢复体力，可以回到萤光林地再次尝试。</p><div class="actions"><button class="btn primary" data-wild="grove">重新挑战苔耳狐</button></div>';
    }
    const reward = battle.status === 'won' && battle.kind === 'wild';
    const title = {won:'对战获胜',lost:'对战结束',escaped:'安全撤离'}[battle.status];
    return `<h2>${title}</h2><p class="caption">${reward ? `获得 1 点灵感 · 余额 ${state.wallet} 点。` : '伙伴已恢复体力。'}
        ${battle.firstEncounter ? '即将返回营地。' : ''}</p>
      <div class="actions">${battle.firstEncounter ? '<button class="btn primary" data-action="camp">返回营地</button>' :
        `${reward ? '<button class="btn primary" data-action="learn">去学习技能</button>' : ''}
        <button class="btn outline" data-action="leave">继续探索</button>`}</div>`;
  }
  const tactics = Object.values(COMMANDS).map(tactic =>
    `<button class="btn small outline" data-tactic="${tactic.id}">${tactic.name}</button>`).join('');
  const templates = Object.values(COMMANDS).map(tactic =>
    `<button class="textbtn" data-bind="${tactic.id}">${monster.training[tactic.id]?.length ? '重录' : '绑定'}「${tactic.name}」</button>`).join('');
  return `<div class="panelhead"><h2>${mode === "command" ? "即时指令" : "回合行动"}</h2><div class="arena-tactics" role="group" aria-label="直接下达战术指令">${tactics}</div></div>
    <p class="caption arena-evade-tip">${mode === "command" ? "对手蓄力时喊「快闪开」，本次闪避率从 15% 提高到 80%，并打断己方尚未命中的招式。" : `「快闪开」放弃进攻，本回合有 ${Math.round(DODGE_CHANCE * 100)}% 的机会避开反击。`}</p>
    <div class="choices" role="group" aria-label="选择对战模式">
      <button class="choice ${mode === 'free' ? 'active' : ''}" aria-pressed="${mode === 'free'}" data-mode="free">自由模式</button>
      <button class="choice ${mode === 'command' ? 'active' : ''}" aria-pressed="${mode === 'command'}" data-mode="command">指令模式</button>
    </div>
    ${mode === 'free'
      ? `<p class="caption">伙伴自主选择已学技能，以 0.5 倍威力出招。</p>
        <div class="actions"><button class="btn primary" data-action="attack">${icon('sword')}自由出招</button></div>`
      : `${reference ? `<p class="notice">请说「${COMMANDS[reference].name}」作为战术范本，本次录音不消耗回合。</p>` :
          `<p class="caption"><span data-known-commands>${knownCommands(monster)}</span>
          相似度达到 ${Math.round(MATCH_THRESHOLD * 100)}% 即可响应。65 dB 的技能伤害为 1.1 倍。</p>`}
        ${reference ? '<div id="battle-recorder"></div>' : liveControls(battle.offerDodge)}
        <div class="arena-bindings">${reference ? '<button class="textbtn" data-action="cancel-bind">返回战斗指令</button>' : templates}</div>`}`;
}

function arena(state, mode, lastMove, reference) {
  const battle = state.battle;
  const monster = currentMonster(state);
  const wild = battle.kind === 'wild';
  const location = wild ? places[battle.enemy.preset] : '训练家营地';
  const enemyRole = wild ? '野生怪兽' : '切磋对手';
  const result = battle.status === 'active' ? (mode === 'command' ? '即时对战' : `第 ${battle.turn + 1} 回合`) : '对战结束';
  return `<div class="arena-heading">
      <div><span class="micro">${wild ? 'WILD ENCOUNTER' : 'PARTNER BATTLE'}</span><h1>${wild ? '野外对战' : '伙伴切磋'}</h1></div>
      <span class="arena-location">${icon('pin')}${escapeHtml(location)}</span>
    </div>
    <section class="battle-frame" aria-label="对战场景">
      <div class="battle-stage">
        ${healthPanel(battle.enemy, battle.enemyHp, battle.enemy.maxHp, enemyRole, 'enemy')}
        ${battler(battle.enemy, 'enemy')}
        ${battler(monster, 'player')}
        ${healthPanel(monster, battle.hp, battle.maxHp, '出战伙伴', 'player')}
        <div class="arena-effects" aria-hidden="true"></div>
      </div>
      <div class="battle-message">
        <span class="battle-message__turn">${result}</span>
        <p role="status">${escapeHtml(lastMove || battle.log.at(-1))}</p>
      </div>
      <div class="arena-skills" aria-label="伙伴已学技能"><strong>伙伴技能</strong><div class="chips">
        ${monster.skills.map(id => `<span class="chip">${SKILLS[id].name}</span>`).join('')}
      </div></div>
    </section>
    <div class="two-col battle-body arena-desk">
      <section class="panel arena-controls">${controls(state, monster, mode, reference)}</section>
      <section class="panel arena-log">
        <div class="panelhead"><h2>对战记录</h2><span class="hp-num">已记录 ${battle.turn} 次行动</span></div>
        <ol class="log" reversed>${[...battle.log].reverse().map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ol>
      </section>
    </div>`;
}

const effectTime = 620;

function pause(ms, signal) {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return; }
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

function showHealth(main, side, hp, max) {
  const hud = main.querySelector(`.battle-hud--${side}`);
  const track = hud.querySelector('[role="meter"]');
  track.setAttribute('aria-valuenow', hp);
  const fill = track.querySelector('i');
  fill.style.width = (hp / max * 100) + '%';
  fill.classList.toggle('low', hp / max <= 0.25);
  hud.querySelector('.battle-hud__health span').textContent = hp + ' / ' + max;
}

async function playTurn(main, battle, move, signal) {
  const overlay = main.querySelector('.arena-effects');
  if (!overlay) return;
  const line = main.querySelector('.battle-message p');
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const duration = reduced ? 100 : effectTime;
  const enemy = battle.enemy.name;
  async function show(id, side, motion) {
    const target = main.querySelector(`.battler--${side} .battler__figure`);
    const cancel = !reduced && globalThis.EchoEffects?.play(overlay, id, { side, target, duration });
    if (motion) target.classList.add(motion);
    try { await pause(duration, signal); }
    finally {
      if (typeof cancel === 'function') cancel();
      if (motion) target.classList.remove(motion);
    }
  }
  if (move.matched && move.action === 'skill') {
    line.textContent = `伙伴释放「${SKILLS[move.skillId].name}」，造成 ${move.damage} 点伤害。`;
    showHealth(main, 'enemy', battle.enemyHp, battle.enemy.maxHp);
    await show(move.skillId, 'enemy', move.damage > 0 ? 'battler__hit' : '');
  } else if (move.matched) {
    const dodge = move.action === 'dodge';
    line.textContent = dodge ? '快闪开！伙伴尝试避开反击。' : '收到逃跑指令，伙伴正在撤离。';
    await show(move.action, 'player', dodge ? 'battler__evade' : 'battler__escape');
  } else {
    line.textContent = '口令未匹配，伙伴停下了动作。';
    await pause(reduced ? 100 : 350, signal);
  }
  if (signal.aborted || !move.enemySkillId) return;
  const counter = SKILLS[move.enemySkillId].name;
  if (move.evaded) {
    line.textContent = `${enemy}用「${counter}」反击，伙伴闪开了！`;
    // Play the enemy move on the vacated spot while the partner is displaced.
    await show(move.enemySkillId, 'player', 'battler__evade');
  } else {
    line.textContent = `${move.matched && move.action === 'dodge' ? '没能闪开。' : ''}${enemy}用「${counter}」反击，造成 ${move.enemyDamage} 点伤害。`;
    showHealth(main, 'player', battle.hp, battle.maxHp);
    await show(move.enemySkillId, 'player', move.enemyDamage ? 'battler__hit' : '');
  }
}

export function mountBattle({ main, state, commit, go, notice, signal, onChest }) {
  let mode = state.battle?.mode ?? (state.stage === 'first-battle' ? 'command' : 'free');
  let pending = Promise.resolve();
  function save(change) {
    const work = pending.then(async () => { state = await commit(change); return state; });
    pending = work.catch(() => {});
    return work;
  }
  let reference = null;
  let lastMove = '';
  let view;
  let busy = false;
  signal.addEventListener('abort', () => view?.abort(), { once: true });

  async function run(work) {
    if (busy || signal.aborted) return;
    busy = true;
    const controls = main.querySelector('.arena-controls');
    if (controls) controls.inert = true;
    try { await work(); }
    catch (error) { if (!signal.aborted) { notice(error.message); if (view?.signal.aborted) render(); } }
    finally {
      busy = false;
      if (controls) controls.inert = false;
    }
  }

  async function takeTurn(options) {
    let move;
    state = await save(draft => { move = act(draft, options); });
    if (signal.aborted) return;
    const metrics = options.mode === 'command' ? `估算 ${options.db} dB · 相似度 ${Math.floor(move.score * 100)}% · ` : '';
    let label = !move.matched ? '口令未匹配' : move.action === 'skill'
      ? SKILLS[move.skillId].name + ' × ' + move.multiplier.toFixed(2) : COMMANDS[move.action].name;
    if (move.matched && move.action === 'dodge') label += move.evaded ? '成功' : '未能闪开';
    lastMove = `${metrics}${label} · 造成 ${move.damage} 点伤害 · 受到 ${move.enemyDamage} 点反击伤害`;
    try { await playTurn(main, state.battle, move, signal); }
    finally { render(); }
  }

  async function closeBattle(destination) {
    state = await save(draft => endBattle(draft));
    if (signal.aborted) return;
    if (destination) { go(destination); return; }
    lastMove = '';
    reference = null;
    mode = 'free';
    render();
  }

  function render() {
    if (signal.aborted) return;
    view?.abort();
    view = new AbortController();
    const currentView = view.signal;
    main.innerHTML = state.battle ? arena(state, mode, lastMove, reference) : field(state, onChest);
    let liveCommand;
    if (state.battle?.status === 'active' && mode === 'command' && !reference) {
      liveCommand = mountLive({ main, onChest, signal:currentView, getState:() => state, save, finish:render,
        onLearnDodge() {
          main.querySelector('[data-known-commands]').textContent = knownCommands(currentMonster(state));
          main.querySelector('[data-bind="dodge"]').textContent = '重录「快闪开」';
        },
        update() {
          const b = state.battle;
          showHealth(main, 'player', b.hp, b.maxHp);
          showHealth(main, 'enemy', b.enemyHp, b.enemy.maxHp);
          const list = main.querySelector('.arena-log ol');
          const items = b.log.slice(-35).reverse().map(line => {
            const li = document.createElement('li');
            li.textContent = line;
            return li;
          });
          list.replaceChildren(...items);
          main.querySelector('.arena-log .hp-num').textContent = '已记录 ' + b.turn + ' 次行动';
        }
      });
    }
    const recorder = main.querySelector('#battle-recorder');
    if (recorder) {
      mountRecorder(recorder, {
        signal: currentView, label: '录制「' + COMMANDS[reference].name + '」范本',
        onRecord: recording => run(async () => {
          if (currentView.aborted) return;
          const id = reference;
          state = await save(draft => train(draft, id, recording.sample));
          if (signal.aborted) return;
          reference = null;
          notice('已绑定「' + COMMANDS[id].name + '」，现在可以直接喊口令。');
          render();
        }),
      });
    }
    if (state.battle?.firstEncounter && ['won', 'lost'].includes(state.battle.status)) {
      pause(2300, currentView).then(() => {
        if (!currentView.aborted) void run(() => closeBattle('camp'));
      });
    }

    main.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !main.contains(button)) return;
      const { action, tactic, bind, mode: nextMode, wild } = button.dataset;
      if (!action && !tactic && !bind && !nextMode && !wild) return;
      void run(async () => {
        if (tactic && mode === 'command') {
          if (liveCommand) liveCommand(tactic);
          return;
        }
        if (tactic) { reference = null; await takeTurn({mode:'tactic',command:tactic}); return; }
        if (action === 'attack') { await takeTurn({mode:'free'}); main.querySelector('[data-action="attack"]')?.focus(); return; }
        if (['leave','camp','learn'].includes(action)) {
          await closeBattle(action === 'learn' ? 'training' : action === 'camp' ? 'camp' : null);
          return;
        }
        if (action === 'import') { main.querySelector('#guest-card').click(); return; }
        if (nextMode) {
          if (mode === nextMode && !reference) return;
          view.abort();
          await save(draft => { draft.battle.mode = nextMode; });
          mode = nextMode;
          reference = null;
        } else if (bind || action === 'cancel-bind') {
          reference = bind ?? null;
        } else if (wild || action === 'random') {
          mode = state.stage === 'first-battle' ? 'command' : 'free';
          state = await save(draft => startBattle(draft, wild));
          lastMove = '';
          reference = null;
        } else if (action === 'spar') {
          const id = main.querySelector('#spar-partner').value;
          state = await save(draft => startSpar(draft, id));
          lastMove = '';
        } else { return; }
        render();
        if (nextMode) main.querySelector('[aria-pressed="true"]')?.focus();
        if (bind) main.querySelector('[data-record]')?.focus();
      });
    }, { signal: currentView });

    const upload = main.querySelector('#guest-card');
    upload?.addEventListener('change', () => {
      void run(async () => {
        const file = upload.files[0];
        upload.value = '';
        if (!file) return;
        if (file.size > 384 * 1024) throw new Error('伙伴卡文件过大，请选择导出的 JSON 伙伴卡。');
        const text = await file.text();
        if (currentView.aborted) return;
        let card;
        try { card = JSON.parse(text); } catch { throw new Error('文件内容无法解析，请选择有效的 JSON 伙伴卡。'); }
        if (card?.format !== 'echo-wilds-partner' || card.version !== 1) throw new Error('请选择第一版 Echo Wilds 伙伴卡。');
        state = await save(draft => startGuestSpar(draft, card));
        lastMove = '';
        render();
      });
    }, { signal: currentView });
  }
  render();
}
