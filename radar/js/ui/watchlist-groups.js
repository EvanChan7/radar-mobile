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
  var pendingImport = null;// 已选好文件、等用户确认覆盖：{ raw, peek }
  var exportNotice = null; // 非安全上下文导出后的提示块：{ name, kb, downloaded }
  var importPick = false;  // 点过「导入」：先让用户选「从文件」还是「粘贴文本」
  var pasteMode = false;   // 粘贴备份文本的输入块
  var fileInput = null;    // 隐式 <input type=file>，只建一次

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

  /* 底部：「新建分组」+ 备份两枚（导出 / 导入）。
     2026-11 第八版（用户要求）：删掉了分割线 + 那行「已存浏览器 · 6 组 / 32 只」小字。
     存档状态本来只是给用户看的说明，但它挤在菜单最底下、字号又小，读起来像
     「系统提示」而不是分组操作的一部分；菜单里只该留能点的东西。

     2026-12-07（用户要求）：加导出 / 导入。起因是「删掉主屏图标重装，数据全没了」——
     数据只活在 localStorage 里，浏览器清一下就无处可寻，光修缓存逻辑解决不了这件事。
     两枚按钮沿用确认条里的 .wl-mini（不引入第三种按钮样式），中性色排后，
     「新建分组」仍是这一屏唯一的蓝色主动作。 */
  function footHtml() {
    if (edit && edit.kind === 'create') {
      return '<div class="wl-grp wl-grp-edit">' +
        '<input class="wl-grp-input" type="text" maxlength="' + C.GROUP_NAME_MAX + '" ' +
        'placeholder="新分组名称" aria-label="新分组名称">' +
      '</div>';
    }
    return '<button class="wl-grp-new" type="button" data-act="new">' +
      '<svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>新建分组</button>' +
      '<div class="wl-grp-bak">' +
        '<button class="wl-mini" type="button" data-act="export">导出</button>' +
        '<button class="wl-mini" type="button" data-act="import">导入</button>' +
      '</div>';
  }

  /* 导入前的确认条：覆盖是不可逆的（会把当前池子整个换掉），
     所以先把「文件里有什么 / 会盖掉多少」摆出来，用户看清楚再按。
     不写「确定/取消」这种没信息的文案。 */
  function ymdHm(ts) {
    var d = new Date(+ts || 0);
    if (!ts || isNaN(d.getTime())) return '';
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function importConfirmHtml() {
    var d = (pendingImport && pendingImport.peek) || {};
    var when = ymdHm(d.ts);
    /* 每句独立成段：260px 宽的块里，长句会把日期、括号这类不该断开的东西拆到两行
       （实测「12月6」/「日 11:53」被断成两行）。短句各自折行才不会出这种孤字。 */
    return '<div class="wl-grp-confirm">' +
      '<p class="wl-grp-ctitle">导入这份备份？</p>' +
      '<p class="wl-grp-csub">' + (d.groups || 0) + ' 个分组 · ' + (d.stocks || 0) + ' 只股票' +
        (d.notes ? ' · ' + d.notes + ' 条备注' : '') + '</p>' +
      (when ? '<p class="wl-grp-csub">备份于 ' + when + '</p>' : '') +
      '<p class="wl-grp-csub">当前 ' + groups().length + ' 个分组 · ' + (S.stocks || []).length + ' 只股票会被整份替换。</p>' +
      (d.hasPrefs ? '<p class="wl-grp-csub">排序与副图设置一并恢复。</p>' : '') +
      '<div class="wl-grp-cbtns">' +
        '<button class="wl-mini" type="button" data-act="imp-cancel">取消</button>' +
        '<button class="wl-mini primary" type="button" data-act="imp-ok">覆盖导入</button>' +
      '</div>' +
    '</div>';
  }

  function build() {
    var html = '';
    var pending = null;
    groups().forEach(function (g) {
      if (confirmId && g.id === confirmId) { pending = g; return; }
      html += rowHtml(g);
    });
    /* 确认条放最后：它比普通行高，压在列表中间会把整张面板顶来顶去。
       删组确认优先于导入确认（两者不会同时存在，但真撞上了先让删除那一步走完）。 */
    html += pending ? confirmHtml(pending)
      : (pendingImport ? importConfirmHtml()
        : (pasteMode ? pasteHtml()
          : (importPick ? importPickHtml()
            : (exportNotice ? exportNoticeHtml() : footHtml()))));
    var action = !!(pending || pendingImport || pasteMode || importPick || exportNotice);
    menu.classList.toggle('is-action', action);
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
      /* 关面板等于放弃这些「进行中」的动作，别让它们留到下次打开：
         用户关掉菜单又打开，看到一条莫名其妙的「导入这份备份？」会以为点错了。 */
      pendingImport = null;
      exportNotice = null;
      importPick = false;
      pasteMode = false;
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
  /* —— 备份：导出 / 导入 ——
     2026-12-07 用户提出的真实场景：删掉桌面图标重装，数据全没了，
     而数据只活在 localStorage 里。分组面板是用户唯一「管理我的数据」的地方，
     导出/导入放在这里最容易被想起来。

     落地方式按环境挑，iPhone 上这几种能力的可用性差别很大：
       ① Web Share（有文件分享）——最稳，能「存储到文件」放进 iCloud/文件 App；
          只有安全上下文（https / localhost）才有，局域网 http 打开时不存在。
       ② <a download>——桌面浏览器、以及 iOS 14+ 的 Safari 都行；
          但 iOS 主屏应用（standalone）里可能被吞掉，且**无法探测**是否成功。
       ③ 复制文本——execCommand('copy') 在非安全上下文里也能用，
          是 http 环境下的兜底：复制走，存备忘录，回来粘贴/导入。
     所以非安全上下文导出后会多给一个「复制文本」的出口，不假设下载一定成。 */
  function fileStamp() {
    var d = new Date(), p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  function backupText() {
    try { return R.Store.exportBackup() || ''; } catch (e) { return ''; }
  }

  function doExport() {
    var txt = backupText();
    if (!txt) { R.Toast.show('导出失败：读不到当前数据', 3000); return; }
    var name = '盘口雷达备份-' + fileStamp() + '.json';
    var n = (S.stocks || []).length, g = groups().length;

    /* ① 分享面板 */
    try {
      if (window.isSecureContext && window.File && navigator.canShare) {
        var f = new File([txt], name, { type: 'application/json' });
        if (navigator.canShare({ files: [f] })) {
          navigator.share({ files: [f], title: name }).then(function () {
            R.Toast.show('已导出 ' + g + ' 个分组 · ' + n + ' 只股票', 3000);
            setOpen(false);
          }, function () { /* 用户取消分享：不把取消说成失败 */ });
          return;
        }
      }
    } catch (e) { /* 落到 ② */ }

    /* ② 下载 */
    var downloaded = false;
    try {
      var blob = new Blob([txt], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener';
      document.body.appendChild(a); a.click();
      setTimeout(function () {
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 4000);
      downloaded = true;
    } catch (e2) { downloaded = false; }

    if (downloaded && window.isSecureContext) {
      R.Toast.show('已导出 ' + g + ' 个分组 · ' + n + ' 只股票', 3000);
      setOpen(false);
      return;
    }
    /* 非安全上下文（典型：局域网 http 打开的主屏应用）：下载可能被吞，
       给一条看得见的退路，别让用户以为点了没反应 */
    exportNotice = { name: name, kb: Math.max(1, Math.round(txt.length / 1024)), downloaded: downloaded };
    rebuild();
  }

  /* 复制备份文本：execCommand 是这里唯一在非安全上下文也可用的路 */
  function doCopyBackup() {
    var txt = backupText();
    if (!txt) { R.Toast.show('读不到数据，稍后再试', 3000); return; }
    var ta = document.createElement('textarea');
    ta.value = txt;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:.01;';
    document.body.appendChild(ta);
    /* iOS 只认「选中 + setSelectionRange」这一套，select() 单独用经常复制到空 */
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, txt.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    R.Toast.show(ok ? '备份已复制，存到备忘录/微信收藏即可' : '复制没成功，请长按手动复制', 3200);
    if (ok) { exportNotice = null; setOpen(false); }
  }

  function exportNoticeHtml() {
    var d = exportNotice;
    return '<div class="wl-grp-confirm">' +
      '<p class="wl-grp-ctitle">备份已生成</p>' +
      '<p class="wl-grp-cfile">' + esc(d.name) + '</p>' +
      '<p class="wl-grp-csub">约 ' + d.kb + ' KB · ' +
        (d.downloaded ? '已尝试保存到「文件」' : '此环境不支持存文件') + '</p>' +
      '<p class="wl-grp-csub">没看到文件？复制文本先存备忘录。</p>' +
      '<p class="wl-grp-csub">恢复时用「粘贴文本」导入。</p>' +
      '<div class="wl-grp-cbtns">' +
        '<button class="wl-mini" type="button" data-act="exp-done">完成</button>' +
        '<button class="wl-mini primary" type="button" data-act="exp-copy">复制文本</button>' +
      '</div>' +
    '</div>';
  }

  /* —— 导入 —— */
  /* 两级选择：先问「从文件」还是「粘贴」。
     只给文件入口是不够的：局域网 http 打开的主屏应用里，下载和选文件都可能被系统挡住，
     而用户在「复制文本」导出过之后，唯一能走通的就是把它粘回来 —— 所以入口必须对称。 */
  function importPickHtml() {
    return '<div class="wl-grp-confirm">' +
      '<p class="wl-grp-ctitle">导入备份</p>' +
      '<p class="wl-grp-csub">选 .json 文件，或粘贴备份文本。</p>' +
      '<div class="wl-grp-cbtns">' +
        '<button class="wl-mini" type="button" data-act="pick-file">从文件选择</button>' +
        '<button class="wl-mini" type="button" data-act="pick-paste">粘贴文本</button>' +
      '</div>' +
    '</div>';
  }

  function pasteHtml() {
    return '<div class="wl-grp-confirm">' +
      '<p class="wl-grp-ctitle">粘贴备份文本</p>' +
      '<textarea class="wl-grp-paste" placeholder="长按输入框粘贴备份内容" aria-label="粘贴备份内容"></textarea>' +
      '<div class="wl-grp-cbtns">' +
        '<button class="wl-mini" type="button" data-act="paste-cancel">取消</button>' +
        '<button class="wl-mini primary" type="button" data-act="paste-read">读取</button>' +
      '</div>' +
    '</div>';
  }

  function pickFile() {
    if (!fileInput) {
      fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json,text/plain';
      fileInput.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
      fileInput.setAttribute('aria-hidden', 'true');
      document.body.appendChild(fileInput);
      fileInput.addEventListener('change', onFilePicked);
    }
    fileInput.value = '';
    fileInput.click();
  }

  function onFilePicked() {
    var f = fileInput && fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) { R.Toast.show('文件太大，不像是备份', 3000); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var peek = R.Store.peekBackup(String(reader.result || ''));
      if (!peek) { R.Toast.show('这不是盘口雷达的备份文件', 3200); return; }
      pendingImport = { raw: String(reader.result || ''), peek: peek };
      confirmId = '';
      if (!open) setOpen(true);      // 选文件时面板可能已被「点外面」收起，得重新打开给用户看确认条
      else rebuild();
    };
    reader.onerror = function () { R.Toast.show('读不到这个文件', 3000); };
    reader.readAsText(f);
  }

  function readPaste() {
    var ta = menu.querySelector('.wl-grp-paste');
    var raw = ta ? String(ta.value || '').trim() : '';
    if (!raw) { R.Toast.show('先把备份文本粘贴进来', 2600); return; }
    var peek = R.Store.peekBackup(raw);
    if (!peek) { R.Toast.show('这段内容不是备份数据', 3200); return; }
    pasteMode = false;
    pendingImport = { raw: raw, peek: peek };
    rebuild();
  }

  function onMenuClick(e) {
    var actEl = e.target.closest && e.target.closest('[data-act]');
    var rowEl = e.target.closest && e.target.closest('.wl-grp, .wl-grp-confirm');

    if (actEl) {
      var act = actEl.getAttribute('data-act');
      var gid = rowEl ? rowEl.getAttribute('data-gid') : '';
      if (act === 'new') { edit = { kind: 'create', id: '' }; focusInput = true; exportNotice = null; pendingImport = null; importPick = false; pasteMode = false; rebuild(); return; }
      if (act === 'export') { doExport(); return; }
      if (act === 'import') { exportNotice = null; pasteMode = false; importPick = true; rebuild(); return; }
      if (act === 'exp-copy') { doCopyBackup(); return; }
      if (act === 'exp-done') { exportNotice = null; rebuild(); return; }
      if (act === 'pick-file') { importPick = false; pickFile(); return; }
      if (act === 'pick-paste') {
        importPick = false; pasteMode = true; rebuild();
        var ta0 = menu.querySelector('.wl-grp-paste');
        if (ta0) ta0.focus();
        return;
      }
      if (act === 'paste-cancel') { pasteMode = false; rebuild(); return; }
      if (act === 'paste-read') { readPaste(); return; }
      if (act === 'imp-cancel') { pendingImport = null; rebuild(); return; }
      if (act === 'imp-ok') {
        var pi = pendingImport;
        pendingImport = null;
        var res = pi ? R.Store.importBackup(pi.raw) : null;
        if (!res) { R.Toast.show('导入失败：文件内容不完整', 3400); rebuild(); return; }
        /* 备份里记的「当前分组」可能是空的（比如导出时正停在「自选」0 只）。
           恢复后第一眼看到空列表，用户会以为备份没导进来 —— 切到第一个有票的组。 */
        try {
          if (R.App.countIn && R.App.switchGroup && !R.App.countIn(S.activeGroupId)) {
            for (var i = 0; i < groups().length; i++) {
              if (R.App.countIn(groups()[i].id) > 0) { R.App.switchGroup(groups()[i].id); break; }
            }
          }
        } catch (e) { /* 切组失败不影响导入本身 */ }
        /* 导入会把整个池子换掉，内存里的分组、列表、卡片都还是旧的 —— 整页重载最干净，
           各模块重新读盘，不做半截状态的热更新（那种最容易留下看不见的脏数据）。 */
        R.Toast.show('已导入 ' + res.groups + ' 个分组 · ' + res.stocks + ' 只股票，正在刷新…', 2600);
        setTimeout(function () { location.reload(); }, 700);
        return;
      }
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
            '#' + S.activeGroupId + '#' + (edit ? edit.kind + ':' + (edit.id || '') : '') + '#' + confirmId +
            '#' + (pendingImport ? 'imp:' + pendingImport.peek.stocks + ':' + pendingImport.peek.groups : '') +
            '#' + (exportNotice ? 'exp:' + exportNotice.name : '') +
            '#' + (importPick ? 'pick' : '') + '#' + (pasteMode ? 'paste' : '');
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
