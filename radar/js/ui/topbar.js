/* ============================================================
   ui/topbar.js · 默认自动刷新调度（移动端无手动切换按钮）
   · 默认 6s 间隔（Config.DEFAULT_REFRESH_SEC）
   · 盘中按默认间隔；午休 / 盘前 30s；休市 120s
   · 标签页隐藏时暂停，回到前台由 main.js 补刷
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

  function restartCountdown() {
    if (S.cdTimer) clearInterval(S.cdTimer);
    S.cdTimer = null;
    var base = C.DEFAULT_REFRESH_SEC || 6;
    S.refreshIntervalSec = base;
    var p0 = phase();
    lastPhaseKey = p0.key;
    S.effectiveSec = Math.max(base, p0.floor || 0);
    S.countdown = S.effectiveSec;
    S.cdTimer = setInterval(function () {
      if (document.hidden) return;
      var p = phase();
      if (p.key !== lastPhaseKey) {
        lastPhaseKey = p.key;
        S.effectiveSec = Math.max(base, p.floor || 0);
        S.countdown = S.effectiveSec;
        R.App.refresh(false);
        return;
      }
      S.countdown -= 1;
      if (S.countdown <= 0) {
        S.countdown = S.effectiveSec || base;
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
