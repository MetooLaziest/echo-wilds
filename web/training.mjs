import { currentMonster, learnSkill, MATCH_THRESHOLD, MAX_SAMPLES, SKILLS, train } from "./game.mjs";
import { recordCommand } from "./voice.mjs";
import { art, escapeHtml, icon, pageHead, tag } from "./ui.mjs";

export function mountRecorder(container, { signal, label = "录制口令", onRecord }) {
  container.innerHTML = `
    <div class="actions">
      <button type="button" class="btn primary" data-record>${icon("mic")}${escapeHtml(label)}</button>
      <button type="button" class="btn outline" data-cancel hidden>取消录音</button>
    </div>
    <div class="level" aria-hidden="true"><i></i></div>
    <div class="panel-foot"><span class="caption" role="status" data-status>每次录音 2.4 秒</span>
      <span class="caption" data-db>估算音量 · — dB</span></div>`;
  const start = container.querySelector("[data-record]");
  const cancel = container.querySelector("[data-cancel]");
  const status = container.querySelector("[data-status]");
  const db = container.querySelector("[data-db]");
  const bar = container.querySelector(".level i");
  let recording = null;
  let disposed = false;

  function level(value) {
    bar.style.width = (100 * value / 90) + "%";
    db.textContent = `估算音量 · ${value} dB`;
  }
  async function run() {
    if (recording || disposed) return;
    const controller = new AbortController();
    recording = controller;
    start.disabled = true;
    cancel.hidden = false;
    status.textContent = "正在请求麦克风权限…";
    try {
      const result = await recordCommand({
        signal: controller.signal,
        onReady: () => { status.textContent = "请说出口令…"; },
        onLevel: level,
      });
      if (controller.signal.aborted) return;
      level(result.db);
      cancel.hidden = true;
      status.textContent = "正在处理录音…";
      const message = await onRecord(result);
      if (!disposed) status.textContent = message || "录音完成";
    } catch (error) {
      if (!disposed) status.textContent = error.name === "AbortError" ? "录音已取消" : error.message;
    } finally {
      recording = null;
      if (!disposed) {
        cancel.hidden = true;
        start.disabled = false;
      }
    }
  }
  const cancelRecording = () => recording?.abort();
  function dispose() {
    disposed = true;
    cancelRecording();
    start.removeEventListener("click", run);
    cancel.removeEventListener("click", cancelRecording);
    signal?.removeEventListener("abort", dispose);
  }
  start.addEventListener("click", run);
  cancel.addEventListener("click", cancelRecording);
  signal?.addEventListener("abort", dispose, { once: true });
  if (signal?.aborted) dispose();
  return dispose;
}

export function mountTraining({ main, state, commit, notice, signal }) {
  let selected = currentMonster(state).skills[0];
  let releaseMic = () => {};
  let saving = false;

  async function save(mutation, message, nextSkill) {
    if (saving || signal.aborted) return;
    saving = true;
    for (const button of main.querySelectorAll("button")) button.disabled = true;
    try {
      state = await commit(mutation);
      if (signal.aborted) return;
      selected = nextSkill;
      notice(message);
    } catch (error) {
      if (!signal.aborted) notice(error.message);
    } finally {
      saving = false;
      if (!signal.aborted) render();
    }
  }

  function render() {
    releaseMic();
    const monster = currentMonster(state);
    const selectedSkill = SKILLS[selected];
    const count = monster.training[selected]?.length ?? 0;
    const available = Object.values(SKILLS).filter(skill => !monster.skills.includes(skill.id));
    const busy = state.battle?.status === "active";

    const controls = busy
      ? `<p class="notice">伙伴正在对战中，回到营地后可以继续训练。</p>
        <div class="actions"><a class="btn primary" href="#battle">继续对战</a></div>`
      : `<hr class="sep"><h3 class="subhead">选择要绑定口令的技能</h3>
         <div class="choices" role="group" aria-label="待训练技能">
         ${monster.skills.map(id => `<button type="button" data-skill="${id}"
           class="choice${selected === id ? " active" : ""}" aria-pressed="${selected === id}">
           ${SKILLS[id].name}</button>`).join("")}</div>
         <div class="skill-row"><div><strong class="skill-title">${selectedSkill.name}</strong>
           <p>${selectedSkill.description}</p></div><span class="chip">${count} / ${MAX_SAMPLES} 份样本</span></div>
         <p class="caption">为这招想一句简短的口令。每次用相近的语调重复，伙伴会记住最近 ${MAX_SAMPLES} 份样本。对战时，相似度达到 ${Math.round(MATCH_THRESHOLD * 100)}% 就能释放技能。</p>
         <div data-microphone></div>`;

    const library = available.map(skill => `<div class="skill-row">
        <div><strong class="skill-title">${skill.name}</strong>
        <p>威力 ${skill.power} · ${skill.description}</p></div>
        <button type="button" class="btn small outline" data-learn="${skill.id}"
          aria-label="学习${skill.name}，消耗 ${skill.cost} 点灵感"
          ${busy || monster.insight < skill.cost ? "disabled" : ""}>学习 · ${skill.cost} 灵感</button>
      </div>`).join("");

    main.innerHTML = pageHead("VOICE TRAINING", "语音训练场", "为已掌握的技能录下口令，声音特征保存在当前浏览器。") +
      `<div class="two-col">
        <section class="panel"><div class="partner">
          <img class="partner-art" src="${art(monster)}" alt="">
          <div><p class="caption">当前伙伴</p><h2 class="mon-name">${escapeHtml(monster.name)}</h2>
          ${tag(monster.preset)}
          <p class="smallstat">已掌握 <b>${monster.skills.length}</b> 项技能</p></div></div>
          ${controls}
        </section>
        <section class="panel"><div class="panelhead"><div class="heading">${icon("spark")}
          <h2>技能学习</h2></div><span class="chip">灵感 ${monster.insight}</span></div>
          <p class="caption">每次野外胜利，出战伙伴获得 1 点灵感。学会新招式后，就能为它训练专属口令。</p>
          ${available.length ? library : '<p class="notice">这位伙伴已经掌握了图鉴里的全部技能。</p>'}
        </section></div>`;

    const recorder = main.querySelector("[data-microphone]");
    if (recorder) {
      const skillId = selected;
      releaseMic = mountRecorder(recorder, {
        signal, label: "录制训练口令",
        onRecord: ({ sample }) => save(next => train(next, skillId, sample),
          `已记住「${SKILLS[skillId].name}」的口令样本`, skillId),
      });
    }
  }

  main.addEventListener("click", async event => {
    if (saving) return;
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const { skill, learn } = button.dataset;
    if (skill && selected !== skill) {
      selected = skill;
      render();
      main.querySelector(`[data-skill="${skill}"]`)?.focus();
    }
    if (learn) {
      releaseMic();
      await save(next => learnSkill(next, learn), `学会了「${SKILLS[learn].name}」`, learn);
    }
  }, { signal });
  render();
}
