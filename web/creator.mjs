import { createMonster, SKILLS, WILDS } from './game.mjs';
import { art, pageHead, tag } from './ui.mjs';

const habitatNames = { grove: '林地', crag: '岩岭', tide: '潮汐' };
const freshDraft = () => ({ name: '', description: '', preset: 'grove', source: '', image: '' });
let draft = freshDraft();

export function mountCreator({ main, state, commit, go, notice, signal }) {
  const header = pageHead('CREATURE STUDIO', '创造伙伴', '用一段描述，记录你想在山谷里遇见的小怪兽。');
  if (state.battle?.status === 'active') {
    main.innerHTML = header + `<section class="panel"><p>你的伙伴还在对战中，回到营地后就能迎接新伙伴。</p>
      <div class="actions"><a class="btn primary" href="#battle">返回对战</a></div></section>`;
    return;
  }

  main.innerHTML = header + `
    <div class="two-col">
      <form id="create-form" class="panel">
        <h2>伙伴档案</h2>
        <label class="field">伙伴名字
          <input name="monsterName" maxlength="32" placeholder="给新伙伴起个名字" required>
        </label>
        <label class="field">外形描述
          <textarea name="description" maxlength="500" rows="3" placeholder="例如，一只尾巴卷着蕨叶、耳尖长着浅色绒毛的小兽"></textarea>
        </label>
        <h3 class="subhead" id="habitat-label">栖地预设</h3>
        <div class="choices" role="group" aria-labelledby="habitat-label">
          ${WILDS.map(({ preset }) => `<button class="choice" type="button" data-preset="${preset}">${habitatNames[preset]}</button>`).join('')}
        </div>
        <hr class="sep">
        <h3 class="subhead" id="source-label">立绘来源</h3>
        <div class="choices" role="group" aria-labelledby="source-label">
          <button type="button" class="choice" data-source="generated" disabled>本机文生图</button>
          <button type="button" class="choice" data-source="builtin">内置立绘</button>
        </div>
        <p class="caption" id="model-status" role="status">正在读取本机绘图设置…</p>
        <div class="actions">
          <button class="btn outline" type="button" id="generate" hidden>生成预览</button>
          <button class="btn outline" type="button" id="cancel-generation" hidden>取消等待</button>
          <button class="btn primary" type="submit" id="adopt">加入营地</button>
        </div>
        <p class="notice" id="creator-message" role="status" hidden></p>
      </form>
      <section class="panel">
        <div class="panelhead"><h2>伙伴预览</h2><span class="caption" id="art-source"></span></div>
        <img class="preview-art" id="portrait" alt="">
        <div class="card-name"><h3 id="preview-name"></h3><span id="preview-tag"></span></div>
        <div class="smallstat">初始技能</div>
        <div class="chips" id="preview-skills"></div>
      </section>
    </div>`;

  const find = selector => main.querySelector(selector);
  const form = find('#create-form');
  const nameInput = form.elements.monsterName;
  const descriptionInput = form.elements.description;
  const messageBox = find('#creator-message');
  const modelStatus = find('#model-status');
  const generateButton = find('#generate');
  const cancelButton = find('#cancel-generation');
  const adoptButton = find('#adopt');
  const portrait = find('#portrait');
  const previewName = find('#preview-name');
  const presetButtons = [...form.querySelectorAll('[data-preset]')];
  const sourceButtons = [...form.querySelectorAll('[data-source]')];
  let configured = false;
  let loadingStatus = true;
  let statusFailed = false;
  let pending = null;
  let saving = false;

  nameInput.value = draft.name;
  descriptionInput.value = draft.description;

  function message(text) {
    messageBox.hidden = !text;
    messageBox.textContent = text;
  }

  function refresh() {
    const generated = draft.source === 'generated';
    const creature = WILDS.find(wild => wild.preset === draft.preset);
    const displayImage = generated && draft.image ? draft.image : art(creature);
    if (portrait.getAttribute('src') !== displayImage) portrait.src = displayImage;
    portrait.alt = `${draft.name.trim() || habitatNames[creature.preset] + '伙伴'}的${generated && draft.image ? '生成' : '内置'}立绘`;
    previewName.textContent = draft.name.trim() || '未命名伙伴';
    find('#preview-tag').innerHTML = tag(draft.preset);
    find('#preview-skills').innerHTML = creature.skills.map(id => `<span class="chip">${SKILLS[id].name}</span>`).join('');
    find('#art-source').textContent = generated ? (draft.image ? '生成结果' : '栖地参考图') : '内置立绘';
    for (const button of [...presetButtons, ...sourceButtons]) {
      const selected = button.dataset.preset === draft.preset || button.dataset.source === (draft.source || 'builtin');
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('active', selected);
      button.disabled = saving || (button.dataset.source === 'generated' && !configured && !draft.image);
    }
    descriptionInput.required = generated;
    descriptionInput.disabled = saving;
    nameInput.disabled = saving;
    generateButton.hidden = !generated || !configured;
    generateButton.disabled = saving || !!pending;
    generateButton.textContent = pending ? '正在生成…' : (draft.image ? '重新生成' : '生成预览');
    cancelButton.hidden = !pending;
    adoptButton.disabled = saving || !!pending || loadingStatus || (generated && !draft.image);
    if (!loadingStatus) {
      if (statusFailed) modelStatus.textContent = '暂时无法读取绘图服务设置，可先使用内置立绘。';
      else if (!configured) modelStatus.textContent = '可直接使用内置立绘。要开启文生图，请配置 ECHO_DIFFUSION_URL 并重启游戏服务。';
      else if (generated) modelStatus.textContent = '外形描述会与栖地提示词一起交给本机绘图模型。';
      else modelStatus.textContent = '采用所选栖地的原创立绘，可直接加入营地。';
    }
  }

  function cancel() {
    pending?.abort();
    pending = null;
  }
  signal.addEventListener('abort', cancel, { once: true });

  nameInput.addEventListener('input', () => {
    draft.name = nameInput.value;
    nameInput.setCustomValidity('');
    previewName.textContent = draft.name.trim() || '未命名伙伴';
  });
  descriptionInput.addEventListener('input', () => {
    cancel();
    draft.description = descriptionInput.value;
    draft.image = '';
    descriptionInput.setCustomValidity('');
    message('');
    refresh();
  });
  for (const button of presetButtons) button.addEventListener('click', () => {
    if (button.dataset.preset === draft.preset) return;
    cancel();
    draft.preset = button.dataset.preset;
    draft.image = '';
    message('');
    refresh();
  });
  for (const button of sourceButtons) button.addEventListener('click', () => {
    cancel();
    draft.source = button.dataset.source;
    descriptionInput.setCustomValidity('');
    message('');
    refresh();
  });
  cancelButton.addEventListener('click', () => {
    cancel();
    message('已取消等待，可以修改描述或使用内置立绘。');
    refresh();
  });

  generateButton.addEventListener('click', async () => {
    if (pending || !configured) return;
    if (!draft.description.trim()) {
      descriptionInput.setCustomValidity('请先写下怪兽的外形。');
      descriptionInput.reportValidity();
      return;
    }
    const controller = new AbortController();
    pending = controller;
    message('正在等待本机绘图模型完成立绘。');
    refresh();
    try {
      const response = await fetch('/api/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: draft.description, preset: draft.preset }), signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '未能完成绘图，请重试。');
      if (typeof result.image !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(result.image)) {
        throw new Error('绘图服务未返回可用立绘。');
      }
      if (controller.signal.aborted) return;
      draft.image = result.image;
      message('立绘已生成，确认后即可加入营地。');
    } catch (error) {
      if (!controller.signal.aborted) message(error.message || '绘图请求失败，请重试。');
    } finally {
      if (pending === controller) {
        pending = null;
        refresh();
      }
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || pending || (draft.source === 'generated' && !draft.image)) return;
    if (!nameInput.value.trim()) {
      nameInput.setCustomValidity('请给伙伴取一个名字。');
      nameInput.reportValidity();
      return;
    }
    const options = {
      name: nameInput.value.trim(), description: descriptionInput.value.trim(),
      preset: draft.preset, image: draft.source === 'generated' ? draft.image : '',
    };
    saving = true;
    refresh();
    try {
      if (await commit(s => createMonster(s, options)) === false) throw new Error('存档失败，请重试。');
      draft = freshDraft();
      if (signal.aborted) return;
      go('camp');
      notice(`${options.name}已加入营地，准备出战。`);
    } catch (error) {
      if (!signal.aborted) message(error.message || '伙伴保存失败，请重试。');
    } finally {
      saving = false;
      if (!signal.aborted) refresh();
    }
  });

  refresh();
  fetch('/api/status', { signal }).then(async response => {
    if (!response.ok) throw new Error();
    configured = (await response.json()).generationConfigured === true;
  }).catch(() => { statusFailed = true; }).finally(() => {
    if (signal.aborted) return;
    loadingStatus = false;
    if (!draft.source || (!configured && !draft.image)) draft.source = configured ? 'generated' : 'builtin';
    refresh();
  });
}
