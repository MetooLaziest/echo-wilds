import { BattleClock } from './battle-clock.mjs';
import { currentMonster, matchSkill, MATCH_THRESHOLD, SKILLS, train, resolveImpact } from './game.mjs';
import { listenCommands } from './voice.mjs';

export function liveControls(offer) {
  return `<div class="live-phases"><span data-phase="enemy"></span><span data-phase="player"></span></div>
    <p class="caption" data-listen role="status">正在连接麦克风…</p>
    <div class="actions"><button class="btn outline small" data-mic>暂停监听</button></div>
    ${offer ? '<div class="notice" data-tutorial>试着说一次「快闪开」教会伙伴闪避，或直接进入首战。 <button class="textbtn" data-skip>跳过示范</button></div>' : ''}`;
}

export function mountLive({main, getState, save, signal, update, finish, onChest, onLearnDodge}) {
  const el = selector => main.querySelector(selector);
  const status = el('[data-listen]'), mic = el('[data-mic]');
  const message = text => { el('.battle-message p').textContent = text; };
  let clock, session, timer, settling = false, lessonSaving = false;
  const fx = (id, side) => window.EchoEffects?.play(el('.arena-effects'), id, {
    side, target:el('.battler--' + side + ' .battler__figure'), duration:470
  });
  function phase(side) {
    const move = clock?.[side];
    const who = side === 'player' ? '伙伴' : '对手';
    const text = !clock ? who + ' · 等待' : !move ? who + ' · 就绪' :
      who + (move.struck ? '收招 · ' : '蓄力 · ') + SKILLS[move.id].name;
    const label = el('[data-phase="' + side + '"]');
    if (label.textContent !== text) label.textContent = text;
    const fighter = el('.battler--' + side);
    fighter.classList.toggle('winding', !!move && !move.struck);
    fighter.classList.toggle('recovering', !!move?.struck);
    fighter.dataset.phase = move && !move.struck ? '蓄力 · ' + SKILLS[move.id].name : '';
  }
  function draw() { phase('enemy'); phase('player'); }
  function pause() {
    session?.abort();
    session = null;
    clock = null;
    clearInterval(timer);
    mic.textContent = '继续监听';
    status.textContent = '战斗已暂停';
    draw();
  }
  async function land(events) {
    settling = true;
    const resolved = [];
    try {
      await save(draft => {
        for (const event of events) {
          if (draft.battle?.status !== 'active') break;
          resolveImpact(draft, event);
          resolved.push(event);
        }
      });
      if (signal.aborted) return;
      const b = getState().battle;
      update();
      message(b.log.at(-1));
      for (const event of resolved) {
        const target = event.side === 'player' ? 'enemy' : 'player';
        fx(event.evaded ? 'dodge' : event.id, target);
      }
      if (b.status !== 'active') finish();
    } catch (err) {
      if (!signal.aborted) { pause(); status.textContent = err.message; }
    } finally { settling = false; }
  }
  function tick() {
    if (!clock || settling || signal.aborted) return;
    const impacts = clock.advance(performance.now());
    draw();
    if (impacts.length) void land(impacts);
  }
  function begin() {
    if (clock || signal.aborted || !session || getState().battle.offerDodge) return;
    clock = new BattleClock(getState().battle.enemy.skills, performance.now());
    clearInterval(timer);
    timer = setInterval(tick, 32);
    draw();
  }
  async function endLesson(sample) {
    if (lessonSaving || !getState().battle.offerDodge) return;
    lessonSaving = true;
    try {
      await save(draft => {
        if (sample) train(draft, 'dodge', sample);
        delete draft.battle.offerDodge;
      });
      if (signal.aborted) return;
      el('[data-tutorial]')?.remove();
      if (sample) onLearnDodge();
      message(sample ? '已记住「快闪开」。对手蓄力时喊！' : '进入对战，直接喊出已学口令。');
      if (ready) begin();
    } finally { lessonSaving = false; }
  }
  function command(id, onset, db) {
    if (getState().battle.status !== 'active' || (!clock && id !== 'escape')) return;
    const now = performance.now();
    const result = id === 'escape' ? 'escape' : clock.command(id, onset, now, db);
    if (result === 'escape') {
      // Escape takes priority over future impacts; already committed hits stand.
      clearInterval(timer);
      clock = null;
      void land([{side:'player',id}]);
    } else if (result === 'attack') message('伙伴起手 · ' + SKILLS[id].name);
    else if (result === 'dodge') { fx('dodge','player'); message('快闪开！伙伴准备避开这次攻击。'); }
    else message(result === 'busy' ? '伙伴还在出招或收招，等就绪后再喊。' : '留意对手的蓄力提示，再喊「快闪开」。');
    draw();
  }
  let ready = false;
  async function listen() {
    if (session || signal.aborted || document.hidden) return;
    const current = new AbortController();
    session = current;
    ready = false;
    mic.textContent = '暂停监听';
    status.textContent = '正在连接麦克风…';
    try {
      await listenCommands({
        signal:current.signal,
        onStatus(value, at) {
          if (session !== current) return;
          if (value === 'listening') { ready = true; begin(); }
          if (clock && value === 'speech') clock.speech = at;
          status.textContent = value === 'speech' ? '听到了 · 说完稍作停顿' : value === 'processing' ? '正在匹配…' : '持续倾听中 · 直接喊口令';
        },
        onMiss(text) { if (clock) clock.speech = null; message(text); },
        async onRecord({sample, db, onset}) {
          if (session !== current) return false;
          if (getState().battle.offerDodge) { await endLesson(sample); return true; }
          if (!clock) return true;
          const match = matchSkill(currentMonster(getState()), null, sample);
          if (match.score >= MATCH_THRESHOLD) command(match.skillId, onset, db);
          else message('听到了，和练过的口令没匹配上。');
          if (clock) clock.speech = null;
          tick();
          return true;
        },
      });
    } catch (error) {
      if (session === current && !signal.aborted) { pause(); status.textContent = error.message; }
    }
  }
  mic.onclick = () => session ? pause() : void listen();
  const skip = el('[data-skip]');
  if (skip) skip.onclick = () => endLesson(null).catch(error => { status.textContent = error.message; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); }, {signal});
  window.addEventListener('chestpause', pause, {signal});
  signal.addEventListener('abort', () => { clearInterval(timer); session?.abort(); session = null; }, {once:true});
  draw();
  if (document.hidden) pause();
  else if (onChest || navigator.userActivation?.hasBeenActive !== false) void listen();
  else { mic.textContent = '开启监听'; status.textContent = '点一次开启麦克风，即可持续喊招。'; }
  return (id) => command(id, performance.now(), 60);
}
