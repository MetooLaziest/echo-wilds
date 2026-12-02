import {
  chooseStarter, currentMonster, selectMonster, CREATION_COST, WILDS
} from './game.mjs';
import { mountBattle } from './battle.mjs';
import { mountTraining } from './training.mjs';
import { openCamp } from './storage.mjs';
import { mountChestCast, portraitThumbnail } from './chest-cast.mjs';
import { icon, escapeHtml as esc, tag, art, pageHead, places } from './ui.mjs';

const labels = {choose:'选择初始伙伴',camp:'训练家营地',roster:'我的伙伴',training:'语音训练',battle:'野外挑战'};
const nav = document.querySelector('#nav');
const main = document.querySelector('main');
let state, revision, transact, pageController, toastTimer;
let chestCast;
const onChest = location.origin === 'https://appassets.androidplatform.net';
if (onChest) document.documentElement.classList.add('chest-game');
const currentRoute = () => location.hash.slice(1) || 'camp';

function notice(message) {
  clearTimeout(toastTimer);
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toastTimer = setTimeout(() => {toast.textContent = '';}, 4500);
}
function go(route) {
  if (currentRoute() === route) render();
  else location.hash = route;
}
async function commit(change) {
  const originatingPage = pageController;
  try {
    const saved = await transact(revision, change);
    state = saved.state;
    revision = saved.revision;
    chestCast?.changed();
    if (pageController !== originatingPage) render();
    return state;
  } catch (error) {
    if (error.name === 'QuotaExceededError') throw new Error('浏览器存储空间不足，本次操作保存失败。');
    throw error;
  }
}
document.querySelector('.skip').onclick = event => {
  event.preventDefault();
  main.focus();
};

function mountChoose({main:view,signal}) {
  let chosen;
  view.innerHTML = `
    <section class="selection" aria-labelledby="first-title">
      <div class="selection-intro">
        <span class="kicker">${icon('wave')} FIRST ENCOUNTER</span>
        <h1 id="first-title">选择你的<br><em>初始伙伴</em></h1>
        <p>三只怪兽都只会一招「撞击」。选一只同行，亲口教它听懂第一句口令。</p>
        <div class="selection-confirm">
          <span id="candidate-name" aria-live="polite">请选择一只怪兽</span>
          <button type="button" id="choose-start" class="btn primary" disabled>开始训练 ${icon('arrow')}</button>
        </div>
      </div>
      <div class="triangle" role="group" aria-label="三选一">
        <div class="triangle-line" aria-hidden="true"></div>
        ${WILDS.map(w=>`<button type="button" class="starter-card" data-starter="${w.preset}" aria-pressed="false">
          <img src="${art(w)}" alt=""><div><strong>${esc(w.name)}</strong>${tag(w.preset)}</div>
        </button>`).join('')}
      </div>
    </section>`;
  const confirm = view.querySelector('#choose-start');
  const pickers = [...view.querySelectorAll('[data-starter]')];
  for (const picker of pickers) picker.onclick = () => {
    chosen = WILDS.find(w=>w.preset===picker.dataset.starter);
    for (const option of pickers) option.setAttribute('aria-pressed',String(option===picker));
    view.querySelector('#candidate-name').textContent = chosen.name+' · '+places[chosen.preset];
    confirm.disabled=false;
  };
  confirm.onclick = async () => {
    if (!chosen || confirm.disabled) return;
    confirm.disabled=true;
    for (const picker of pickers) picker.disabled = true;
    try {
      await commit(s=>chooseStarter(s,chosen.preset));
      if (!signal.aborted) go('training');
    } catch (error) {
      notice(error.message);
      for (const picker of pickers) picker.disabled = false;
      confirm.disabled=false;
    }
  };
}

function mountCamp({main:view}) {
  const m = currentMonster(state);
  view.innerHTML = `
    <section class="camp-banner"><div>
      <div class="kicker">${icon('camp')} TRAINER CAMP</div>
      <h1>训练家营地</h1><div class="camp-partner"><img src="${art(m)}" alt="">
      <div><span>出战伙伴</span><strong>${esc(m.name)}</strong></div>${tag(m.preset)}</div>
    </div><span class="location">${icon('pin')} 信风谷</span></section>
    <div class="camp-actions">
      <a class="camp-option fight" href="#battle">${icon('sword')}<h2>${state.battle?.status==='active'?'继续挑战':'挑战'}</h2><p>前往野外，与怪兽交手。</p><span class="option-arrow">${icon('arrow')}</span></a>
      <a class="camp-option practice" href="#training">${icon('mic')}<h2>训练</h2><p>${state.lesson?'继续上次的语音训练。':'用灵感学习招式，练习语音口令。'}</p><span class="option-arrow">${icon('arrow')}</span></a>
      <div class="camp-option shop" aria-disabled="true">${icon('book')}<h2>商店 <small>暂未开放</small></h2><p>新怪兽与装饰将在这里出现。<br>创造新伙伴需 ${CREATION_COST} 灵感，功能暂未开放。</p></div>
    </div>
    <div class="camp-summary"><span>${icon('spark')} 我的灵感 <b>${state.wallet}</b></span><span>野外胜场 <b>${state.wins}</b></span>
      <a class="textbtn" href="#roster">伙伴档案 ${icon('chevron')}</a></div>`;
}

async function downloadPartner(m) {
  const card = {format:'echo-wilds-partner',version:1,id:m.id,name:m.name,preset:m.preset,skills:m.skills};
  if (m.image) {
    card.image = await portraitThumbnail(m);
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(card,null,2)],{type:'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'echo-wilds-'+m.id+'.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  notice('伙伴卡已导出，可交给朋友在野外对战中切磋。');
}
function mountRoster({main:view, signal}) {
  view.innerHTML = pageHead('PARTNER ARCHIVE','我的伙伴',onChest ? '选择一位出战伙伴。' : '选择一位出战伙伴，或导出伙伴卡交给朋友切磋。') +
    '<div class="roster-grid">' + state.roster.map((m,i)=>`
      <article class="panel"><img class="card-img" src="${art(m)}" alt="${esc(m.name)}">
        <div class="card-name"><h2>${esc(m.name)}</h2>${tag(m.preset)}</div>
        <p class="caption">${esc(m.description)}</p>
        <div class="smallstat">已学技能 <b>${m.skills.length}</b></div>
        <div class="actions"><button class="btn small ${m.id===state.activeId?'outline':'primary'}" data-select="${i}" ${m.id===state.activeId?'disabled':''}>${m.id===state.activeId?'当前出战':'设为出战'}</button>
        ${onChest ? '' : `<button class="btn small outline" data-export="${i}">${icon('download')}导出伙伴卡</button>`}</div>
      </article>`).join('')+'</div>';
  view.onclick = async event => {
    const select = event.target.closest('[data-select]');
    const exp = event.target.closest('[data-export]');
    if (exp) {
      try { await downloadPartner(state.roster[Number(exp.dataset.export)]); }
      catch { notice('无法导出伙伴立绘，请刷新后重试。'); }
    }
    if (!select) return;
    const id = state.roster[Number(select.dataset.select)].id;
    try {
      await commit(s=>selectMonster(s,id));
      if (!signal.aborted) render();
    } catch(error) {notice(error.message);}
  };
}
function render() {
  pageController?.abort();
  const controller = new AbortController();
  pageController = controller;
  const route = currentRoute();
  const views = {choose:mountChoose,camp:mountCamp,roster:mountRoster,training:mountTraining,battle:mountBattle};
  let page = ['camp','training','roster','battle'].includes(route) ? route : 'camp';
  if (state.stage==='choose') page = 'choose';
  if (state.stage==='starter-training') page = 'training';
  if (state.stage==='first-battle') page = 'battle';
  nav.innerHTML = state.stage==='camp' && page!=='camp' ? '<a href="#camp">'+icon('camp')+'返回营地</a>' : '';
  document.querySelector('#nav-scene').textContent = labels[page];
  const view = document.createElement('div');
  main.replaceChildren(view);
  const context = {main:view,state,commit,go,notice,onChest,signal:controller.signal};
  Promise.resolve(views[page](context)).catch(error=>notice(error.message));
  document.title = labels[page]+' · 回声原野';
}
try {
  const trial = new URLSearchParams(location.search).get('slot') === 'first-steps';
  transact = await openCamp(trial ? 'first-steps' : 'active');
  const saved = await transact(null,null);
  state = saved.state;
  revision = saved.revision;
  if (onChest) {
    document.querySelector('#chest-cast').hidden = true;
    document.querySelector('.version').textContent = 'MIT · v0.3.1';
  } else chestCast = mountChestCast(() => state, notice);
  render();
  window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);main.focus({preventScroll:true});});
  window.addEventListener('pagehide',()=>pageController?.abort());
  window.addEventListener('pageshow',event=>{if(event.persisted) render();});
} catch(error) {
  main.innerHTML = pageHead('CAMP STORAGE','营地暂时无法打开',error.message || '请允许浏览器使用本地存储后刷新。');
  document.querySelector('#save-text').textContent = '存档不可用';
}
