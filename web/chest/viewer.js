/* The RK3568 viewer only needs DOM, images and XMLHttpRequest. */
(function () {
  "use strict";

  function el(id) { return document.getElementById(id); }

  var revision = null;
  var timer;
  var activeRequest;
  var paused = false;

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

  function render(state) {
    if (state) {
      renderFighter("player", state.player);
      renderFighter("enemy", state.enemy);
      el("enemy-label").textContent = state.kind === "spar" ? "切磋对手" : "野生怪兽";
      var turn = state.status === "active" ? state.turn + 1 : state.turn;
      el("turn").textContent = "第 " + Math.max(1, turn) + " 回合";
      el("result").textContent = state.status === "won" ? "伙伴获胜" :
        state.status === "lost" ? "伙伴落败" : "对战中";
      el("message").textContent = state.message;
      el("message").className = state.message.length > 64 ? "long" : "";
    }
    el("waiting").hidden = !!state;
    el("battle").hidden = !state;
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
    window.addEventListener("pagehide", function () { paused = true; clearTimeout(timer); });
    window.addEventListener("pageshow", function () { if (paused) { paused = false; showDemoTurn(); } });
    showDemoTurn();
    return;
  }

  window.addEventListener("pagehide", function () {
    paused = true;
    clearTimeout(timer);
    if (activeRequest) activeRequest.abort();
  });
  window.addEventListener("pageshow", function () {
    if (paused) { paused = false; poll(); }
  });
  poll();
}());
