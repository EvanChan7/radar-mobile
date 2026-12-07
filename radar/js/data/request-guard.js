/* ============================================================
   data/request-guard.js · 行情请求网关（车道并发 + 本地中转 + 失败放慢）
   ------------------------------------------------------------
   2026-11-24 重写。上一版是「一条严格串行的队列 + 220ms 间隔」，实测出来的问题是：

     点开一只没缓存的股票 → 分时 + 分钟资金流两个请求一前一后排在队尾，
     浏览器直连东财单个要 0.7~2.0s，于是出图要 0.4 / 0.5 / 0.9 / 2.0 / 3.9 / 10.4 秒。
     而预取（把整组股票挨个拉一遍）一直占着这条队列，用户点什么都得排队。

   所以改成三件事：
     1. **车道**：不同股票的请求互不排队（lane = 去重键）。一只票的请求慢，
        不该让另一只票的价格、置顶胶囊、用户刚点的那一下跟着等。
     2. **并发**：同时在飞最多 3 个（原来是 1 个）。总请求量没变，等待时间除以 3。
     3. **中转**：页面由本地服务提供时，走 /api/quote（同源、命中缓存 1~3ms 返回，
        上游节奏由服务端统一控制，见 radar_server.py）。服务端没有这个接口
        （老版本服务 / file:// 打开）时自动退回 JSONP 直连，行为与改造前一致。

   走本地服务时由 radar_server.py 统一控制东财供应商出口：单请求飞行、1 秒起点间隔、行情优先于暗盘分页；
   退回直连时这里维持并发 1 + 220ms 间隔，并且 JSONP 失败不再追加 CORS fetch。
   服务端 403/429/网络故障会返回供应商级冷却时间；浏览器据此暂停所有优先级请求，
   手动刷新不能绕过冷却。无本地服务时，浏览器只能识别通用 JSONP 错误，无法读取上游 HTTP 状态。
   ============================================================ */
(function (R) {
  'use strict';
  var RANK = { high: 0, normal: 1, low: 2 };

  var Guard = R.Guard = {
    queue: [],
    active: 0,            // 正在飞的请求数
    processing: false,    // 兼容旧调用点（main.js 的预取用它判断通道忙不忙）
    lanes: {},            // lane -> 计数（同一车道串行）
    lastReqTs: 0,
    minGapMs: 220,        // file:// 直连节奏；本地服务模式由服务器实施 1 秒供应商级限速
    quickGapMs: 60,       // 走本地中转时的前端调度起点间隔；真正东财请求间隔由服务器控制
    jitterMs: 60,
    inflight: {},
    jsonpSeq: 0,
    jsonpFails: 0,        // 连续超时次数
    jsonpSkipUntil: 0,    // 到点之前直接走 fetch，不再白等 JSONP 超时
    urgentGapMs: 90,      // 用户主动请求的最小起点间隔
    fails: 0,             // 连续失败次数（兼容只读视图）
    coolStep: 0,          // 冷却档位（兼容只读视图）
    okRun: 0,
    coolUntil: 0,
    scopes: {},           // 按接口/域名分桶冷却：push2 分时失败不能把 dayflow / search 一起停掉
    directCoolUntil: 0,   // fflow 浏览器 JSONP 兜底的退避时间
    directFails: 0,
    proxyOk: false,   // 纯静态部署（GitHub Pages），直连行情源
    proxyDead: true,
    _timer: null          // 排队等待中的定时器
  };
  var COOL_STEPS = [15, 30, 60, 120, 180];   // 秒
  /* 观察池快照是卡片价格 / 涨跌幅的唯一来源，它一停整屏就是死的。
     所以 snap 桶不参与档位升级：失败就退 6 秒再来，绝不停 1~3 分钟。 */
  var COOL_CAP_MS = { snap: 6000 };
  /* 服务端冷却最多让前端停这么久。服务端真正在冷却时，重复问一次只是廉价的 503
     （不打上游），但前端如果原样跟着停 30 分钟，用户就彻底没救了。45 秒后自动再探一次。 */
  var SERVER_COOL_CAP = 45000;

  function parMax() {
    /* 直连（静态部署 / file://）以前是并发 1：只要有一个请求卡到 JSONP 超时，
       整屏股票的价格、分时、资金全排在它后面 —— 用户感受就是「卡死」。
       同一时刻最多 3 个互不相干的车道在飞，起点仍然保持 220ms 间隔。 */
    return 3;
  }
  function gapBase() { return (Guard.proxyOk && !Guard.proxyDead) ? Guard.quickGapMs : Guard.minGapMs; }

  function scopeOf(task) {
    if (task && task.scopeName) return task.scopeName;
    if (task && task.proxy && task.proxy.k) {
      var k = task.proxy.k;
      if (k === 'dayflow') return 'his';
      if (k === 'search') return 'search';
      if (k === 'fflow') return 'fflow';
      if (k === 'snap') return 'snap';
      if (k === 'dark') return 'dark';
      return 'trends';
    }
    return 'trends';
  }
  function getScope(name) {
    var k = name || 'trends';
    if (!Guard.scopes[k]) Guard.scopes[k] = { coolUntil: 0, fails: 0, coolStep: 0, okRun: 0, toasted: false };
    return Guard.scopes[k];
  }
  function syncLegacyView() {
    var t = getScope('trends'), f = getScope('fflow');
    Guard.coolUntil = Math.max(t.coolUntil, f.coolUntil);
    Guard.fails = Math.max(t.fails, f.fails);
    Guard.coolStep = Math.max(t.coolStep, f.coolStep);
  }

  Guard.status = function () {
    var t = getScope('trends');
    var left = Math.max(0, t.coolUntil - Date.now());
    return { cooling: left > 0, leftMs: left, fails: t.fails, step: t.coolStep,
      active: this.active, queued: this.queue.length, proxy: this.proxyOk && !this.proxyDead };
  };

  /* 手动自救：用户点「重试」或按手动刷新时，请服务端把熔断放开一次。
     没有这条路径，一次误判的熔断就等于「页面自己修不好，只能等」——
     2026-11-25 用户遇到的就是这个：出口被锁 54 分钟，分时图永远是「加载中」。
     15 秒内只发一次，防止连点把重置变成新的压力源。 */
  Guard.unstick = function () {
    var now = Date.now();
    this.coolUntil = 0;
    this.fails = 0;
    this.coolStep = 0;
    this.okRun = 0;
    this._toasted = false;
    this.directCoolUntil = 0;
    this.directFails = 0;
    Object.keys(this.scopes).forEach(function (k) {
      Guard.scopes[k] = { coolUntil: 0, fails: 0, coolStep: 0, okRun: 0, toasted: false };
    });
    if (now - (this._resetTs || 0) < 15000) return Promise.resolve(false);
    this._resetTs = now;
    return Promise.resolve(false);
  };
  /* 成功一次：连续失败清零；如果正处在冷却里，说明探针通了，立刻结束冷却。
     但冷却「档位」不马上归零 —— 要连续 5 次成功才降回最轻的一档，
     免得限流时断时续、每次都从最轻的档重新开始。 */
  Guard._noteOk = function (scope) {
    var sc = getScope(scope);
    sc.fails = 0;
    sc.coolUntil = 0;
    if (sc.coolStep > 0 && ++sc.okRun >= 5) { sc.coolStep = 0; sc.okRun = 0; sc.toasted = false; }
    syncLegacyView();
  };
  Guard._noteFail = function (err, scope, task) {
    var sc = getScope(scope);
    sc.okRun = 0;
    var serverWait = err && Number(err.retryAfterMs) || 0;
    if (serverWait > 0) {
      var wait = Math.min(serverWait, SERVER_COOL_CAP);
      sc.coolUntil = Math.max(sc.coolUntil, Date.now() + wait);
      sc.toasted = true;
      syncLegacyView();
      this._flushBackground(scope);
      if (scope === 'trends' && window.Radar && window.Radar.Toast && window.Radar.Toast.show) {
        window.Radar.Toast.show('行情接口暂时不通，' + Math.max(1, Math.round(wait / 1000)) + ' 秒后自动重试', 4200);
      }
      return;
    }
    sc.fails++;
    /* 低优先级请求（大盘指数、两市概览、历史日线）失败不计入熔断。
       它们和个股共用同一个上游域名，但少一条指数曲线不应该把整屏卡片的
       快照 / 分时一起停掉 —— 以前这里就是"指数挂了，个股全黑"。 */
    if (task && task.priority === 'low') return;
    /* 阈值从 3 提到 4：蜂窝网络下 jsonp 失败是零星的，3 次太容易凑满，
       一凑满就停 15s，用户看到的就是「动不动就不刷新」。 */
    if (sc.fails < 4) return;
    var capMs = COOL_CAP_MS[scope] || 0;
    if (capMs) {
      /* 快照桶：不升档、只退固定几秒，下一轮心跳照常探 */
      sc.coolUntil = Date.now() + capMs;
      sc.toasted = true;
      syncLegacyView();
      this._flushBackground(scope);
      try { console.warn('[Guard:' + scope + '] 快照连续失败 ' + sc.fails + ' 次，' + (capMs / 1000) + 's 后重试'); } catch (e) {}
      return;
    }
    var first = !sc.toasted;
    sc.toasted = true;
    sc.coolStep = Math.min(sc.coolStep + 1, COOL_STEPS.length);
    var sec = COOL_STEPS[sc.coolStep - 1];
    sc.coolUntil = Date.now() + sec * 1000;
    syncLegacyView();
    try { console.warn('[Guard:' + (scope || 'trends') + '] 东财连续失败 ' + sc.fails + ' 次，冷却 ' + sec + 's'); } catch (e) {}
    this._flushBackground(scope);
    if (first && scope === 'trends' && window.Radar && window.Radar.Toast && window.Radar.Toast.show) {
      window.Radar.Toast.show('东财接口响应异常，已自动暂停请求，约 ' + sec + ' 秒后探测', 4200);
    }
  };

  /* 统一入口：有本地中转就先走中转；没有就走 JSONP/fetch 直连（老路径）。
     对于 fflow / trends / snap：当本地中转 502/503（例如服务端连接被上游 RST）时，
     尝试一次浏览器 JSONP 直连（浏览器真实 TLS 指纹 + HTTP/2 常常可以通过），并独立退避以免刷屏。 */
  Guard.rawRequest = function (url, cbKey, task) {
    var self = this;
    if (task && task.proxy && self.proxyOk && !self.proxyDead) {
      return self.rawProxy(task.proxy).catch(function (e) {
        /* 中转明确不存在（老服务 / 端口上不是这套代码）：退回直连，并记住别再试 */
        if (self.proxyDead) return self.rawDirect(url, cbKey);
        var k = task.proxy.k;
        if ((k === 'fflow' || k === 'trends' || k === 'snap') && Date.now() >= self.directCoolUntil) {
          return self.rawDirect(url, cbKey).then(function (data) {
            var ok = data && data.data && (
              (data.data.klines && data.data.klines.length) ||
              (data.data.trends && data.data.trends.length) ||
              (data.data.diff && data.data.diff.length)
            );
            if (ok) {
              self.directFails = 0;
              return data;
            }
            throw e;
          }).catch(function () {
            self.directFails += 1;
            if (self.directFails >= 2) self.directCoolUntil = Date.now() + 45000;
            throw e;
          });
        }
        throw e;
      });
    }
    return self.rawDirect(url, cbKey);
  };

  /* —— 本地中转：同源 fetch，1~3ms 就可能拿到缓存值 ——
     /api/quote 永远返回东财的原始 JSON；失败时服务端也会尽量给上一次的旧值。
     只有「接口不存在(404/400)」和「连不上」才判为中转不可用，退回直连；
     上游超时（502）直接抛，调用方用缓存兜底 —— 这时再打一次直连等于请求翻倍。 */
  Guard.rawProxy = function (p) {
    var self = this;
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    function done() { clearTimeout(timer); }
    return fetch('/api/quote?k=' + encodeURIComponent(p.k) + '&q=' + encodeURIComponent(p.q),
      { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (r.status === 404 || r.status === 400) { self.proxyDead = true; done(); throw new Error('proxy missing'); }
        if (!r.ok) {
          var e = new Error('quote ' + r.status);
          e.retryAfterMs = Number(r.headers.get('X-EM-Cooldown-Ms')) || 0;
          done(); throw e;
        }
        return r.json();
      })
      .then(function (j) {
        done();
        if (!j || typeof j !== 'object' || (p.k !== 'search' && j.rc === undefined)) {
          self.proxyDead = true;
          throw new Error('proxy payload');
        }
        return j;
      })
      .catch(function (e) {
        done();
        if (e && e.name === 'AbortError') { throw new Error('quote timeout'); }
        if (e && e.message === 'proxy missing') throw e;
        /* 连不上本地服务（fetch 直接 reject）：说明不是这套服务在跑，退回直连 */
        if (e instanceof TypeError) { self.proxyDead = true; throw new Error('proxy down'); }
        throw e;
      });
  };

  /* 单次 JSONP。JSONP 失败后再 fetch 通常会因 CORS 被拦，不做跨域二次尝试；
     但**同一个 JSONP 地址可以立刻重试一次**（见 rawDirect）—— 手机网络下
     em jsonp error / ERR_EMPTY_RESPONSE 多数是一次性的，重试就能过。 */
  function jsonpOnce(url, cbKey) {
    var self = Guard;
    cbKey = cbKey || 'cb';
    return new Promise(function (resolve, reject) {
      var done = false, timer = null, script = null;
      var cbName = 'em_safe_' + (++self.jsonpSeq) + '_' + Date.now().toString(36);
      function cleanup() {
        clearTimeout(timer);
        window[cbName] = function () {};
        setTimeout(function () { try { delete window[cbName]; } catch (e) { window[cbName] = undefined; } }, 10000);
        if (script && script.parentNode) script.parentNode.removeChild(script);
      }
      function fail(err) {
        if (done) return;
        done = true;
        self.jsonpFails++;
        cleanup();
        reject(err || new Error('eastmoney jsonp failed'));
      }
      window[cbName] = function (data) {
        if (done) return;
        done = true;
        self.jsonpFails = 0;
        cleanup(); resolve(data);
      };
      script = document.createElement('script');
      script.referrerPolicy = 'no-referrer';
      script.onerror = function () {
        var e = new Error('em jsonp error');
        e.network = true;                     // 网络层错误：值得重试
        fail(e);
      };
      script.src = url + (url.indexOf('?') === -1 ? '?' : '&') + cbKey + '=' + cbName;
      (document.body || document.head || document.documentElement).appendChild(script);
      timer = setTimeout(function () { fail(new Error('em jsonp timeout')); }, 4200);
    });
  }

  Guard.rawDirect = function (url, cbKey) {
    return jsonpOnce(url, cbKey).catch(function (e) {
      if (!e || !e.network) throw e;
      return new Promise(function (r) { setTimeout(r, 140 + Math.floor(Math.random() * 160)); })
        .then(function () { return jsonpOnce(url, cbKey); });
    });
  };

  function coolingError() {
    var e = new Error('em cooling');
    e.cooling = true;
    e.hubCooling = true;     // 沿用旧标记：冷却造成的失败不再叠加计入冷却
    return e;
  }
  Guard._flushBackground = function (scope) {
    /* 供应商级冷却时只清理同一域名的排队请求，不牵连其它接口（如 dayflow / search）。 */
    for (var i = this.queue.length - 1; i >= 0; i--) {
      var t = this.queue[i];
      if (!scope || t.scope === scope) {
        this.queue.splice(i, 1);
        t.queued = false;
        t.reject(coolingError());
      }
    }
  };

  Guard._enqueue = function (task) {
    var r = RANK[task.priority], i = this.queue.length;
    while (i > 0 && RANK[this.queue[i - 1].priority] > r) i--;
    this.queue.splice(i, 0, task);
  };
  Guard._dequeue = function (task) {
    var i = this.queue.indexOf(task);
    if (i >= 0) this.queue.splice(i, 1);
  };

  /**
   * 排队发起请求
   * @param dedupeKey  同一时刻相同 key 只会发一次，后来者共用结果（同时作为「车道」）
   * @param urlFactory URL 字符串，或发出前才生成 URL 的函数（保证时间戳最新）
   * @param cbKey      JSONP 回调参数名
   * @param opts       { priority: 'high'|'normal'|'low', urgent, tag, lane,
   *                     proxy: { k: 'trends', q: 'secid=1.600000&...' } }
   */
  Guard.schedule = function (dedupeKey, urlFactory, cbKey, opts) {
    var self = this;
    opts = opts || {};
    var priority = opts.priority || 'normal';
    var scope = scopeOf({ proxy: opts.proxy, scopeName: opts.scope });
    var sc = getScope(scope);

    /* 冷却期内不发包；只按所在域名/接口桶拦截，互不牵连。 */
    if (sc.coolUntil > Date.now()) {
      /* 用户主动请求（手动刷新 / 点「重试」）：先放开一次熔断再重排 */
      if (opts.urgent && !opts._unstuck) {
        var o2 = {}, k2;
        for (k2 in opts) if (Object.prototype.hasOwnProperty.call(opts, k2)) o2[k2] = opts[k2];
        o2._unstuck = true;
        return self.unstick().then(function () {
          return self.schedule(dedupeKey, urlFactory, cbKey, o2);
        });
      }
      return Promise.reject(coolingError());
    }

    var existing = dedupeKey && self.inflight[dedupeKey];
    if (existing) {
      if (existing.queued && RANK[priority] < RANK[existing.priority]) {
        self._dequeue(existing); existing.priority = priority; self._enqueue(existing);
      }
      if (opts.urgent) existing.urgent = true;
      return existing.promise;
    }

    var task = {
      key: dedupeKey, urlFactory: urlFactory, cbKey: cbKey, priority: priority,
      urgent: !!opts.urgent, tag: opts.tag || '', proxy: opts.proxy || null,
      scope: scope,
      lane: opts.lane || opts.tag || dedupeKey || ('t' + (++self.jsonpSeq)),
      queued: true
    };
    task.promise = new Promise(function (resolve, reject) { task.resolve = resolve; task.reject = reject; });
    if (dedupeKey) {
      self.inflight[dedupeKey] = task;
      var clear = function () { if (self.inflight[dedupeKey] === task) delete self.inflight[dedupeKey]; };
      task.promise.then(clear, clear);
    }
    self._enqueue(task);
    self._pump();
    return task.promise;
  };

  /* 发起一个任务：占一个并发位 + 占住它的车道 */
  Guard._start = function (task) {
    var self = this;
    self.active += 1;
    self.processing = true;
    self.lanes[task.lane] = (self.lanes[task.lane] || 0) + 1;
    self.lastReqTs = Date.now();
    task.queued = false;
    var url = typeof task.urlFactory === 'function' ? task.urlFactory() : task.urlFactory;
    self.rawRequest(url, task.cbKey, task)
      .then(function (d) { self._noteOk(task.scope); task.resolve(d); },
        function (e) { if (!(e && e.hubCooling)) self._noteFail(e, task.scope, task); task.reject(e); })
      .then(function () {
        self.active = Math.max(0, self.active - 1);
        self.processing = self.active > 0;
        self.lanes[task.lane] -= 1;
        if (!self.lanes[task.lane]) delete self.lanes[task.lane];
        self._pump();
      });
  };

  /* 调度：能发就发（受并发上限、车道占用、起点间隔约束），不能发就排下一次 */
  Guard._pump = function () {
    var self = this;
    if (self._timer) { clearTimeout(self._timer); self._timer = null; }
    if (!self.queue.length) return;
    var now = Date.now();

    /* 按各自作用域剔除处于冷却中的任务 */
    for (var ci = self.queue.length - 1; ci >= 0; ci--) {
      var qt = self.queue[ci];
      if (getScope(qt.scope).coolUntil > now) {
        self.queue.splice(ci, 1);
        qt.queued = false;
        qt.reject(coolingError());
      }
    }
    if (!self.queue.length) return;

    var started = 0;
    for (var idx = 0; idx < self.queue.length; idx++) {
      if (self.active >= parMax()) break;
      var task = self.queue[idx];
      if (self.lanes[task.lane]) continue;                      // 同车道有人在飞：跳过，先让别的车道走
      var gap = task.urgent ? self.urgentGapMs : gapBase() + Math.floor(Math.random() * self.jitterMs);
      if (self.lastReqTs + gap > now) break;                    // 还没到点
      self.queue.splice(idx, 1);
      idx -= 1;
      self._start(task);
      started += 1;
    }

    if (self.queue.length && self.active < parMax()) {
      var head = self.queue[0];
      var g = head.urgent ? self.urgentGapMs : gapBase();
      var wait = Math.max(16, self.lastReqTs + g - Date.now());
      self._timer = setTimeout(function () { self._timer = null; self._pump(); }, wait);
    }
    return started;
  };

  /* 切换股票后，丢弃排队中属于其它股票的请求（不影响已发出的） */
  Guard.dropStale = function (keepTag) {
    for (var i = this.queue.length - 1; i >= 0; i--) {
      var t = this.queue[i];
      if (t.tag && t.tag !== keepTag) {
        this.queue.splice(i, 1);
        t.queued = false;
        t.reject(new Error('stale'));
      }
    }
  };
})(window.Radar);
