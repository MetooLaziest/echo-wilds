import { currentMonster } from './game.mjs';
import { art } from './ui.mjs';

export async function portraitThumbnail(monster) {
  const portrait = new Image();
  portrait.src = art(monster);
  await portrait.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 256 / Math.max(portrait.width, portrait.height));
  canvas.width = Math.max(1, Math.round(portrait.width * scale));
  canvas.height = Math.max(1, Math.round(portrait.height * scale));
  canvas.getContext('2d').drawImage(portrait, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.88);
}

async function fighter(monster, hp, maxHp) {
  const snapshot = {name:monster.name, preset:monster.preset, hp, maxHp};
  if (monster.image) snapshot.image = await portraitThumbnail(monster);
  return snapshot;
}

async function battleSnapshot(state) {
  const battle = state.battle;
  if (!battle) return null;
  const [player, enemy] = await Promise.all([
    fighter(currentMonster(state), battle.hp, battle.maxHp),
    fighter(battle.enemy, battle.enemyHp, battle.enemy.maxHp)
  ]);
  return {player, enemy, playerSkills:[...currentMonster(state).skills],
    realtime:battle.mode === "command", lastAction:battle.lastAction ?? null, kind:battle.kind, status:battle.status,
    turn:battle.turn, message:battle.log.at(-1)};
}

async function post(action, payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch('/api/chest/' + action, {method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload), signal:controller.signal});
    if (!response.ok) {
      const message = await response.json().catch(() => ({}));
      throw Object.assign(new Error(message.error || '胸屏投放服务暂不可用。'), {status:response.status});
    }
    return await response.json();
  } finally { clearTimeout(timeout); }
}

export function mountChestCast(readState, notice) {
  const button = document.querySelector('#chest-cast');
  const preview = document.querySelector('#chest-preview');
  const key = 'echo-wilds-chest-publisher';
  let token = sessionStorage.getItem(key);
  let sequence = Number(sessionStorage.getItem(key+'-seq')) || 0;
  let sending = false, queued = false, lastSource;
  let delayed = false;
  function show() {
    button.disabled = false;
    button.textContent = token ? (delayed ? '投放重试中 · 停止' : '停止胸屏投放') : '投放到小方胸屏';
    button.setAttribute('aria-pressed', String(Boolean(token)));
    preview.hidden = !token;
  }
  function reset() {
    token = null;
    lastSource = undefined;
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(key+'-seq');
    delayed = false;
    show();
  }

  async function send() {
    if (!token) return;
    if (sending) { queued = true; return; }
    sending = true;
    const owner = token;
    try {
      const state = readState();
      if (lastSource !== state) {
        const snapshot = await battleSnapshot(state);
        if (owner !== token) return;
        sessionStorage.setItem(key+'-seq', String(++sequence));
        await post('state', {token, sequence, state:snapshot});
        if (owner === token) lastSource = state;
      } else {
        await post('state', {token, sequence});
      }
      if (token === owner && delayed) { delayed = false; show(); }
    } catch (error) {
      if (owner === token) {
        if ([401,403,409].includes(error.status)) {
          reset();
          notice('投放会话已更换。如需用这个窗口控制胸屏，请重新开启投放。');
        } else {
          if (!delayed) notice('胸屏同步暂时中断，正在重试。');
          delayed = true;
          show();
        }
      }
    } finally {
      sending = false;
      if (queued) { queued = false; void send(); }
    }
  }
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (token) {
        await post('stop', {token});
        reset();
      } else {
        const session = await post('session', {});
        token = session.token;
        sequence = 0;
        sessionStorage.setItem(key, token);
        await send();
        if (token) notice('已开启投放。从原野开始一场战斗，胸屏会同步显示。');
      }
    } catch (error) { notice(error.message); }
    finally { show(); }
  };
  show();
  void send();
  setInterval(send, 5000);
  return {changed:send};
}
