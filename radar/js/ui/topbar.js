/* ============================================================
   ui/topbar.js · 默认自动刷新调度（移动端无手动切换按钮）
   · 默认 6s 间隔（Config.DEFAULT_REFRESH_SEC）
   · 盘中按默认间隔；午休 / 盘前 30s；休市 120s
   · 标签页隐藏时不暂停：降为 65s 节奏继续采暗盘真值点（main.js pollDark 有 60s 节流）
   · 基于绝对时间判断到期，浏览器把后台定时器节流到 ~1min 时仍能一次 tick 补上
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, C = R.Config;

  function phase() {
    var T = R.Time, Se = R.Session;
    if (!T || !T.beijingNow || !Se || !Se.isTradingDay) return { key: 'live', floor: 0 };
    var bj = T.beijingNow();
    if (!Se.isTradingDay(Se.ymd(bj))) return { key: 'off', floor: 120 };
    var hm = bj.getHours() * 100 + bj.getMinutes();
    if (T.isActive && T.isActive()) return { key: 'live', floor: 0 };
    if (hm >= 1504 && hm <= 1510) return { key: 'live', floor: 0 };
    if (hm >= 900 && hm < 1515) return { key: 'rest', floor: 30 };
    return { key: 'off', floor: 120 };
  }

  var lastPhaseKey = '';
  /* 后台采样间隔 60s，pollDark 闸门放宽到 58s 留 2s 余量，抵消两处 Date.now() 的先后差。
     关键是「基于时间判断到期」而不是「每秒减一」——后台定时器会被浏览器节流到约 1 分钟一次，
     逐秒递减的写法永远减不到 0，等于后台彻底不采点。 */
  var BG_DARK_MS = 60000;

  function restartCountdown() {
    if (S.cdTimer) clearInterval(S.cdTimer);
    S.cdTimer = null;
    var base = C.DEFAULT_REFRESH_SEC || 6;
    S.refreshIntervalSec = base;
    var p0 = phase();
    lastPhaseKey = p0.key;
    S.effectiveSec = Math.max(base, p0.floor || 0);
    S.countdown = S.effectiveSec;
    S.lastRefreshAt = Date.now();
    S.cdTimer = setInterval(function () {
      var p = phase();
      if (p.key !== lastPhaseKey) {
        lastPhaseKey = p.key;
        S.effectiveSec = Math.max(base, p.floor || 0);
        S.countdown = S.effectiveSec;
        S.lastRefreshAt = Date.now();
        R.App.refresh(false);
        return;
      }
      var hidden = !!(document.hidden || (typeof document.visibilityState === 'string' && document.visibilityState !== 'visible'));
      var intervalMs = hidden ? BG_DARK_MS : Math.max(base, S.effectiveSec || base) * 1000;
      var elapsed = Date.now() - (S.lastRefreshAt || 0);
      S.countdown = Math.max(0, Math.ceil((intervalMs - elapsed) / 1000));
      if (elapsed >= intervalMs) {
        S.lastRefreshAt = Date.now();
        S.countdown = hidden ? 0 : S.effectiveSec;
        R.App.refresh(false);
      }
    }, 1000);
  }

  function init() {}
  function setBusy() {}

  R.Topbar = {
    init: init,
    restartCountdown: restartCountdown,
    phase: phase,
    setBusy: setBusy
  };
})(window.Radar);
