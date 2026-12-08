/* ============================================================
   core/config.js · 常量与默认值（接口令牌、缓存键、默认股票池）

   ⚠️ 移动端边界（2026-12-07 明确）：
   这一套是**只看盘**的移动端，不承载仓位、持仓盈亏、交易流水、模拟盘、佣金印花税。
   那些是 PC 端（AI Software/radar_split）的职责，不要往这里搬 —— 搬进来就得同时搬
   ledger / hold / paper 三个模块和 localStorage 的迁移链路，等于把两套口径塞进一个页面。
   需要仓位数据时去 PC 端看，这里只保证「价格、涨跌幅、分时、竞价、资金」这一层可信。

   已按此边界删除的常量（原样留在 PC 端，别再从那边复制）：
   HOLD_STEP / HOLD_MAX_SHARES / HOLD_MAX_PRICE / STOP_LOSS_AMT / SELL_SIGNAL_AMT /
   DAILY_LOG_* / TRADES_KEY / PAPER_KEY / TRADE_* / OPENING_TS / COMMISSION_* / STAMP_TAX_*。
   ============================================================ */
(function (R) {
  'use strict';

  /* —— 构建号（改 JS 时必须与 index.html 里的 window.__R_BUILD__ 一起改）——
     它只有一个用途：被 index.html 末尾的「版本自愈」校验比对。
     iOS「添加到主屏」的应用会长期复用同一个 index.html 缓存，且没有刷新按钮；
     一旦 HTML 和 JS 版本对不上，页面就会静默跑旧代码（2026-12-07 股价停在 0 就是这事）。
     校验到不一致就带 ?b=<构建号> 硬刷一次，不再需要用户删图标重装。 */
  R.BUILD = '20261219';

  R.Config = {
    /* 实盘模式：关闭静态模拟数据，直连实时行情接口 */
    USE_MOCK_DATA: false,

    STORAGE_SNAP_KEY: 'em_radar_real_snap_v7',
    STORAGE_SNAP_LEGACY: ['em_radar_real_snap_v6', 'em_radar_real_snap_v5'],
    /* 观察池带分组，v4 起存对象 {groups, activeGroupId, stocks, notes}；
       更早版本存的是纯数组。**键名从此不再变**：以后升级只升对象里的 v 字段，
       因为换键等于让老数据凭空消失一次（用户已经因此丢过数据）。
       store.js 的 fallbackCands() 还会扫描所有形似 watchlist 的键兜底，所以
       就算真改了名也捞得回来。 */
    WATCHLIST_KEY: 'apple_capital_watchlist_v4',
    DEFAULT_GROUP_NAME: '自选',
    GROUP_NAME_MAX: 12,             // 分组名上限（下拉宽度有限，再长也显示不全）

    /* —— 系统固定分组 ——
       「自选」与「持仓」都是出厂自带：不可删除、不可改名（2026-12-08 用户要求：
       分组系统默认【自选】【持仓】两组）。
       注意：移动端仍然没有仓位口径 —— sys_hold 只是一份「我拿着的名单」，
       不记录股数与成本，不要在这里理解成「持仓账本」。
       老存档里已有名字叫「持仓」的用户分组时，store.js 的 normalizeGroups 会把它
       改名成「持仓1 / 持仓2 …」让位给出厂组，组内股票原样保留、一只不丢。 */
    FIXED_GROUPS: [
      { id: 'sys_watch', name: '自选' },
      { id: 'sys_hold',  name: '持仓' }
    ],
    WATCH_GROUP_ID: 'sys_watch',
    HOLD_GROUP_ID: 'sys_hold',

    NOTE_MAX: 500,                  // 备注字数上限（按字符数算，不是字节）

    /* —— 置顶（2026-11-18）——
       顶栏左上角最多 4 枚「名称 / 现价 / 涨跌幅」胶囊。只存代码、单开一个键：
       它是「我在看什么」的偏好，和观察池分开存，哪一边写坏了都不牵连另一边。
       超过 4 只不排队、不覆盖，直接拒绝并提示。 */
    PINS_KEY: 'em_radar_pins_v1',
    PINS_MAX: 4,

    EM_UT: 'b2884a393a59ad64002292a3e90d46a5',
    EM_UT_TRENDS: 'fa5fd1943c7b386f172d6893dbfba10b',
    SEARCH_TOKEN: 'D43BF722C8E33BDC906FB84D85E326E8',

    TOTAL_SLOTS: 241,               // 09:30–11:30 + 13:01–15:00
    DAY_FLOW_LIMIT: 120,            // 盘后日线资金流拉取条数（历史资金流向表用）
    DAY_FLOW_TTL_MS: 15 * 60 * 1000,// 盘后日线 15 分钟内复用缓存，减少 push2his 请求
    DETAIL_TTL_MS: 30 * 1000,       // 分时 / 分钟资金流 30s 一取；6s / 12s 心跳只用快照合帧
    PERSIST_INTERVAL_MS: 30000,

    /* 出厂不带任何股票：观察池默认是空的，用户自己加（2026-11 明确要求）。
       空池是合法状态，落盘时带 empty:true，见 store.js 的 adopt()。 */
    DEFAULT_STOCKS: [],

    DEFAULT_REFRESH_SEC: 6
  };
})(window.Radar);
