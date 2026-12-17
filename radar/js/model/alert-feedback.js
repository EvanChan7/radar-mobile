/* ============================================================
   model/alert-feedback.js · 建仓/止损到价的声音 + 震动反馈（2026-12-17）
   ------------------------------------------------------------
   挂在 R.CostAlerts.onAlert 钩子上：产生新事件时播一段短提示音，
   安卓额外震动；iPhone 没有 navigator.vibrate（Safari 全系不支持），
   只走声音。纯前端、不联网：提示音由 Web Audio 现场合成，免资源文件。

   iOS 必须在用户手势里解锁 AudioContext —— 首次 pointerdown 时创建并
   resume，之后 onAlert 才能出声。页面不可见（熄屏/后台）时静默跳过，
   因为那时 JS 本来就冻结，且播了用户也听不到。

   开关存 localStorage（独立键，不进观察池存档链），默认开。
   ============================================================ */
(function (R) {
  'use strict';
  var C = R.Config;
  var KEY = 'em_radar_alert_sound_v1';

  var ctx = null;
  var unlocked = false;
  var enabled = true;

  function load() {
    try { enabled = localStorage.getItem(KEY) !== '0'; } catch (e) { enabled = true; }
  }
  function save() {
    try { localStorage.setItem(KEY, enabled ? '1' : '0'); } catch (e) {}
  }

  /* —— AudioContext：首次用户手势时创建 —— */
  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (e) {} }
      return ctx;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    if (ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (e) {} }
    return ctx;
  }
  function unlock() {
    if (unlocked) return;
    var ac = ensureCtx();
    if (!ac) return;
    unlocked = true;
    /* 播一段极短静音，彻底激活 iOS 音频管线（只在手势里做这一次） */
    try {
      var o = ac.createOscillator(), g = ac.createGain();
      g.gain.value = 0.0001;
      o.connect(g); g.connect(ac.destination);
      o.start(ac.currentTime); o.stop(ac.currentTime + 0.01);
    } catch (e) {}
    document.removeEventListener('pointerdown', unlock, true);
  }

  /* —— 合成一个音：triangle 柔和、指数包络避免爆音 —— */
  function tone(ac, freq, at, dur, vol) {
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(at); o.stop(at + dur + 0.02);
  }

  /* 建仓 = 上行双音（明亮）；止损 = 下行双音（低沉警示） */
  function playTone(kind) {
    var ac = ensureCtx();
    if (!ac) return false;
    var t = ac.currentTime + 0.01;
    if (kind === 'stop') {
      tone(ac, 466.16, t, 0.17, 0.16);       // Bb4
      tone(ac, 349.23, t + 0.15, 0.24, 0.16); // F4  —— 下行
    } else {
      tone(ac, 523.25, t, 0.13, 0.14);       // C5
      tone(ac, 659.25, t + 0.11, 0.20, 0.14); // E5  —— 上行
    }
    return true;
  }

  function vibrate(kind) {
    if (!navigator.vibrate) return false;    // iPhone / 桌面无此 API，自然跳过
    try {
      return navigator.vibrate(kind === 'stop' ? [0, 160, 70, 160] : [0, 90, 45, 90]);
    } catch (e) { return false; }
  }

  /* 新事件回调：只在页面可见时反馈（熄屏 JS 冻结，也不该打扰） */
  function onAlert(a) {
    if (!a || !enabled) return;
    if (document.visibilityState === 'hidden') return;
    playTone(a.kind);
    vibrate(a.kind);
  }

  function init() {
    load();
    /* 首次手势解锁音频：capture 保证先于业务点击处理 */
    document.addEventListener('pointerdown', unlock, true);
    if (R.CostAlerts && R.CostAlerts.onAlert) R.CostAlerts.onAlert(onAlert);
  }

  R.AlertFeedback = {
    init: init,
    isEnabled: function () { return enabled; },
    setEnabled: function (v) { enabled = !!v; save(); return enabled; },
    toggle: function () { return R.AlertFeedback.setEnabled(!enabled); },
    /* 试听：走同一套合成器，顺便解锁音频（面板里的试听按钮调用） */
    preview: function (kind) { unlock(); return playTone(kind || 'entry') && vibrate(kind || 'entry'); },
    _unlocked: function () { return unlocked; }
  };
})(window.Radar);
