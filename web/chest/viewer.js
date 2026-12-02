/* The RK3568 viewer only needs DOM, images and XMLHttpRequest. */
(function () {
  "use strict";

  function el(id) { return document.getElementById(id); }

  var revision = null;
  var timer;
  var activeRequest;
  var paused = false;
  var lastKey = null, previousState = null, animationTimer, stopEffect;
  var names = {tackle:"撞击", bramble:"飞叶回旋", tumble:"琥珀滚击", ripple:"潮纹拍击",
    brace:"守心一击", gust:"逐风突袭", chime:"空谷共鸣", dodge:"快闪开", escape:"逃跑"};

  function connection(message, delayed) {
    var node = el("connection");
    if (node.textContent !== message) node.textContent = message;
    node.className = delayed ? "connection delayed" : "connection";
  }

  function renderFighter(side, monster) {
    el(side + "-name").textContent = monster.name;
    el(side + "-hp").textContent = monster.hp + " / " + monster.maxHp;
    var bar = el(side + "-bar");
    var ratio = Math.max(0, Math.min(1, monster.hp / monster.maxHp));
    bar.style.width = (ratio * 100) + "%";
    bar.className = ratio < 0.25 ? "low" : "";
    var kind = /^(grove|crag|tide)$/.test(monster.preset) ? monster.preset : "grove";
    var custom = typeof monster.image === "string" && /^data:image\/(?:png|jpeg|webp);base64,/.test(monster.image);
    var src = custom ? monster.image : "../art/" + kind + (side === "player" ? "-back.webp" : "-front.webp");
    var image = el(side + "-art");
    if (src !== image.getAttribute("src")) image.src = src;
    image.className = custom ? "portrait" : "";
  }

  function message(text) {
    el("message").textContent = text;
    el("message").className = text.length > 64 ? "long" : "";
  }

  function stopAnimation() {
    clearTimeout(animationTimer);
    if (typeof stopEffect === "function") stopEffect();
    stopEffect = null;
    ["player","enemy"].forEach(function (side) {
      el(side + "-art").classList.remove("impact","evade","retreat");
    });
  }

  function effect(id, side, motion) {
    var target = el(side + "-art");
    if (motion) {
      target.classList.remove(motion);
      void target.offsetWidth;
      target.classList.add(motion);
    }
    if (window.EchoEffects && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stopEffect = window.EchoEffects.play(el("field-effects"), id, {side:side, target:target, duration:590});
    }
  }

  function playTurn(state) {
    var move = state.lastAction;
    if (move.matched && move.action === "skill") {
      message(state.player.name + "使出「" + names[move.skillId] + "」，造成 " + move.damage + " 点伤害。");
      effect(move.skillId, "enemy", move.damage > 0 ? "impact" : "");
    } else if (move.matched) {
      var dodge = move.action === "dodge";
      message(dodge ? state.player.name + "听到「快闪开」，尝试避开反击。" : state.player.name + "正在撤离战场。");
      effect(move.action, "player", dodge ? "evade" : "retreat");
    } else message("口令未匹配，伙伴停下了动作。");
    animationTimer = setTimeout(function counter() {
      if (!move.enemySkillId) { message(state.message); return; }
      renderFighter("player", state.player);
      message((move.matched && move.action === "dodge" && !move.evaded ? "没能闪开。" : "") + state.enemy.name + "使出「" + names[move.enemySkillId] + "」，" +
        (move.evaded ? "伙伴闪开了！" : "造成 " + move.enemyDamage + " 点反击伤害。"));
      effect(move.enemySkillId, "player", move.evaded ? "evade" : move.enemyDamage > 0 ? "impact" : "");
      animationTimer = setTimeout(function () { message(state.message); }, 650);
    }, 630);
  }

  function render(state) {
    el("waiting").hidden = !!state;
    el("battle").hidden = !state;
    if (!state) { stopAnimation(); lastKey = null; previousState = null; return; }
    var skills = state.playerSkills || [];
    el("player-skills").hidden = !skills.length;
    el("player-skills").textContent = skills.length ? "已学技能 · " + skills.map(function (id) {return names[id] || id;}).join("、") : "";
    // A binding or a reconnect may publish the same turn with a new revision.
    var key = JSON.stringify([state.realtime, state.kind, state.player.name, state.enemy.name, state.turn, state.status, state.message, state.lastAction]);
    if (key === lastKey) return;
    stopAnimation();
    lastKey = key;
    var previous = previousState;
    previousState = state;
    var moving = state.turn > 0 && state.lastAction;
    var consecutive = moving && previous && previous.turn + 1 === state.turn &&
      previous.player.name === state.player.name && previous.enemy.name === state.enemy.name;
    renderFighter("player", consecutive && state.lastAction.enemySkillId ? previous.player : state.player);
    renderFighter("enemy", state.enemy);
    el("enemy-label").textContent = state.kind === "spar" ? "切磋对手" : "野生怪兽";
    var turn = moving ? state.turn : state.status === "active" ? state.turn + 1 : state.turn;
    el("turn").textContent = state.realtime ? "即时对战" : "第 " + Math.max(1, turn) + " 回合";
    el("result").textContent = state.status === "won" ? "伙伴获胜" : state.status === "lost" ? "伙伴落败" :
      state.status === "escaped" ? "已撤离" : "对战中";
    if (moving) playTurn(state);
    else message(state.message);
  }

  function retryLater() {
    connection("连接中断 · 正在重连", true);
    if (!el("waiting").hidden) el("waiting-instruction").textContent = "等待训练家营地重新连接。";
  }

  function poll() {
    if (paused || activeRequest) return;
    var request = new XMLHttpRequest();
    activeRequest = request;
    request.open("GET", "/api/chest/state", true);
    request.timeout = 5000;
    request.onload = function () {
      if (request.status !== 200) { retryLater(); return; }
      try {
        var packet = JSON.parse(request.responseText);
        if (typeof packet.revision !== "number" || !Object.prototype.hasOwnProperty.call(packet, "state")) {
          throw new Error("Invalid display packet");
        }
        if (revision !== packet.revision) {
          render(packet.state);
          revision = packet.revision;
        }
        if (packet.stale) {
          connection("营地暂停同步", true);
          el("waiting-instruction").textContent = "等待训练家营地恢复同步。";
        } else {
          connection("营地已连接", false);
          el("waiting-instruction").textContent = "在训练家营地开启一场对战。";
        }
      } catch (error) { retryLater(); }
    };
    request.onerror = request.ontimeout = retryLater;
    request.onloadend = function () {
      activeRequest = null;
      if (!paused) timer = setTimeout(poll, 800);
    };
    request.send();
  }

  if (window.echoWildsDemoFrames) {
    var frames = window.echoWildsDemoFrames;
    var index = 0;
    function showDemoTurn() {
      var frame = frames[index];
      render(frame);
      connection("离线演示 · 自动对战", false);
      index = (index + 1) % frames.length;
      timer = setTimeout(showDemoTurn, frame.status === "active" ? 2400 : 4800);
    }
    window.addEventListener("pagehide", function () { paused = true; clearTimeout(timer); stopAnimation(); });
    window.addEventListener("pageshow", function () { if (paused) { paused = false; showDemoTurn(); } });
    showDemoTurn();
    return;
  }

  window.addEventListener("pagehide", function () {
    paused = true;
    clearTimeout(timer);
    stopAnimation();
    lastKey = null;
    revision = null;
    if (activeRequest) activeRequest.abort();
  });
  window.addEventListener("pageshow", function () {
    if (paused) { paused = false; poll(); }
  });
  poll();
}());
