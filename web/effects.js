// Frame dimensions, column counts and frame counts from PixelFX spriteSheet().
// All nine atlases live next to this script under art/fx (including in the APK).
(function () {
  'use strict';
  var script = document.currentScript;
  var assets = (script ? script.src : document.baseURI).replace(/[^/?#]*(?:[?#].*)?$/, '') + 'art/fx/';
  var sheets = {
    tackle: {w:128, h:88, cols:4, frames:15, still:1},
    bramble: {w:112, h:104, cols:6, frames:36, still:5},
    tumble: {w:264, h:120, cols:5, frames:36, still:11},
    ripple: {w:224, h:104, cols:5, frames:49, still:18},
    brace: {w:148, h:104, cols:4, frames:18, still:1},
    gust: {w:208, h:104, cols:3, frames:13, still:3},
    chime: {w:288, h:156, cols:5, frames:30, still:4},
    dodge: {w:160, h:160, cols:7, frames:46, still:8},
    escape: {w:112, h:92, cols:5, frames:25, still:6}
  };
  var images = {};
  function noop() {}

  function play(host, id, options) {
    if (!host || !Object.prototype.hasOwnProperty.call(sheets, id)) return noop;
    options = options || {};
    var entry = sheets[id];
    var image = images[id];
    if (!image || (image.complete && !image.naturalWidth)) {
      image = new Image();
      image.src = assets + id + '.png';
      images[id] = image;
    }
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    if (!ctx) return noop;
    var duration = Math.max(80, Math.min(3000, Number(options.duration) || 650));
    var delay = Math.max(0, Math.min(3000, Number(options.delay) || 0));
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var raf, timer, started, cancelled = false, lastFrame = -1;
    function stop() {
      cancelled = true;
      clearTimeout(timer);
      window.cancelAnimationFrame(raf);
      image.removeEventListener('load', ready);
      image.removeEventListener('error', stop);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
    function frame(now) {
      if (cancelled || !document.documentElement.contains(canvas)) return stop();
      if (started === undefined) started = now;
      var progress = (now - started) / (reduced ? 140 : duration);
      if (progress >= 1) return stop();
      var index = reduced ? entry.still : Math.floor(progress * entry.frames);
      if (index !== lastFrame) {
        ctx.clearRect(0, 0, entry.w, entry.h);
        ctx.drawImage(image, (index % entry.cols) * entry.w, Math.floor(index / entry.cols) * entry.h,
          entry.w, entry.h, 0, 0, entry.w, entry.h);
        lastFrame = index;
      }
      raf = window.requestAnimationFrame(frame);
    }
    function mount() {
      if (cancelled || !document.documentElement.contains(host)) return stop();
      var area = host.getBoundingClientRect();
      var target = options.target && options.target.getBoundingClientRect();
      var x = area.width / 2, y = area.height / 2;
      var width = Math.min(area.width * 1.2, area.height * 1.5);
      if (target && target.width > 0) {
        x = target.left + target.width / 2 - area.left;
        y = target.top + target.height / 2 - area.top;
        width = Math.min(area.width * 0.82, Math.max(target.width * 1.55, target.height * 1.25));
      } else if (options.side) {
        x = area.width * (options.side === 'enemy' ? 0.73 : 0.26);
        y = area.height * (options.side === 'enemy' ? 0.35 : 0.71);
        width = Math.min(area.width * 0.5, area.height);
      }
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      canvas.className = 'echo-fx-sprite';
      canvas.width = entry.w;
      canvas.height = entry.h;
      canvas.style.width = Math.max(2, width) + 'px';
      canvas.style.height = Math.max(2, width) * entry.h / entry.w + 'px';
      canvas.style.left = x + 'px';
      canvas.style.top = y + 'px';
      canvas.setAttribute('aria-hidden', 'true');
      host.appendChild(canvas);
      raf = window.requestAnimationFrame(frame);
    }
    function ready() {
      clearTimeout(timer);
      timer = window.setTimeout(mount, delay);
    }
    if (image.complete && image.naturalWidth) ready();
    else {
      timer = window.setTimeout(stop, 5000);
      image.addEventListener('load', ready);
      image.addEventListener('error', stop);
    }
    return stop;
  }
  window.EchoEffects = {play: play};
}());
