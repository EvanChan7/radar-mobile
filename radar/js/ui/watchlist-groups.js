/* ============================================================
   ui/watchlist-groups.js · 观察池分组下拉
   触发按钮显示当前分组名；面板里可以切组、重命名、删除，底部「新建分组」。
   状态改动全部交给 App.addGroup / renameGroup / removeGroup / switchGroup，
   这里只管 DOM 与交互，不直接改 state 结构。
   ============================================================ */
(function (R) {
  'use strict';
  var S = R.state, $ = R.$;
  var C = R.Config;

  var root, btn, nameEl, menu;
  var open = false;
  var sig = '';            // 面板内容签名：没变就不重建，避免每轮心跳的重绘打断输入
  var edit = null;         // 行内编辑中：{ kind:'rename'|'create', id }
  var confirmId = '';      // 删除确认中的分组 id（和 edit 分开，两者互斥但语义不同）
  var focusInput = false;  // 刚进入编辑态：重建后把焦点放到输入框
  var lastClose = 0;       // 刚关闭的时间戳：防止「新建分组」关面板那一下又被触发按钮打开

  function groups() { return S.groups || []; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* 只数统一问 App：分组里的票可能不在 S.stocks 里（例如将来接别的数据源派生），
     在这里自己数会数成 0。 */
  function countIn(id) {
    if (R.App && R.App.countIn) return R.App.countIn(id);
    var n = 0;
    for (var i = 0; i < S.stocks.length; i++) if (S.stocks[i].group === id) n += 1;
    return n;
  }
  function groupOf(id) {
    var list = groups();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* —— 面板 HTML —— */
  function rowHtml(g) {
    if (edit && edit.kind === 'rename' && edit.id === g.id) {
      return '<div class="wl-grp" data-gid="' + esc(g.id) + '">' +
        '<input class="wl-grp-input" type="text" maxlength="' + C.GROUP_NAME_MAX + '" ' +
        'value="' + esc(g.name) + '" aria-label="分组名称">' +
      '</div>';
    }
    var n = countIn(g.id);
    var on = g.id === S.activeGroupId;
    /* 系统固定分组（自选）不显示删除按钮：留一个点了报错的 × 不如不给。
       用户自建分组在只剩一个时同样不显示 —— 分组至少要留一个。
       但**空位必须留着**（.is-ph 占位），否则固定分组的按钮区比自建分组窄一档，
       右边那一列只数就会跟着左右错位 —— 用户实测截图里 9 和 6 差了小半个字。 */
    var del = (!g.fixed && groups().length > 1)
      ? '<button class="wl-grp-ico" type="button" data-act="remove" title="删除分组（含组内股票）" aria-label="删除「' + esc(g.name) + '」">' +
          '<svg class="ic" aria-hidden="true"><use href="#i-xmark"/></svg></button>'
      : '<span class="wl-grp-ico is-ph" aria-hidden="true"></span>';
    /* 固定组连名字也不能改：改个名只会让人对不上。
       铅笔同样用占位 span 顶住 —— 少一个图标，右侧「只数」会往右跳半格。
       移动端没有「模拟盘」分组了（那是 PC 端的账本派生组），所以这里不再判 g.paper。 */
    var ren = !g.fixed
      ? '<button class="wl-grp-ico" type="button" data-act="rename" title="重命名" aria-label="重命名「' + esc(g.name) + '」">' +
          '<svg class="ic" aria-hidden="true"><use href="#i-pencil"/></svg></button>'
      : '<span class="wl-grp-ico is-ph" aria-hidden="true"></span>';
    /* 提示要分清两种固定组：「自选」是出厂自带的系统分组；
       「持仓」不是系统组，只是被钉成只读的用户名单（store.js normalizeGroups）。
       都写成「系统分组」会让用户以为持仓也是出厂自带、删不掉是 bug。
       只读的是**分组本身**，组里的股票照样能加能删 —— 文案里得说清楚。 */
    var tip = !g.fixed ? ''
      : (/持仓/.test(g.name) ? '持仓名单：分组不可删除 / 改名，组内股票照常增删'
        : '系统分组，名称不可修改、也不可删除');
    return '<div class="wl-grp' + (on ? ' active' : '') + (g.fixed ? ' is-fixed' : '') +
      '" data-gid="' + esc(g.id) + '"' +
      (tip ? ' title="' + esc(tip) + '"' : '') + '>' +
      '<button class="wl-grp-pick" type="button" role="radio" aria-checked="' + (on ? 'true' : 'false') + '">' +
        '<span class="wl-grp-check" aria-hidden="true"><svg class="ic"><use href="#i-check"/></svg></span>' +
        '<span class="wl-grp-name">' + esc(g.name) + '</span>' +
        /* 只数 0 也要显示（2026-12-07 用户要求）：以前 0 只时整块不渲染，
           固定组（自选）那一行的右侧就比别的组空一档，看着像少了东西。
           数字恒存在，所有行的只数右边界就永远在同一条竖线上。 */
        '<span class="wl-grp-n num">' + n + '</span>' +
      '</button>' +
      ren +
      del +
    '</div>';
  }

  function confirmHtml(g) {
    var n = countIn(g.id);
    /* 删组 = 连票一起删，所以这里必须把只数说清楚，不能只说「删除后不可恢复」 */
    var sub = n
      ? '组内 ' + n + ' 只股票会一并删除，其他分组不受影响'
      : '删除后不可恢复';
    return '<div class="wl-grp-confirm" data-gid="' + esc(g.id) + '">' +
      '<p class="wl-grp-ctitle">删除「' + esc(g.name) + '」？</p>' +
      '<p class="wl-grp-csub">' + sub + '</p>' +
      '<div class="wl-grp-cbtns">' +
        '<button class="wl-mini" type="button" data-act="del-cancel">取消</button>' +
        '<button class="wl-mini danger" type="button" data-act="del-ok">删除</button>' +
      '</div>' +
    '</div>';
  }

  /* 底部：只有「新建分组」。
     2026-11 第八版（用户要求）：删掉了分割线 + 那行「已存浏览器 · 6 组 / 32 只」小字。
     存档状态本来只是给用户看的说明，但它挤在菜单最底下、字号又小，读起来像
     「系统提示」而不是分组操作的一部分；菜单里只该留能点的东西。 */
  function footHtml() {
    if (edit && edit.kind === 'create') {
      return '<div class="wl-grp wl-grp-edit">' +
        '<input class="wl-grp-input" type="text" maxlength="' + C.GROUP_NAME_MAX + '" ' +
        'placeholder="新分组名称" aria-label="新分组名称">' +
      '</div>';
    }
    return '<button class="wl-grp-new" type="button" data-act="new">' +
      '<svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>新建分组</button>';
  }

  function build() {
    var html = '';
    var pending = null;
    groups().forEach(function (g) {
      if (confirmId && g.id === confirmId) { pending = g; return; }
      html += rowHtml(g);
    });
    /* 确认条放最后：它比普通行高，压在列表中间会把整张面板顶来顶去 */
    html += pending ? confirmHtml(pending) : footHtml();
    menu.innerHTML = html;

    if (focusInput) {
      focusInput = false;
      var inp = menu.querySelector('.wl-grp-input');
      if (inp) {
        inp.focus();
        if (edit && edit.kind === 'rename') inp.select();
      }
    }
  }

  function rebuild() { sig = ''; build(); }

  /* —— 开关 —— */
  function setOpen(on) {
    on = !!on;
    if (on === open) return;
    open = on;
    menu.hidden = !open;
    root.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      focusInput = false;
      rebuild();
      var cur = menu.querySelector('.wl-grp.active .wl-grp-pick') || menu.querySelector('.wl-grp-pick');
      if (cur) cur.focus();
    } else {
      lastClose = Date.now();
    }
  }

  /* —— 编辑 —— */
  function flushEdit() {
    if (!edit) return true;
    var inp = menu.querySelector('.wl-grp-input');
    var v = inp ? inp.value : '';
    if (edit.kind === 'rename') return commitRename(v);
    return commitCreate(v);
  }

  function commitRename(value) {
    if (!edit || edit.kind !== 'rename') return true;
    var id = edit.id;
    edit = null;
    var ok = R.App.renameGroup(id, value);
    rebuild();
    var pick = menu.querySelector('.wl-grp.active .wl-grp-pick');
    if (pick && !ok) pick.focus();
    return ok;
  }

  function commitCreate(value) {
    if (!edit || edit.kind !== 'create') return true;
    edit = null;
    if (!String(value || '').trim()) { rebuild(); return false; }   // 空名字就是取消，不建「分组 N」
    var g = R.App.addGroup(value);
    rebuild();
    if (!g) return false;
    /* 建好就进这个组，并把光标放进搜索框：下一步本来就是加股票 */
    setOpen(false);
    var input = $('addStockInput');
    if (input) input.focus();
    return true;
  }

  function cancelEdit() {
    edit = null;
    rebuild();
    var pick = menu.querySelector('.wl-grp.active .wl-grp-pick');
    if (pick) pick.focus();
  }

  /* —— 交互 —— */
  function onMenuClick(e) {
    var actEl = e.target.closest && e.target.closest('[data-act]');
    var rowEl = e.target.closest && e.target.closest('.wl-grp, .wl-grp-confirm');

    if (actEl) {
      var act = actEl.getAttribute('data-act');
      var gid = rowEl ? rowEl.getAttribute('data-gid') : '';
      if (act === 'new') { edit = { kind: 'create', id: '' }; focusInput = true; rebuild(); return; }
      if (act === 'rename') {
        /* 固定分组的铅笔已经不给；万一 DOM 被改过（或旧缓存），这里再兜一层 */
        var rg = groupOf(gid);
        if (rg && rg.fixed) return;
        edit = { kind: 'rename', id: gid }; focusInput = true; rebuild(); return;
      }
      if (act === 'remove') { confirmId = gid; rebuild(); return; }
      if (act === 'del-cancel') { confirmId = ''; rebuild(); return; }
      if (act === 'del-ok') {
        confirmId = '';
        R.App.removeGroup(gid);
        rebuild();
        return;
      }
      return;
    }

    var pick = e.target.closest && e.target.closest('.wl-grp-pick');
    if (pick && rowEl && !confirmId) {
      var target = rowEl.getAttribute('data-gid');
      if (target !== S.activeGroupId) R.App.switchGroup(target);
      setOpen(false);
      btn.focus();
    }
  }

  function onMenuKey(e) {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    if (R.isComposing(e)) return;          // 输入法选字的回车不算提交（Safari 会把拼音当名字存下来）
    var inp = e.target;
    if (!inp || !inp.classList || !inp.classList.contains('wl-grp-input')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { cancelEdit(); return; }
    flushEdit();
  }

  function onDocDown(e) {
    if (!open) return;
    var inside = root.contains(e.target);
    if (!inside) {
      flushEdit();          // 点到别处：先落盘再关，不丢用户刚敲的名字
      setOpen(false);
      return;
    }
    /* 面板内点了别的行：先把编辑落盘。重建会换掉被点的节点，这一下点击会落空，
       所以先记下点的是哪个按钮，重建后在新节点上补发一次 —— 不用点两下 */
    if (edit && e.target !== menu.querySelector('.wl-grp-input')) {
      var rowEl = e.target.closest && e.target.closest('.wl-grp, .wl-grp-confirm');
      var actEl = e.target.closest && e.target.closest('[data-act]');
      var pickEl = e.target.closest && e.target.closest('.wl-grp-pick');
      var gid = rowEl ? rowEl.getAttribute('data-gid') : '';
      var act = actEl ? actEl.getAttribute('data-act') : '';
      flushEdit();
      setTimeout(function () {
        var q = act
          ? (gid ? '[data-gid="' + gid + '"] [data-act="' + act + '"]' : '[data-act="' + act + '"]')
          : (pickEl && gid ? '[data-gid="' + gid + '"] .wl-grp-pick' : '');
        var node = q ? menu.querySelector(q) : null;
        if (node) node.click();
      }, 0);
    }
  }

  function onDocKey(e) {
    if (!open || e.key !== 'Escape') return;
    if (confirmId) { confirmId = ''; rebuild(); return; }
    setOpen(false);
    btn.focus();
  }

  function render() {
    var g = R.App.activeGroup ? R.App.activeGroup() : null;
    var name = g ? g.name : C.DEFAULT_GROUP_NAME;
    R.setText(nameEl, name);
    if (R.Overview && R.Overview.syncGlider) R.Overview.syncGlider();
    if (btn.title !== name) btn.title = name;
    R.setAttr(btn, 'aria-label', '当前分组「' + name + '」，点击切换或管理分组');
    if (!open) return;
    var s = groups().map(function (x) { return x.id + ':' + x.name + ':' + countIn(x.id); }).join('|') +
            '#' + S.activeGroupId + '#' + (edit ? edit.kind + ':' + (edit.id || '') : '') + '#' + confirmId;
    if (s === sig) return;
    sig = s;
    build();
  }

  function init() {
    root = $('wlGroup');
    btn = $('wlGroupBtn');
    nameEl = $('wlGroupName');
    menu = $('wlGroupMenu');
    if (!root || !btn || !menu) return;

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (R.Overview && R.Overview.isListTab && !R.Overview.isListTab()) {
        R.Overview.switchTab('list');
        return;
      }
      if (Date.now() - lastClose < 350) return;   // 刚被「新建分组」关掉，这一下不要又打开
      setOpen(!open);
    });
    menu.addEventListener('click', onMenuClick);
    menu.addEventListener('keydown', onMenuKey);
    /* pointerdown 而不是 click：点页面别处时面板立刻收起，不用等 mouseup */
    document.addEventListener('pointerdown', onDocDown, true);
    document.addEventListener('keydown', onDocKey);
  }

  R.WatchGroups = {
    init: init, render: render,
    close: function () { edit = null; confirmId = ''; setOpen(false); }
  };
})(window.Radar);
