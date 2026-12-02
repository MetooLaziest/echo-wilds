import { addLessonTemplate, attemptLesson, COMMANDS, currentMonster, MATCH_THRESHOLD, SHOP_SKILLS, SKILLS, startBattle, startLesson, train } from "./game.mjs";
import { listenCommands, recordCommand, similarity } from "./voice.mjs";
import { art, escapeHtml, icon, pageHead } from "./ui.mjs";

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

const moves = { ...SKILLS, ...COMMANDS };
const percent = score => Math.floor(score * 100);

function practiceScene(monster, action) {
  const portrait = art(monster);
  const sprite = portrait.startsWith("data:") ? portrait : `art/${monster.preset}-back.webp`;
  return `<div class="practice-frame">
    <div class="practice-scene" data-scene data-action="${action.id}">
      <div class="practice-title"><span>正在演练</span><strong>${escapeHtml(action.name)}</strong></div>
      <div class="practice-actor"><img src="${sprite}" alt="${escapeHtml(monster.name)}" draggable="false"></div>
      <div class="practice-target" aria-label="练习靶"><i></i></div>
      <div class="practice-fx" aria-hidden="true"></div><div class="practice-fx practice-self-fx" aria-hidden="true"></div>
    </div>
    <div class="practice-feedback" role="status" data-feedback></div>
  </div>`;
}

function lessonOffers(state) {
  const monster = currentMonster(state);
  return `<section class="panel practice-shop">
    <div class="panelhead"><div class="heading">${icon("book")}<h2>学习新技能</h2></div>
      <span class="chip">灵感余额 ${state.wallet} 点</span></div>
    <p class="caption">购买后进入语音训练。最近 5 次完整尝试中至少命中 3 次，即可学会。第 20 次仍未学会时，本次课程结束。</p>
    <div class="practice-stock">${SHOP_SKILLS.map(id => {
      const skill = SKILLS[id], known = monster.skills.includes(id);
      const disabled = known || state.lesson || state.wallet < skill.cost;
      const label = known ? "已掌握" : `购买 · ${skill.cost} 点灵感`;
      return `<div class="skill-row"><div><strong>${skill.name}</strong><p>${skill.description} 威力 ${skill.power}</p></div>
        <button class="btn small outline" data-buy="${id}" aria-label="${known ? "已掌握" : "购买"}${skill.name}"
          ${disabled ? "disabled" : ""}>${label}</button></div>`;
    }).join("")}</div>
  </section>`;
}

function windowMeter(attempts, recent) {
  const marks = Array.from({ length: 5 }, (_, i) => {
    const hit = recent[i];
    return `<span class="practice-mark ${hit === undefined ? "" : hit ? "good" : "miss"}" title="${
      hit === undefined ? "待尝试" : hit ? "命中" : "未命中"}">${hit === undefined ? "·" : hit ? "✓" : "×"}</span>`;
  }).join("");
  return `<div class="practice-window"><span>最近 5 次</span>
    <span class="practice-marks" aria-label="最近 ${recent.length} 次命中 ${recent.filter(Boolean).length} 次">${marks}</span>
    <strong>${attempts} / 20 次</strong></div>`;
}

export function mountTraining({ main, state, commit, go, notice, signal }) {
  if (!currentMonster(state)) { go("camp"); return; }
  if (state.battle?.status === "active") {
    main.innerHTML = pageHead("TRAINING FIELD", "语音训练场", "伙伴正在场上，完成对战后可继续练习。") +
      '<a href="#battle" class="btn primary">继续对战</a>';
    return;
  }
  let selected = state.lesson?.skillId ?? currentMonster(state).skills[0];
  let microphone = null;
  let saving = false;
  let phase = "idle", feedback = "", good = null;
  let addReference = false;
  let lastTrial = null;
  let transitionTimer = 0;
  const read = selector => main.querySelector(selector);
  const activeLesson = () => state.lesson?.skillId === selected ? state.lesson : null;

  function stop() {
    microphone?.abort();
    microphone = null;
    phase = "idle";
  }
  signal.addEventListener("abort", () => { stop(); clearTimeout(transitionTimer); }, { once: true });

  function showStatus(nextPhase) {
    phase = nextPhase;
    const captions = { idle: "麦克风已关闭", waiting: "等待麦克风权限", listening: "倾听中 · 请说出口令",
      speech: "听到了 · 说完请停顿", processing: "正在辨认口令" };
    const status = read("[data-mic-status]");
    if (status) status.textContent = captions[phase];
    const stage = read("[data-scene]");
    if (stage) stage.dataset.phase = phase;
  }
  function showFeedback(text, hit = null) {
    feedback = text;
    good = hit;
    const node = read("[data-feedback]");
    if (!node) return;
    node.className = `practice-feedback ${hit === null ? "" : hit ? "good" : "miss"}`;
    node.textContent = text || `${currentMonster(state).name}正等着你的口令。`;
  }

  function rehearse(id, success) {
    const scene = read("[data-scene]");
    if (!scene) return;
    const actor = read(".practice-actor img");
    const target = read(".practice-target");
    const tactical = Object.hasOwn(COMMANDS, id);
    const fx = read(tactical ? ".practice-self-fx" : ".practice-fx");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (success) window.EchoEffects?.play?.(fx, id);
    if (reduced || !actor.animate) return;
    const move = !success ? "translate(-3%,0) rotate(-5deg)" :
      id === "escape" ? "translate(-36%,0)" : id === "dodge" ? "translate(-12%,-28%)" :
      ["tackle","tumble","gust"].includes(id) ? "translate(95%,-14%) rotate(9deg)" : "translate(18%,-16%) rotate(-8deg)";
    actor.animate([{transform:"none"}, {transform:move, offset:0.45}, {transform:"none"}],
      {duration:success ? 590 : 320, easing:"ease-in-out"});
    if (success && !tactical) {
      target.animate([{transform:"none"},{transform:"rotate(13deg)"},{transform:"rotate(-6deg)"},{transform:"none"}],
        {delay:200, duration:360, easing:"ease-out"});
    }
  }

  function render() {
    const lesson = activeLesson();
    const starter = state.stage === "starter-training";
    const monster = currentMonster(state);
    const move = moves[selected];
    const saved = monster.training[selected]?.length ?? 0;
    const needsTemplate = lesson ? !lesson.template : !saved || addReference;
    const description = starter ? "说一次「撞击」教会伙伴你的声音，然后一起进入第一场野外对战。" :
      lesson ? "先示范一句口令，再用同一句话连续练习。每次说完停顿半秒，观察伙伴能否命中练习靶。" :
      "说出口令，观察伙伴的动作。两次口令之间请停顿半秒。";
    const heading = needsTemplate ? `示范「${move.name}」` : `练习「${move.name}」`;
    const sessionResult = lastTrial?.id === selected ? lastTrial : null;
    const progress = lesson?.template ? lesson : sessionResult;
    const actions = [...monster.skills, ...Object.keys(COMMANDS)];
    main.innerHTML = pageHead("TRAINING FIELD", starter ? "第一次语音训练" : "语音训练场", description) +
      practiceScene(monster, move) +
      `<section class="panel practice-desk">
        <div class="practice-controls"><div class="heading">${icon("mic")}<h2>${heading}</h2></div>
        <span data-mic-status role="status" class="caption"></span></div>
        <p class="caption">${needsTemplate ? `开启麦克风后，对${escapeHtml(monster.name)}说「${move.name}」，或说一句专属口令。`
          : `重复已示范的口令。相似度达到 ${percent(MATCH_THRESHOLD)}% 即可命中。`}</p>
        ${progress ? windowMeter(progress.attempts, progress.recent) : ""}
        <div class="practice-input"><button class="btn ${microphone ? "outline" : "primary"}" data-toggle>${icon("mic")}${microphone ? "停止监听" : "开启麦克风"}</button>
        <div><div class="level" aria-hidden="true"><i></i></div><small data-volume>估算音量 · — dB</small></div></div>
        ${!lesson && !microphone && saved > 0 ? '<button class="textbtn" data-ref>添加另一句口令范本</button>' : ""}
      </section>
      ${state.stage === "camp" && !state.lesson ? `<section class="panel practice-moves">
        <div class="panelhead"><h2>技能与战术口令</h2></div>
        <div class="choices" role="group" aria-label="选择演练动作">${actions.map(id => {
          const bound = monster.training[id]?.length;
          return `<button data-move="${id}" aria-pressed="${id === selected}" class="choice${id === selected ? " active" : ""}">
            ${moves[id].name} · ${bound ? "已绑定" : "待示范"}</button>`; }).join("")}</div>
        <p class="caption">分别为「${COMMANDS.dodge.name}」和「${COMMANDS.escape.name}」示范口令，对战时即可用声音闪避或尝试脱离。</p></section>` : ""}
      ${state.stage === "camp" ? lessonOffers(state) : ""}`;
    showStatus(phase);
    showFeedback(feedback, good);
  }

  async function processUtterance({sample}, session) {
    if (signal.aborted || session.signal.aborted || saving) return false;
    saving = true;
    const lesson = activeLesson(), id = selected, name = moves[id].name;
    const starter = state.stage === "starter-training";
    let message, hit, result = null, end = false;
    try {
      if (lesson && !lesson.template) {
        state = await commit(draft => {
          addLessonTemplate(draft, sample);
          if (starter) startBattle(draft, "grove").offerDodge = true;
        });
        message = starter ? "撞击命中！伙伴记住了你的声音，一起去原野吧。" : "范本已记住。停顿半秒，再说同一句口令。";
        hit = true;
        end = starter;
      } else if (lesson) {
        state = await commit(draft => { result = attemptLesson(draft, sample); });
        hit = result.passed;
        const grade = `相似度 ${percent(result.score)}%`;
        end = result.status !== "ongoing";
        message = result.status === "learned" ? `学会了「${name}」！最近 5 次命中 ${result.recent.filter(Boolean).length} 次。`
          : result.status === "failed" ? `第 20 次练习结束，尚未学会「${name}」。可重新购买课程。`
          : hit ? `命中！${name} · ${grade}，继续说出口令。` : `没能使出「${name}」· ${grade}，按范本的节奏再试一次。`;
        lastTrial = {id, ...result};
      } else {
        const templates = currentMonster(state).training[id] ?? [];
        if (!templates.length || addReference) {
          state = await commit(draft => train(draft, id, sample));
          addReference = false;
          hit = true;
          message = `已绑定「${name}」。再说一次，看看伙伴能否回应。`;
        } else {
          const score = Math.max(...templates.map(reference => similarity(reference, sample)));
          hit = score >= MATCH_THRESHOLD;
          message = `${hit ? name + "成功" : "没有匹配上口令"} · 相似度 ${percent(score)}%。${hit ? "可以继续练习。" : "试着用相同语速再说一次。"}`;
        }
      }
      if (signal.aborted) return false;
      // Keep the training scene visible while the starter's first battle is
      // already committed. Reloading during the animation resumes the battle.
      if (starter) {
        showFeedback(message, hit);
        rehearse(id, true);
        transitionTimer = setTimeout(() => { if (!signal.aborted) go("battle"); }, 700);
        return false;
      }
      if (end) { microphone = null; phase = "idle"; }
      feedback = message;
      good = hit;
      render();
      rehearse(id, hit);
      if (result?.status === "failed") {
        // Keep the final result on screen, and offer a paid retry through the shop.
        read("[data-toggle]").disabled = true;
        read(".practice-desk h2").textContent = "课程已结束";
        read(".practice-desk > .caption").textContent = "可购买新课程，或在下方选择已掌握的招式继续练习。";
      }
      return !end;
    } finally { saving = false; }
  }

  async function startListening() {
    const session = new AbortController();
    microphone = session;
    phase = "waiting";
    render();
    try {
      await listenCommands({
        signal:session.signal,
        onLevel(db) {
          if (signal.aborted || session.signal.aborted) return;
          const bar = read(".practice-input .level i"), volume = read("[data-volume]");
          if (bar) bar.style.width = `${100 * db / 90}%`;
          if (volume) volume.textContent = `估算音量 · ${db} dB`;
        },
        onStatus: value => { if (!signal.aborted) showStatus(value); },
        onMiss: text => { if (!signal.aborted) showFeedback(text); },
        onRecord: recording => processUtterance(recording, session),
      });
    } catch (error) {
      if (!signal.aborted && !session.signal.aborted) showFeedback(error.message, false);
    } finally {
      if (microphone === session) {
        microphone = null;
        phase = "idle";
        if (!signal.aborted && !transitionTimer) render();
      }
    }
  }

  main.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || button.disabled || saving || transitionTimer) return;
    if (button.hasAttribute("data-toggle")) {
      if (microphone) { stop(); render(); }
      else void startListening();
    } else if (button.dataset.move || button.hasAttribute("data-ref")) {
      stop();
      selected = button.dataset.move ?? selected;
      addReference = button.hasAttribute("data-ref");
      feedback = ""; good = null; lastTrial = null;
      render();
    } else if (button.dataset.buy) {
      stop();
      saving = true; button.disabled = true;
      try {
        const id = button.dataset.buy;
        state = await commit(draft => startLesson(draft, id));
        selected = id; lastTrial = null; addReference = false;
        feedback = `已开启「${moves[id].name}」课程，先示范一次口令。`; good = null;
        if (!signal.aborted) { render(); main.scrollIntoView({block:"start"}); }
      } catch (error) { if (!signal.aborted) { notice(error.message); render(); } }
      finally { saving = false; }
    }
  }, { signal });
  render();
}
