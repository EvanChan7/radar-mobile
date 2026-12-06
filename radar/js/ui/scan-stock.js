/* ============================================================
   ui/scan-stock.js · 添加股票搜索框右侧「识图」
   识别引擎与提取策略参考 BackTrack，UI 完全按本项目设计规范重做。
   流程：选图 → 数字 OCR → 提取 6 位代码 → 名称核对 → 勾选批量入当前分组。
   ============================================================ */
(function (R) {
  'use strict';
  var LIB_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  var MAX_SIDE = 2400, MIN_SIDE = 1800, MAX_ROWS = 20, BUSY_LIMIT = 75000;
  var STOCK_RE = /^(?:60[013]\d{3}|605\d{3}|688\d{3}|689\d{3}|000\d{3}|001\d{3}|002\d{3}|003\d{3}|300\d{3}|301\d{3}|43\d{4}|83\d{4}|87\d{4}|92\d{4})$/;
  var FUND_RE = /^(?:5[1268]\d{4}|15[0-3]\d{4})$/;

  var backdrop, sheet, input, file, btn, listEl, statusEl, subEl, confirmBtn, retryBtn;
  var worker = null, libPromise = null, rows = [], busy = false, resolving = false;
  var pickSeq = 0, handledSeq = 0, pendingPick = null, settleTimer = null, settleTries = 0, lastEmptyToast = 0;

  function $(id) { return R.$(id); }
  function toast(msg, ms) { if (R.Toast) R.Toast.show(msg, ms || 2600); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* —— OCR 引擎 —— */
  function ensureLib() {
    if (window.Tesseract) return Promise.resolve();
    if (libPromise) return libPromise;
    libPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = LIB_URL; s.async = true;
      s.onload = function () { window.Tesseract ? resolve() : reject(new Error('识别引擎加载失败')); };
      s.onerror = function () { reject(new Error('识别引擎加载失败，请检查网络')); };
      document.head.appendChild(s);
    }).catch(function (e) { libPromise = null; throw e; });
    return libPromise;
  }

  function ensureWorker(onProgress) {
    if (worker) return Promise.resolve(worker);
    return ensureLib().then(function () {
      return window.Tesseract.createWorker('eng', 1, {
        logger: function (m) {
          if (!onProgress || !m) return;
          if (m.status === 'recognizing text') onProgress('正在识别文字 ' + Math.round((m.progress || 0) * 100) + '%');
          else if (m.status === 'loading language traineddata') onProgress('正在下载识别模型（首次约 5 MB）');
          else if (m.status === 'loading tesseract core') onProgress('正在加载识别引擎');
        }
      });
    }).then(function (instance) {
      return instance.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: '11'
      }).then(function () { worker = instance; return worker; });
    });
  }

  /* —— 图片预处理 —— */
  function loadImage(f) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(f), img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('这张图片打不开')); };
      img.src = url;
    });
  }

  function planScale(w, h) {
    var longest = Math.max(w, h);
    if (longest > MAX_SIDE) return MAX_SIDE / longest;
    if (longest < MIN_SIDE) return Math.min(2.5, MIN_SIDE / longest);
    return 1;
  }

  function toCanvas(img, mode) {
    var scale = planScale(img.naturalWidth, img.naturalHeight);
    var cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * scale));
    cv.height = Math.max(1, Math.round(img.naturalHeight * scale));
    var ctx = cv.getContext('2d');
    if (!ctx) throw new Error('图片太大，设备内存不够');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if ('filter' in ctx) {
      ctx.filter = 'grayscale(1) contrast(1.3)';
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      ctx.filter = 'none';
    } else {
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      grayContrast(ctx, cv.width, cv.height);
    }
    if (mode === 'binary') binarize(ctx, cv.width, cv.height);
    return cv;
  }

  function grayContrast(ctx, w, h) {
    var image = ctx.getImageData(0, 0, w, h), d = image.data;
    for (var i = 0; i < d.length; i += 4) {
      var g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      g = Math.max(0, Math.min(255, (g - 128) * 1.3 + 128));
      d[i] = d[i + 1] = d[i + 2] = g;
    }
    ctx.putImageData(image, 0, 0);
  }

  function binarize(ctx, w, h) {
    var image = ctx.getImageData(0, 0, w, h), d = image.data;
    var hist = new Float64Array(256), total = w * h, i;
    for (i = 0; i < d.length; i += 4) {
      hist[(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0]++;
    }
    var sum = 0, t;
    for (t = 0; t < 256; t++) sum += t * hist[t];
    var sumB = 0, weightB = 0, best = 0, threshold = 128;
    for (t = 0; t < 256; t++) {
      weightB += hist[t];
      if (!weightB) continue;
      var weightF = total - weightB;
      if (!weightF) break;
      sumB += t * hist[t];
      var between = weightB * weightF * Math.pow(sumB / weightB - (sum - sumB) / weightF, 2);
      if (between > best) { best = between; threshold = t; }
    }
    var dark = 0;
    for (t = 0; t < 60; t++) dark += hist[t];
    var darkBg = dark > total * 0.3;
    for (i = 0; i < d.length; i += 4) {
      var lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      var ink = darkBg ? lum > threshold : lum < threshold;
      d[i] = d[i + 1] = d[i + 2] = ink ? 0 : 255;
      d[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }

  /* —— 代码提取 —— */
  function isCode(code) { return STOCK_RE.test(code) || FUND_RE.test(code); }

  function firstCodeIn(run) {
    if (!run || run.length < 6) return null;
    for (var i = 0; i + 6 <= run.length; i++) {
      var code = run.slice(i, i + 6);
      if (isCode(code)) return code;
    }
    return null;
  }

  function extractCodes(text) {
    var out = [], seen = {};
    String(text || '').split(/[^\d]+/).forEach(function (run) {
      var code = firstCodeIn(run);
      if (!code || seen[code]) return;
      seen[code] = 1; out.push(code);
    });
    return out;
  }

  function wordsOf(data) {
    if (!data) return [];
    if (Array.isArray(data.words) && data.words.length) {
      return data.words.map(function (w) {
        return { text: w.text || '', left: w.bbox ? w.bbox.x0 : 0, top: w.bbox ? w.bbox.y0 : 0 };
      });
    }
    if (typeof data.tsv === 'string') {
      var out = [];
      data.tsv.split('\n').forEach(function (line) {
        var c = line.split('\t');
        if (c.length < 12 || c[0] !== '5') return;
        out.push({ text: c[11] || '', left: Number(c[6]) || 0, top: Number(c[7]) || 0 });
      });
      return out;
    }
    return [];
  }

  function pruneOutliers(items, width) {
    if (items.length < 3) return items;
    var tol = Math.max(18, width * 0.015), groups = [];
    items.forEach(function (it) {
      for (var i = 0; i < groups.length; i++) {
        if (Math.abs(it.left - groups[i].left) <= tol) { groups[i].members.push(it); return; }
      }
      groups.push({ left: it.left, members: [it] });
    });
    var kept = groups.filter(function (g) { return g.members.length >= 2; });
    if (!kept.length || kept.length === groups.length) return items;
    var out = [];
    kept.forEach(function (g) { out = out.concat(g.members); });
    return out;
  }

  function collectCodes(data, canvasWidth) {
    var items = [];
    wordsOf(data).forEach(function (w) {
      var code = firstCodeIn(String(w.text || '').replace(/[^\d]/g, ''));
      if (code) items.push({ code: code, left: w.left, top: w.top });
    });
    if (!items.length) return extractCodes(data && data.text);
    items = pruneOutliers(items, canvasWidth || 0);
    items.sort(function (a, b) { return a.top - b.top || a.left - b.left; });
    var seen = {}, out = [];
    items.forEach(function (it) {
      if (seen[it.code]) return;
      seen[it.code] = 1; out.push(it.code);
    });
    return out;
  }

  /* —— 结果面板 —— */
  function setStatus(text, error) {
    if (!statusEl) return;
    R.setText(statusEl, text || '');
    statusEl.hidden = !text;
    R.setClass(statusEl, 'scan-status' + (error ? ' is-error' : ''));
  }

  function openSheet() {
    if (!backdrop) return;
    backdrop.hidden = false;
  }

  function closeSheet() {
    if (backdrop) backdrop.hidden = true;
  }

  function inCurGroup(code) {
    var list = R.App && R.App.groupStocks ? R.App.groupStocks() : [];
    return list.some(function (s) { return s.code === code; });
  }

  function updateConfirm() {
    if (!confirmBtn) return;
    var picked = rows.filter(function (r) { return r.checked && r.name && !r.dup; }).length;
    var usable = rows.filter(function (r) { return r.name && !r.dup; }).length;
    confirmBtn.disabled = !picked;
    if (resolving && !picked) R.setText(confirmBtn, '正在核对名称…');
    else if (picked) R.setText(confirmBtn, '添加 ' + picked + ' 只');
    else if (!rows.length) R.setText(confirmBtn, '没有可添加的标的');
    else if (!usable) R.setText(confirmBtn, '这些都已在本组');
    else R.setText(confirmBtn, '请选择要添加的标的');
  }

  function renderList() {
    if (!listEl) return;
    if (!rows.length) {
      listEl.innerHTML = '<div class="scan-empty">没有从这张图里认出股票代码。<br>换一张更清晰的截图再试，也可以直接手动输入。</div>';
      updateConfirm();
      return;
    }
    listEl.innerHTML = rows.map(function (r, i) {
      var disabled = !!(r.dup || (!r.loading && !r.name));
      var label = r.loading ? '核对中…' : (r.name || '未找到');
      var tag = r.dup ? '已在组内' : (r.loading ? '' : (r.name ? (r.verified ? '' : '未校验') : '未找到'));
      var tagCls = (!r.loading && !r.name) ? 'scan-tag is-warn' : 'scan-tag';
      return '<label class="scan-row' + (disabled ? ' is-disabled' : '') + '">' +
        '<input type="checkbox" class="scan-check" data-index="' + i + '"' +
          (r.checked && !disabled ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
        '<span class="scan-box">✓</span>' +
        '<span class="scan-main"><span class="scan-name">' + esc(label) + '</span>' +
          '<span class="scan-code num">' + esc(r.code) + '</span></span>' +
        (tag ? '<span class="' + tagCls + '">' + tag + '</span>' : '') +
      '</label>';
    }).join('');
    updateConfirm();
  }

  function reset() {
    rows = []; resolving = false;
    R.setText(subEl, '正在读取截图…');
    if (listEl) listEl.innerHTML = '';
    R.setText(confirmBtn, '识别中…');
    if (confirmBtn) confirmBtn.disabled = true;
    setStatus('');
  }

  function resolveCode(code) {
    if (!R.Api || !R.Api.search) return Promise.resolve(null);
    return R.Api.search(code).then(function (res) {
      var list = (res && res.QuotationCodeTable && res.QuotationCodeTable.Data) || [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it || String(it.Code) !== code) continue;
        var cls = it.Classify, mkt = String(it.MktNum);
        if ((cls !== 'AStock' && cls !== 'Fund') || (mkt !== '0' && mkt !== '1')) continue;
        return { name: String(it.Name || code), market: mkt === '1' ? 1 : 0, kind: cls === 'Fund' ? 'etf' : '' };
      }
      return null;
    }).catch(function () { return null; });
  }

  function failHard(message) {
    setStatus(message, true);
    rows = [];
    if (listEl) {
      listEl.innerHTML = '<div class="scan-empty">这次没有识别成功。首次使用需要联网下载识别模型；<br>也可以先手动输入一两只。</div>';
    }
    R.setText(confirmBtn, '重试');
    if (confirmBtn) confirmBtn.disabled = true;
    resolving = false;
  }

  function recognize(f) {
    if (busy) { toast('上一张还在识别，请稍等'); return; }
    busy = true;
    reset();
    try { openSheet(); }
    catch (e) {
      busy = false;
      toast('识别面板打不开');
      return;
    }

    var settled = false;
    var limit = setTimeout(function () {
      if (settled) return;
      settled = true; busy = false;
      failHard('识别超时了。可能是网络太慢，或这个浏览器不支持本地识别 —— 换 Safari / Chrome 再试。');
    }, BUSY_LIMIT);

    function finish() {
      if (settled) return;
      settled = true; clearTimeout(limit); busy = false;
    }

    loadImage(f).then(function (loaded) {
      return ensureWorker(setStatus).then(function (instance) {
        setStatus('正在识别文字…');
        var gray = toCanvas(loaded.img, 'gray');
        return instance.recognize(gray, {}, { text: true, tsv: true })
          .then(function (result) {
            var codes = collectCodes(result.data, gray.width);
            if (codes.length) return codes;
            setStatus('换一种方式再认一次…');
            var binary = toCanvas(loaded.img, 'binary');
            return instance.recognize(binary, {}, { text: true, tsv: true })
              .then(function (second) { return collectCodes(second.data, binary.width); });
          })
          .then(function (codes) { URL.revokeObjectURL(loaded.url); return codes; });
      });
    }).then(function (codes) {
      var truncated = codes.length > MAX_ROWS;
      codes = codes.slice(0, MAX_ROWS);
      R.setText(subEl, codes.length
        ? '认出 ' + codes.length + ' 只' + (truncated ? '（最多处理 ' + MAX_ROWS + ' 只）' : '') + ' · 正在补全名称'
        : '没认出代码');
      if (!codes.length) { rows = []; renderList(); setStatus(''); return; }

      rows = codes.map(function (code) {
        return { code: code, name: '', verified: false, loading: true, dup: inCurGroup(code), checked: true };
      });
      resolving = true;
      renderList();
      setStatus('正在核对股票名称…');

      return rows.reduce(function (chain, row) {
        return chain.then(function () {
          return resolveCode(row.code).then(function (info) {
            if (info) {
              row.name = info.name; row.market = info.market; row.kind = info.kind;
              row.verified = true; row.dup = inCurGroup(row.code);
            } else {
              row.name = ''; row.checked = false;
            }
            row.loading = false;
            renderList();
          });
        });
      }, Promise.resolve()).then(function () {
        resolving = false;
        updateConfirm();
        setStatus('');
      });
    }).catch(function (e) {
      failHard(e && e.message ? e.message : '识别失败，请重试');
    }).then(finish);
  }

  function confirmAdd() {
    var picked = rows.filter(function (r) { return r.checked && r.name && !r.dup; });
    if (!picked.length) { toast('先勾选要添加的标的'); return; }
    var res = R.App.addStocks(picked.map(function (r) {
      return { code: r.code, name: r.name, market: r.market, kind: r.kind };
    }));
    closeSheet();
    if (R.Watchlist && R.Watchlist.closeSearch) R.Watchlist.closeSearch();
    if (!res || !res.added || !res.added.length) toast('这些股票已在当前分组');
  }

  /* —— iOS 选图兜底 —— */
  function armWatchdog() {
    clearTimeout(settleTimer);
    settleTries = 0;
    settleTimer = setTimeout(checkPendingPick, 700);
  }

  function checkPendingPick() {
    if (!file || !pendingPick) return;
    var f = file.files && file.files[0];
    if (f) { handlePicked(f, pendingPick.seq); return; }
    if (settleTries < 4) {
      settleTries += 1;
      settleTimer = setTimeout(checkPendingPick, 400);
      return;
    }
    settleTries = 0; pendingPick = null;
    if (Date.now() - lastEmptyToast > 6000) {
      lastEmptyToast = Date.now();
      toast('没有选到图片');
    }
  }

  function handlePicked(f, seq) {
    if (!f) return;
    if (seq && seq === handledSeq) return;
    if (seq) handledSeq = seq;
    pendingPick = null;
    clearTimeout(settleTimer);
    recognize(f);
  }

  function stampPick() {
    if (!file) return;
    var seq = ++pickSeq;
    pendingPick = { seq: seq, at: Date.now() };
    file.dataset.seq = String(seq);
    if (file.value) file.value = '';
    armWatchdog();
  }

  function pick() {
    if (!file) return;
    if (busy) { toast('上一张还在识别，请稍等'); return; }
    stampPick();
    file.click();
  }

  function init() {
    backdrop = $('scanSheetBackdrop'); sheet = $('scanSheet'); input = $('addStockInput');
    file = $('scanFile'); btn = $('scanBtn'); listEl = $('scanList'); statusEl = $('scanStatus');
    subEl = $('scanSheetSub'); confirmBtn = $('scanConfirmBtn'); retryBtn = $('scanRetryBtn');
    if (!backdrop || !file || !btn) return;

    btn.addEventListener('click', function (e) { e.stopPropagation(); pick(); });
    file.addEventListener('click', function () {
      if (!pendingPick || Date.now() - pendingPick.at >= 300) stampPick();
    });
    function onPicked(e) {
      var f = e.target.files && e.target.files[0];
      if (f) handlePicked(f, Number(e.target.dataset.seq) || 0);
    }
    file.addEventListener('change', onPicked);
    file.addEventListener('input', onPicked);
    window.addEventListener('focus', function () { if (pendingPick) armWatchdog(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && pendingPick) armWatchdog(); });
    window.addEventListener('pageshow', function () { if (pendingPick) armWatchdog(); });

    $('scanCloseBtn').addEventListener('click', closeSheet);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeSheet(); });
    retryBtn.addEventListener('click', function () { closeSheet(); pick(); });
    confirmBtn.addEventListener('click', confirmAdd);
    listEl.addEventListener('change', function (e) {
      var box = e.target.closest('.scan-check');
      if (!box) return;
      var row = rows[Number(box.dataset.index)];
      if (row) row.checked = box.checked;
      updateConfirm();
    });
    sheet.addEventListener('keydown', function (e) { R.trapTab(sheet, e); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
  }

  R.ScanStock = { init: init, close: closeSheet, extractCodes: extractCodes, collectCodes: collectCodes, isCode: isCode };
})(window.Radar);
