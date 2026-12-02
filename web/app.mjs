import {
  currentMonster, selectMonster, startBattle, SKILLS, WILDS
} from './game.mjs';
import { mountBattle } from './battle.mjs';
import { mountCreator } from './creator.mjs';
import { mountTraining } from './training.mjs';
import { openCamp } from './storage.mjs';
import { icon, escapeHtml as esc, tag, art, pageHead, places } from './ui.mjs';

const routes = [
  ['camp', 'camp', '训练家营地'], ['creator', 'spark', '怪兽工坊'],
  ['training', 'mic', '语音训练'], ['battle', 'compass', '野外对战'],
];
const nav = document.querySelector('#nav');
const main = document.querySelector('main');
let state, revision, transact, pageController, toastTimer;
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
  try {
    const saved = await transact(revision, change);
    state = saved.state;
    revision = saved.revision;
    return state;
  } catch (error) {
    if (error.name === 'QuotaExceededError') throw new Error('浏览器存储空间不足，本次操作保存失败。');
    throw error;
  }
}
function head(iconName,title,extra='') {
  return '<div class="panelhead"><div class="heading">'+icon(iconName)+'<h2>'+title+'</h2></div>'+extra+'</div>';
}
function link(to, text) {
  return '<a class="textbtn" href="#'+to+'">'+text+icon('chevron')+'</a>';
}
function showHelp() {
  document.querySelector('#dialog-body').innerHTML = '<h2>第一次出发</h2><p>营地里的苔耳狐会陪你完成第一场战斗。前往萤光林地，选「自由模式」让伙伴自己出招。</p><p>胜利后可用灵感学习技能。在语音训练里为技能录下口令，下次出战时就能喊它的名字，让它使出那一招。</p>';
  document.querySelector('#help').showModal();
}
document.querySelector('#close-help').onclick = () => document.querySelector('#help').close();
document.querySelector('.skip').onclick = event => {
  event.preventDefault();
  main.focus();
};

function mountCamp({main: view, signal}) {
  const m = currentMonster(state);
  const busy = state.battle?.status === 'active';
  const bindings = m.skills.filter(id => m.training[id]?.length).length;
  view.innerHTML = `
    <section class="hero" aria-labelledby="welcome"><div class="hero-content">
      <div class="kicker">${icon('wave')} TRAINER CAMP</div>
      <h1 id="welcome">回声原野</h1><p>创造你的怪兽，用声音与它并肩作战。</p>
      <div class="actions"><a class="btn primary" href="#battle">${icon('compass')}${busy?'继续对战':'探索原野'}</a>
      <a class="btn outline" href="#creator">${icon('plus')}创造怪兽</a></div></div>
      <span class="location">${icon('pin')}信风谷 · 暮色营地</span></section>
    <div class="dashboard">
      <section class="panel">${head('paw','出战伙伴',link('roster','我的伙伴'))}
        <div class="partner"><img class="partner-art" src="${art(m)}" alt="${esc(m.name)}的立绘">
          <div><h3 class="mon-name">${esc(m.name)}</h3>${tag(m.preset)}
            <div class="smallstat">已学技能 <b>${m.skills.length}</b><span>·</span>灵感 <b>${m.insight}</b></div>
            <div class="chips" style="margin-top:9px">${m.skills.slice(0,3).map(id=>'<span class="chip">'+esc(SKILLS[id].name)+'</span>').join('')}</div>
          </div></div>
        <div class="panel-foot"><span class="caption">${icon('wave')} &nbsp;已绑定 ${bindings} / ${m.skills.length} 项口令</span>${link('training','前往训练')}</div>
      </section>
      <section class="panel">${head('radar','野外目击',link('battle','进入原野'))}
        <div class="wild-list">${WILDS.map(w=>`<button class="wild-row" data-wild="${w.id}" aria-label="前往${places[w.preset]}寻找${w.name}"><img src="${art(w)}" alt=""><span><strong>${esc(w.name)}</strong><small>${places[w.preset]}</small></span>${tag(w.preset)}${icon('chevron')}</button>`).join('')}</div>
      </section>
    </div>
    <div class="camp-summary"><span>${icon('book')} 原野手记</span><span>已目击 <b>${state.seen.length} / ${WILDS.length}</b></span><span>野外胜场 <b>${state.wins}</b></span>
    <button class="textbtn" id="guide">${icon('help')} 游玩指南</button></div>`;
  view.querySelector('#guide').onclick = showHelp;
  for (const button of view.querySelectorAll('[data-wild]')) {
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (!busy) await commit(s => startBattle(s,button.dataset.wild));
        if (!signal.aborted) go('battle');
      } catch (error) {notice(error.message); button.disabled = false;}
    };
  }
}

async function downloadPartner(m) {
  const card = {format:'echo-wilds-partner',version:1,id:m.id,name:m.name,preset:m.preset,skills:m.skills};
  if (m.image) {
    const portrait = new Image();
    portrait.src = art(m);
    await portrait.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 256 / Math.max(portrait.width, portrait.height));
    canvas.width = Math.max(1, Math.round(portrait.width * scale));
    canvas.height = Math.max(1, Math.round(portrait.height * scale));
    canvas.getContext('2d').drawImage(portrait, 0, 0, canvas.width, canvas.height);
    card.image = canvas.toDataURL('image/webp', 0.88);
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
  view.innerHTML = pageHead('PARTNER ARCHIVE','我的伙伴','选择一位出战伙伴，或导出伙伴卡交给朋友切磋。') +
    '<div class="roster-grid">' + state.roster.map((m,i)=>`
      <article class="panel"><img class="card-img" src="${art(m)}" alt="${esc(m.name)}">
        <div class="card-name"><h2>${esc(m.name)}</h2>${tag(m.preset)}</div>
        <p class="caption">${esc(m.description)}</p>
        <div class="smallstat">技能 <b>${m.skills.length}</b> · 灵感 <b>${m.insight}</b></div>
        <div class="actions"><button class="btn small ${m.id===state.activeId?'outline':'primary'}" data-select="${i}" ${m.id===state.activeId?'disabled':''}>${m.id===state.activeId?'当前出战':'设为出战'}</button>
        <button class="btn small outline" data-export="${i}">${icon('download')}导出伙伴卡</button></div>
      </article>`).join('')+'</div><div class="actions"><a class="btn outline" href="#creator">'+icon('plus')+'创造新伙伴</a></div>';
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
  const views = {camp:mountCamp,roster:mountRoster,training:mountTraining,creator:mountCreator,battle:mountBattle};
  const page = Object.hasOwn(views,route) ? route : 'camp';
  nav.innerHTML = routes.map(([target,shape,label])=>{
    const selected = target === (page === 'roster' ? 'camp' : page);
    return `<a href="#${target}" class="${selected?'active':''}" ${selected?'aria-current="page"':''}>${icon(shape)}${label}</a>`;
  }).join('');
  const view = document.createElement('div');
  main.replaceChildren(view);
  const context = {main:view,state,commit,go,notice,signal:controller.signal};
  Promise.resolve(views[page](context)).catch(error=>notice(error.message));
  document.title = (routes.find(([id])=>id===page)?.[2] ?? '我的伙伴')+' · 回声原野';
}
try {
  transact = await openCamp();
  const saved = await transact(null,null);
  state = saved.state;
  revision = saved.revision;
  render();
  window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);main.focus({preventScroll:true});});
  window.addEventListener('pagehide',()=>pageController?.abort());
  window.addEventListener('pageshow',event=>{if(event.persisted) render();});
} catch(error) {
  main.innerHTML = pageHead('CAMP STORAGE','营地暂时无法打开',error.message || '请允许浏览器使用本地存储后刷新。');
  document.querySelector('#save-text').textContent = '存档不可用';
}
