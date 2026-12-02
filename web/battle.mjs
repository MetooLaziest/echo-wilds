import {
  WILDS, SKILLS, MATCH_THRESHOLD, act, currentMonster, endBattle,
  startBattle, startGuestSpar, startSpar,
} from './game.mjs';
import { escapeHtml, pageHead, art, tag, places, icon } from './ui.mjs';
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

function field(state) {
  const partners = state.roster.filter(monster => monster.id !== state.activeId);
  return `${pageHead('FIELD ENCOUNTERS', '野外探索', '选择栖息地，带上伙伴迎战原野里的怪兽。')}
    <div class="panelhead">
      <h2>野生怪兽</h2><button class="btn primary small" data-action="random">${icon('shuffle')}随机遭遇</button>
    </div>
    <div class="encounters">${encounterCards()}</div>
    <section class="panel cardsub">
      <div class="panelhead"><h2>伙伴切磋</h2></div>
      <p class="caption">选择营地里的另一位伙伴，或导入好友分享的伙伴卡，与它的已学技能交手。切磋结束后体力恢复，双方灵感不变。</p>
      ${partners.length ? `<label class="field">切磋对手<select id="spar-partner">
        ${partners.map(monster => `<option value="${escapeHtml(monster.id)}">${escapeHtml(monster.name)}</option>`).join('')}
      </select></label>` : ''}
      <div class="actions">
        ${partners.length ? '<button class="btn primary" data-action="spar">开始伙伴切磋</button>' : ''}
        <button class="btn outline" data-action="import">导入伙伴卡切磋</button>
        <input class="file" id="guest-card" type="file" accept=".json,application/json" aria-label="选择伙伴卡 JSON 文件">
      </div>
    </section>`;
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

function battler(monster, side, damage) {
  const portrait = art(monster);
  const custom = portrait.startsWith('data:');
  const pose = side === 'enemy' ? 'front' : 'back';
  const source = custom ? portrait : `art/${monster.preset}-${pose}.webp`;
  return `<div class="battler battler--${side}" aria-hidden="true">
    <div class="battler__figure${custom ? ' battler__portrait' : ''}${damage > 0 ? ' battler__hit' : ''}">
      <img src="${source}" alt="" draggable="false">
    </div>
  </div>`;
}

function controls(battle, monster, mode) {
  if (battle.status !== 'active') {
    const reward = battle.status === 'won' && battle.kind === 'wild';
    return `<h2>${battle.status === 'won' ? '对战获胜' : '伙伴已返回营地'}</h2>
      <p class="caption">${reward
        ? `${escapeHtml(monster.name)}获得了 1 点灵感，目前共有 ${monster.insight} 点。`
        : '伙伴已补足体力，可以再次出发。'}</p>
      <div class="actions">${reward ? '<button class="btn primary" data-action="learn">去学习技能</button>' : ''}
      <button class="btn ${reward ? 'outline' : 'primary'}" data-action="leave">继续探索</button></div>`;
  }
  const bindings = monster.skills.filter(id => monster.training[id]?.length);
  const commands = bindings.map(id => SKILLS[id].name).join('、');
  return `<div class="panelhead"><h2>回合行动</h2><button class="textbtn" data-action="leave">撤回伙伴</button></div>
    <div class="choices" role="group" aria-label="选择对战模式">
      <button class="choice ${mode === 'free' ? 'active' : ''}" aria-pressed="${mode === 'free'}" data-mode="free">自由模式</button>
      <button class="choice ${mode === 'command' ? 'active' : ''}" aria-pressed="${mode === 'command'}" data-mode="command">指令模式</button>
    </div>
    ${mode === 'free'
      ? `<p class="caption">伙伴会自主选择已学技能，造成 0.5 倍基础伤害。</p>
        <div class="actions"><button class="btn primary" data-action="attack">${icon('sword')}自由出招</button></div>`
      : `<p class="caption">${commands ? `呼唤已训练的口令，伙伴可以回应${commands}。` : '这位伙伴还没有训练过口令。本场可用自由模式，回到训练场后即可绑定口令。'}
        相似度达到 ${Math.round(MATCH_THRESHOLD * 100)}% 即可释放，失败会消耗本回合。估算音量 65 dB 对应 1.1 倍伤害，75 dB 达到 1.3 倍上限。</p>
        ${commands ? '<div id="battle-recorder"></div>' : ''}`}`;
}

function arena(state, mode, lastMove, impact) {
  const battle = state.battle;
  const monster = currentMonster(state);
  const wild = battle.kind === 'wild';
  const location = wild ? places[battle.enemy.preset] : '训练家营地';
  const enemyRole = wild ? '野生怪兽' : '切磋对手';
  const result = battle.status === 'active' ? `第 ${battle.turn + 1} 回合` : '对战结束';
  return `<div class="arena-heading">
      <div><span class="micro">${wild ? 'WILD ENCOUNTER' : 'PARTNER BATTLE'}</span><h1>${wild ? '野外对战' : '伙伴切磋'}</h1></div>
      <span class="arena-location">${icon('pin')}${escapeHtml(location)}</span>
    </div>
    <section class="battle-frame" aria-label="对战场景">
      <div class="battle-stage">
        ${healthPanel(battle.enemy, battle.enemyHp, battle.enemy.maxHp, enemyRole, 'enemy')}
        ${battler(battle.enemy, 'enemy', impact?.damage)}
        ${battler(monster, 'player', impact?.enemyDamage)}
        ${healthPanel(monster, battle.hp, battle.maxHp, '出战伙伴', 'player')}
      </div>
      <div class="battle-message">
        <span class="battle-message__turn">${result}</span>
        <p role="status">${escapeHtml(lastMove || battle.log.at(-1))}</p>
      </div>
    </section>
    <div class="two-col battle-body arena-desk">
      <section class="panel arena-controls">${controls(battle, monster, mode)}</section>
      <section class="panel arena-log">
        <div class="panelhead"><h2>对战记录</h2><span class="hp-num">已完成 ${battle.turn} 回合</span></div>
        <ol class="log" reversed>${[...battle.log].reverse().map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ol>
      </section>
    </div>`;
}

export function mountBattle({ main, state, commit, go, notice, signal }) {
  let mode = 'free';
  let lastMove = '';
  let view;
  let busy = false;
  signal.addEventListener('abort', () => view?.abort(), { once: true });

  async function update(mutate) {
    busy = true;
    try { state = await commit(mutate); }
    finally { busy = false; }
  }

  async function attack(recording) {
    let result;
    await update(draft => {
      result = act(draft, recording
        ? { mode: 'command', features: recording.sample, db: recording.db }
        : { mode: 'free' });
    });
    const prefix = recording
      ? `估算 ${recording.db} dB · 相似度 ${Math.floor(result.score * 100)}% · `
      : '';
    lastMove = `${prefix}${result.matched ? SKILLS[result.skillId].name + ' × ' + result.multiplier.toFixed(2) : '口令未匹配'} · 伤害 ${result.damage} · 受到 ${result.enemyDamage} 点反击伤害`;
    return result;
  }

  function render(impact) {
    if (signal.aborted) return;
    view?.abort();
    view = new AbortController();
    const currentView = view.signal;
    main.innerHTML = state.battle ? arena(state, mode, lastMove, impact) : field(state);
    const recorder = main.querySelector('#battle-recorder');
    if (recorder) {
      mountRecorder(recorder, {
        signal: currentView, label: '录制战斗口令',
        onRecord: async recording => {
          if (currentView.aborted || busy) return;
          try {
            const impact = await attack(recording);
            render(impact);
          } catch (error) { if (!currentView.aborted) notice(error.message); }
        },
      });
    }

    main.addEventListener('click', async event => {
      if (busy) return;
      const button = event.target.closest('button');
      if (!button || !main.contains(button)) return;
      const action = button.dataset.action;
      let impact;
      try {
        if (button.dataset.mode) {
          mode = button.dataset.mode;
        } else if (button.dataset.wild || action === 'random') {
          await update(draft => startBattle(draft, button.dataset.wild));
        } else if (action === 'spar') {
          const id = main.querySelector('#spar-partner').value;
          await update(draft => startSpar(draft, id));
        } else if (action === 'import') {
          main.querySelector('#guest-card').click();
          return;
        } else if (action === 'attack') {
          impact = await attack();
        } else if (action === 'leave' || action === 'learn') {
          await update(draft => endBattle(draft));
          mode = 'free';
          lastMove = '';
          if (action === 'learn') { if (!signal.aborted) go('training'); return; }
        } else { return; }
        render(impact);
        if (!signal.aborted) {
          const next = button.dataset.mode ? main.querySelector('[aria-pressed="true"]') :
            action === 'attack' ? main.querySelector('[data-action="attack"]') ?? main.querySelector('[data-action="learn"]') ?? main.querySelector('[data-action="leave"]') : null;
          next?.focus();
        }
      } catch (error) { if (!currentView.aborted) notice(error.message); }
    }, { signal: currentView });

    const upload = main.querySelector('#guest-card');
    upload?.addEventListener('change', async () => {
      try {
        const file = upload.files[0];
        if (!file) return;
        if (file.size > 384 * 1024) throw new Error('伙伴卡文件过大，请选择导出的 JSON 伙伴卡。');
        const text = await file.text();
        if (currentView.aborted || busy) return;
        let card;
        try { card = JSON.parse(text); } catch { throw new Error('文件内容无法解析，请选择有效的 JSON 伙伴卡。'); }
        if (card?.format !== 'echo-wilds-partner' || card.version !== 1) throw new Error('请选择第一版 Echo Wilds 伙伴卡。');
        await update(draft => startGuestSpar(draft, card));
        render();
      } catch (error) {
        if (!currentView.aborted) notice(error.message);
      } finally { upload.value = ''; }
    }, { signal: currentView });
  }
  render();
}
