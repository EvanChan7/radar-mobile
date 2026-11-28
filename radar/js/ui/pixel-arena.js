/* ============================================================
   ui/pixel-arena.js · TabBar 后方 5 分钟+（24 幕）连续互动剧情舞台
   · 紧贴屏幕绝对底部（floorY = gh - 1），绝不悬空
   · 24 幕因果剧情循环（≈ 5.2 分钟不重复，全端自适应零卡死）：
     1. 屏底热身并攀爬 TabBar      2. 双问号砖块连弹金币
     3. 踩扁两侧入侵栗宝宝          4. 迈步右侧缝隙失足跌落
     5. 发现弹簧板飞跃 + 按钮       6. + 按钮顶晃脚休息跳回
     7. 左侧水管食人花惊吓后空翻    8. 顶出红蘑菇变身大马里奥
     9. 大马里奥跃上左水管压制花    10. 重登 TabBar 踢飞绿龟壳连躲
     11. + 按钮信号塔召唤稀有 UFO   12. 降落伞飘回左侧屏底缓冲滚翻
     13. 重登 TabBar 左右折返杂技   14. 无敌星星全速往返空翻冲刺
     15. 飞翔问号箱漫步连跳接金币   16. 躲避左水管吐出的火焰弹
     17. 咚咚石墩机关惊险穿越       18. 左侧钻水管传送右侧缝隙钻出
     19. 搭乘高空漂浮云朵横渡舞台   20. 吃花朵发射弹跳火球烟花
     21. TabBar 边沿安静甩竿钓小鱼  22. 俯身助跑腾空接力三连跳
     23. 左地面与小龟壳温和互动     24. 屏底小篝火与流星许愿收尾
   · UFO 仅在第 11 幕触发信号塔时作为低频彩蛋出现（每约 5 分钟 1 次）
   ============================================================ */
(function (R) {
  'use strict';

  var SCALE = 1.65;
  var GRAV = 0.14;
  var TOTAL_CH = 24;

  /* —— 像素精灵图（低饱和暗夜配色） —— */
  var M_IDLE   = ['..RRRRR...','.RRRRRRRR.','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','..SSSSSS..','.RRBRRR...','.RRBRRBR..','.SSBBBBSS.','..BBBBBB..','..BB..BB..','.HHH..HHH.'];
  var M_RUN1   = ['..RRRRR...','.RRRRRRRR.','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','..SSSSSS..','.RRBRRR...','RRRBRRBRR.','SSBBBBBBSS','.BBBBBBBB.','.BBB..BBB.','HHH....HHH'];
  var M_RUN2   = ['..RRRRR...','.RRRRRRRR.','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','..SSSSSS..','.RRBRRR...','RRRBRRBRR.','SSBBBBBBSS','.BBBBBBBB.','..BBB.BBB.','.HHH...HHH'];
  var M_JUMP   = ['..RRRRR...','.RRRRRRRR.','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','..SSSSSS..','RRRBRRBRR.','SSBBBBBBSS','.BBBBBBBB.','HHH....HHH','..........','..........'];
  var M_ROLL   = ['..........','..........','..RRRRRR..','.RRRBBBBR.','RRBBSSBBBR','RBBSSSSBBR','RBBBBBBBBR','.RHHHHHHR.','..HHHHHH..','..........','..........','..........'];
  var M_CLIMB1 = ['..RRRRR...','.RRRRRRRR.','.HHHHHHH..','.HHHHHHHH.','..SSSSSS..','.SRRRRRR..','.SBBBBBB..','..BBBBBBH.','..BBBB.BH.','..BBH.....','..HH......','..........'];
  var M_CLIMB2 = ['..RRRRR...','.RRRRRRRR.','.HHHHHHH..','.HHHHHHHH.','..SSSSSS..','..RRRRRRS.','..BBBBBBS.','.HBBBBBB..','.HB.BBBB..','.....HBB..','......HH..','..........'];
  var M_SIT    = ['..RRRRR...','.RRRRRRRR.','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','..SSSSSS..','.RRBRRR...','.RRBRRBR..','.SSBBBBSS.','..BBBBBB..','....BBB...','....HHHH..'];
  var M_PANIC1 = ['S.RRRRR..S','SRRRRRRRRS','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','..SSSSSS..','.RRBRRRR..','..BBBBBB..','.BBB..BBB.','HHH....HHH','..........','..........'];
  var M_PANIC2 = ['..RRRRR...','.RRRRRRRR.','.HHHSSE...','HSHSSSEEE.','HHSSSSHHH.','S.SSSSSS.S','SRRBRRRRS.','..BBBBBB..','..BB..BB..','.HHH..HHH.','..........','..........'];

  /* —— 高清大马里奥独立 12×16 像素精灵（1:1 整数绘制，零缩放模糊） —— */
  var MB_IDLE   = ['...RRRRRR...','..RRRRRRRRR.','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','...SSSSSS...','..RRBRRRBR..','.RRRBRRRBRR.','SSRRBYBBYBRS','SSBBBBBBBBSS','..BBBBBBBB..','..BBB..BBB..','.HHH....HHH.','HHHH....HHHH'];
  var MB_RUN1   = ['...RRRRRR...','..RRRRRRRRR.','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','...SSSSSS...','..RRBRRRBR..','.RRRBRRRBRR.','SSRRBYBBYBRS','SSBBBBBBBBSS','.BBBBBBBBBB.','.BBB....BBB.','HHH......HHH','............'];
  var MB_RUN2   = ['...RRRRRR...','..RRRRRRRRR.','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','...SSSSSS...','..RRBRRRBR..','.RRRBRRRBRR.','.SSRBYBBYBRS','..BBBBBBBBSS','..BBBBBBBB..','...BB..BB...','..HHH..HHH..','............'];
  var MB_JUMP   = ['...RRRRRR.SS','..RRRRRRRRRS','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','...SSSSSS...','SSRRBRRRBR..','.RRRBRRRBRR.','.RRRBYBBYBR.','.BBBBBBBBBB.','BBBB....BBBB','HHH......HHH','............','............'];
  var MB_ROLL   = ['............','...RRRRRR...','..RRRRBBBBR.','.RRRBBSSBBBR','.RBBBSSSSBBR','.RBBBBBBBBBR','.RBBYBBBBYBR','..RRHHHHHHR.','...HHHHHHH..','............','............','............'];
  var MB_CLIMB1 = ['...RRRRRR...','..RRRRRRRRR.','..HHHHHHHH..','..HHHHHHHHH.','...SSSSSS...','.SSRRRRRRR..','.SSBBBBBBB..','..BBBBBBBBH.','..BBBB..BBH.','..BBBB...HH.','..HHH.......','..HH........','............','............','............','............'];
  var MB_CLIMB2 = ['...RRRRRR...','..RRRRRRRRR.','..HHHHHHHH..','..HHHHHHHHH.','...SSSSSS...','..RRRRRRRSS.','..BBBBBBBSS.','.HBBBBBBBB..','.HBB..BBBB..','.HH...BBBB..','.......HHH..','........HH..','............','............','............','............'];
  var MB_SIT    = ['...RRRRRR...','..RRRRRRRRR.','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','...SSSSSS...','..RRBRRRBR..','.RRRBRRRBRR.','..SRBYBBYBR.','..BBBBBBBB..','..BBBBBBBB..','....BBBBBB..','....HHHHHH..','............'];
  var MB_PANIC1 = ['S..RRRRRR..S','SSRRRRRRRRSS','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','...SSSSSS...','..RRBRRRBR..','.RRRBRRRBR..','..RRBYBBYBR.','..BBBBBBBB..','..BBB..BBB..','.HHH....HHH.','............','............'];
  var MB_PANIC2 = ['...RRRRRR...','..RRRRRRRRR.','..RRRRRRRRR.','..HHHSSE....','.HSHSSSEEE..','.HSHSSSSEEE.','.HHSSSSHHHH.','S..SSSSSS..S','SSRRBRRRBRSS','..RRBRRRBR..','..RRBYBBYBR.','..BBBBBBBB..','...BB..BB...','..HHH..HHH..','............','............'];

  var UFO      = ['....GGGG....','..GGLLLLGG..','MMMMMMMMMMMM','MMDLMMDLMMDL','.MMMMMMMMMM.','..DD....DD..'];
  var GOOMBA   = ['..KKKK..','.KKKKKK.','KKWWKWWK','KKBWKBWK','KKKKKKKK','.SSSSSS.','KKK..KKK'];
  var KOOPA    = ['....GG..','...GGGG.','..GGWBG.','.CCCCGG.','CCCCCC..','CCCCCC..','.SSSSSS.','.HH..HH.'];
  var SHELL    = ['..CCCC..','.CCCCCC.','CCWWWWCC','CCCCCCCC','.HHHHHH.'];
  var PIRANHA  = ['.RRRRRR.','RRWRRWRR','RRWWWWWR','RRRRRRRR','.RWRRWR.','..GGGG..','...GG...','...GG...'];
  var MUSHROOM = ['..RRRR..','.RWWRWR.','RRRRRRRR','RWRRRRWR','.SSSSSS.','..SSSS..'];
  var FLOWER   = ['..RRRR..','.RYWWYR.','..RRRR..','...GG...','.GGGGGG.','...GG...'];
  var STAR     = ['...YY...','...YY...','YYYYYYYY','.YYEYEY.','..YYYY..','.YY..YY.','YY....YY'];
  var FISH     = ['..RR..R.','.RRRRRR.','RRWRRRRR','.RRRR..R'];
  var THWOMP   = ['.GGGGGG.','GDDDDDDG','GDWDDWDG','GDEDDEDG','GDDDDDDG','GDWWWWWG','.GGGGGG.'];
  var CLOUD    = ['...WWWWWW...','.WWWWWWWWWW.','WWWWWWWWWWWW','.GGGGGGGGGG.'];

  var PAL = {
    R: '#B54B43', B: '#425B8C', S: '#C8A07E', H: '#504035', E: '#1C1C1E',
    G: '#6D778A', L: '#8FA8BF', M: '#525763', D: '#2C2E35',
    K: '#6E4C36', W: '#E5E5EA', C: '#497A58', Y: '#C9A43B'
  };

  function drawSprite(ctx, rows, x, y, flip, rot90) {
    var h = rows.length, w = rows[0].length;
    for (var r = 0; r < h; r++) {
      var line = rows[r];
      for (var c = 0; c < w; c++) {
        var ch = line[flip ? (w - 1 - c) : c];
        if (ch === '.') continue;
        ctx.fillStyle = PAL[ch] || '#fff';
        if (rot90 === 1) ctx.fillRect((x + (h - 1 - r)) | 0, (y + c) | 0, 1, 1);
        else if (rot90 === 2) ctx.fillRect((x + (w - 1 - c)) | 0, (y + (h - 1 - r)) | 0, 1, 1);
        else if (rot90 === 3) ctx.fillRect((x + r) | 0, (y + (w - 1 - c)) | 0, 1, 1);
        else ctx.fillRect((x + c) | 0, (y + r) | 0, 1, 1);
      }
    }
  }

  function init() {
    var cv = R.$('pixelArena');
    if (!cv) return;
    var ctx = cv.getContext('2d');

    var gw = 220, gh = 84;
    var floorY = 83;
    var bar = { left: 40, right: 150, top: 44 };
    var fab = { left: 162, right: 194, top: 44, visible: true };

    function measure() {
      var cr = cv.getBoundingClientRect();
      var w = cr.width || window.innerWidth || 375;
      var h = cr.height || 140;
      gw = Math.max(150, Math.round(w / SCALE));
      gh = Math.max(60, Math.round(h / SCALE));
      floorY = gh - 1;
      if (cv.width !== gw || cv.height !== gh) {
        cv.width = gw;
        cv.height = gh;
        ctx.imageSmoothingEnabled = false;
      }
      var barEl = document.querySelector('.m-bottom-bar');
      var fabEl = R.$('fabAddBtn');
      if (barEl) {
        var br = barEl.getBoundingClientRect();
        bar.left = (br.left - cr.left + 12) / SCALE;
        bar.right = (br.right - cr.left - 12) / SCALE;
        bar.top = (br.top - cr.top) / SCALE;
      }
      if (fabEl) {
        var fr = fabEl.getBoundingClientRect();
        fab.visible = !fabEl.classList.contains('is-hidden');
        fab.left = (fr.left - cr.left + 8) / SCALE;
        fab.right = (fr.right - cr.left - 8) / SCALE;
        fab.top = (fr.top - cr.top) / SCALE;
      }
    }

    measure();
    window.addEventListener('resize', measure);

    var m = {
      x: 12, y: floorY - 12, vx: 0, vy: 0, dir: 1,
      pose: 'idle',
      grounded: true,
      bigTimer: 0,
      starTimer: 0,
      bubble: '',
      bubbleTimer: 0,
      show: true
    };

    var scene = {
      chapter: 0,
      phase: 0,
      timer: 0,
      chTimer: 0,
      step: 0,
      climbBusy: false,
      ignoreGrav: false
    };

    var props = {
      block: null,
      item: null,
      mob: null,
      pipe: null,
      pipe2: null,
      spring: null,
      beacon: null,
      ufo: null,
      fish: null,
      fire: null,
      thwomp: null,
      cloud: null,
      shots: [],
      particles: []
    };

    function spawnP(x, y, vx, vy, c, life) {
      if (props.particles.length > 36) return;
      props.particles.push({ x: x, y: y, vx: vx, vy: vy, c: c, life: life || 18 });
    }

    function bubble(sym, dur) {
      m.bubble = sym;
      m.bubbleTimer = dur || 50;
    }

    function clearProps() {
      props.block = null;
      props.item = null;
      props.mob = null;
      props.pipe = null;
      props.pipe2 = null;
      props.spring = null;
      props.beacon = null;
      props.ufo = null;
      props.fish = null;
      props.fire = null;
      props.thwomp = null;
      props.cloud = null;
      props.shots = [];
    }

    function goChapter(ch) {
      scene.chapter = ch % TOTAL_CH;
      scene.phase = 0;
      scene.timer = 0;
      scene.chTimer = 0;
      scene.step = 0;
      scene.climbBusy = false;
      scene.ignoreGrav = false;
      m.show = true;
      m.vx = 0;
      m.vy = 0;
      if (m.x < 2) m.x = 2;
      if (m.x > gw - 12) m.x = gw - 12;
      if (m.y > floorY - 12) m.y = floorY - 12;
      clearProps();
    }

    function setPhase(p) {
      scene.phase = p;
      scene.timer = 0;
    }

    function surfAt(x, prevFeetY, vy) {
      var cx = x + 5;
      if (vy >= 0) {
        if (props.cloud && cx >= props.cloud.x - 1 && cx <= props.cloud.x + 12 && prevFeetY <= props.cloud.y + 4) {
          return props.cloud.y;
        }
        if (cx >= bar.left && cx <= bar.right && prevFeetY <= bar.top + 4) return bar.top;
        if (fab.visible && cx >= fab.left && cx <= fab.right && prevFeetY <= fab.top + 4) return fab.top;
        if (props.pipe && cx >= props.pipe.x - 1 && cx <= props.pipe.x + 11 && prevFeetY <= (props.pipe.y - props.pipe.h) + 4) {
          return props.pipe.y - props.pipe.h;
        }
      }
      return floorY;
    }

    function launchArcTo(tx, targetSurfaceY, vy0) {
      var y0 = m.y;
      var ty = targetSurfaceY - 12;
      var dy = ty - y0;
      var disc = vy0 * vy0 + 2 * GRAV * dy;
      var t = disc > 0 ? (-vy0 + Math.sqrt(disc)) / GRAV : 28;
      if (t < 10) t = 24;
      m.vy = vy0;
      m.vx = (tx - m.x) / t;
      m.dir = m.vx >= 0 ? 1 : -1;
      m.grounded = false;
    }

    /* 通用兜底：确保马里奥在 TabBar 顶上才开始互动 */
    function ensureOnBar() {
      var cx = m.x + 5;
      if (!scene.climbBusy && m.grounded && cx >= bar.left && cx <= bar.right && Math.abs(m.y - (bar.top - 12)) < 3) {
        return true;
      }
      if (scene.climbBusy || m.y > bar.top - 10) {
        if (!scene.climbBusy) {
          var edgeX = (m.x < (bar.left + bar.right) / 2) ? (bar.left - 8) : (bar.right + 1);
          if (moveTo(edgeX, 0.72, 'walk')) {
            scene.climbBusy = true; scene.ignoreGrav = true; m.vx = 0; m.vy = 0;
          }
        } else {
          scene.ignoreGrav = true; m.pose = 'climb';
          var topX = (m.x < (bar.left + bar.right) / 2) ? (bar.left + 4) : (bar.right - 10);
          m.x += (topX - m.x) * 0.16;
          m.y -= 0.45;
          if (m.y <= bar.top - 12) {
            m.x = topX; m.y = bar.top - 12;
            scene.ignoreGrav = false; scene.climbBusy = false; m.grounded = true; m.vx = 0;
            return true;
          }
        }
        return false;
      }
      /* 若在 + 按钮上，跳回 TabBar */
      if (m.grounded && m.x > bar.right) {
        launchArcTo(bar.right - 14, bar.top, -2.45);
        m.pose = 'jump';
        return false;
      }
      return false;
    }

    var tabs = R.$('bottomTabs');
    if (tabs) {
      tabs.addEventListener('click', function () {
        if (m.show && m.grounded && !scene.ignoreGrav && scene.chapter !== 10 && scene.chapter !== 11 && scene.chapter !== 17) {
          m.vy = -1.7; m.grounded = false; bubble('!', 24);
        }
        setTimeout(measure, 60);
      });
    }
    var fabElBtn = R.$('fabAddBtn');
    if (fabElBtn) {
      fabElBtn.addEventListener('click', function () {
        if (fab.visible) spawnP((fab.left + fab.right) / 2, fab.top - 2, 0, -0.7, '#C9A43B', 22);
      });
    }

    function moveTo(tx, spd, nextPose) {
      var dx = tx - m.x;
      if (Math.abs(dx) <= spd + 0.3) {
        m.x = tx; m.vx = 0;
        return true;
      }
      m.dir = dx > 0 ? 1 : -1;
      m.vx = m.dir * spd;
      m.pose = nextPose || 'walk';
      return false;
    }

    /* —— 24 幕连续长剧情（总计 ≈ 315 秒 / 5.2 分钟，全程因果零卡死） —— */
    function runStory() {
      scene.timer++;
      scene.chTimer++;
      if (scene.chTimer > 1800) { goChapter(scene.chapter + 1); return; }

      var barMid = (bar.left + bar.right) / 2;
      var leftPipeX = Math.max(6, bar.left - 18);
      var gapOk = fab.visible && (fab.left - bar.right) >= 16;
      var springX = gapOk ? (bar.right + fab.left) / 2 - 4 : Math.max(6, bar.left - 16);

      switch (scene.chapter) {
        /* 1. 左侧屏底热身：拉伸 + 左右侦察走 + 高跳 + 攀爬 TabBar 散步 */
        case 0:
          if (scene.phase === 0) {
            m.pose = (scene.timer > 120 && scene.timer < 210) ? 'sit' : 'idle'; m.vx = 0;
            if (scene.timer === 40) bubble('♪', 65);
            if (scene.timer === 240) { m.vy = -1.75; m.pose = 'jump'; bubble('!', 45); }
            if (scene.timer > 360) setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(8, 0.34, 'walk')) setPhase(2);
          } else if (scene.phase === 2) {
            if (moveTo(bar.left - 8, 0.36, 'walk')) {
              scene.ignoreGrav = true; m.vx = 0; m.vy = 0; m.dir = 1; setPhase(3);
            }
          } else if (scene.phase === 3) {
            scene.ignoreGrav = true; m.pose = 'climb';
            m.x += ((bar.left + 3) - m.x) * 0.12; m.y -= 0.28;
            if (m.y <= bar.top - 12 || scene.timer > 220) {
              m.x = bar.left + 3; m.y = bar.top - 12;
              scene.ignoreGrav = false; m.grounded = true; setPhase(4);
            }
          } else {
            var tgt0 = scene.timer < 260 ? bar.right - 22 : barMid;
            if (moveTo(tgt0, 0.36, 'walk')) {
              m.pose = 'idle'; if (scene.timer > 480) goChapter(1);
            }
          }
          break;

        /* 2. 双问号砖块连弹金币欢呼 */
        case 1:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.block = { x: bar.left + 20, y: bar.top - 22, bump: 0, used: false, kind: 'coin' };
            bubble('?', 55); setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(props.block.x - 1.5, 0.4, 'walk') && m.grounded) {
              m.vy = -2.25; m.pose = 'jump'; setPhase(2);
            }
          } else if (scene.phase === 2) {
            if (props.block && props.block.used && m.grounded) {
              m.pose = 'idle'; if (scene.timer === 30) bubble('♥', 60);
              if (scene.timer > 200) {
                if (scene.step === 0) {
                  scene.step = 1;
                  props.block = { x: bar.right - 26, y: bar.top - 22, bump: 0, used: false, kind: 'coin' };
                  bubble('!', 50); setPhase(1);
                } else setPhase(3);
              }
            } else if (m.grounded && scene.timer % 55 === 54 && props.block && !props.block.used) {
              m.vy = -2.25; m.pose = 'jump';
            }
            if (scene.timer > 280) setPhase(3);
          } else {
            m.vx = 0; m.pose = scene.timer < 100 ? 'roll' : 'idle';
            if (scene.timer > 260) goChapter(2);
          }
          break;

        /* 3. 左右双栗宝宝入侵 → 踩扁后滚翻 */
        case 2:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.mob = { x: bar.right - 10, y: bar.top - 7, vx: -0.26, dir: -1, kind: 'goomba', flat: 0 };
            bubble('!', 45); setPhase(1);
          } else if (scene.phase === 1) {
            var mb = props.mob;
            if (mb && mb.flat === 0) {
              m.dir = mb.x > m.x ? 1 : -1; m.vx = m.dir * 0.56; m.pose = 'sprint';
              if (Math.abs(mb.x - m.x) < 15 && m.grounded) { m.vy = -2.0; m.pose = 'jump'; }
              if (scene.timer > 320) mb.flat = 30;
            } else {
              m.vx = 0; m.pose = 'roll';
              if (scene.timer > 210) {
                if (scene.step === 0) {
                  scene.step = 1;
                  props.mob = { x: bar.left + 10, y: bar.top - 7, vx: 0.28, dir: 1, kind: 'goomba', flat: 0 };
                  bubble('!', 45); setPhase(1);
                } else setPhase(2);
              }
            }
          } else {
            m.vx = 0; m.pose = scene.timer < 90 ? 'roll' : 'idle';
            if (scene.timer === 120) bubble('♪', 60);
            if (scene.timer > 290) goChapter(3);
          }
          break;

        /* 4. 自信走过头掉入右缝隙跌到屏底 */
        case 3:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            setPhase(1);
          } else if (scene.phase === 1) {
            m.vx = scene.timer < 120 ? 0.32 : 0.52; m.dir = 1; m.pose = 'walk';
            if (m.x + 5 > bar.right + 1 || scene.timer > 300) {
              bubble('!', 55); m.pose = 'panic'; m.vx = 0.34; setPhase(2);
            }
          } else {
            if (m.grounded) { m.vx = 0; m.pose = scene.timer < 280 ? 'sit' : 'idle'; }
            else m.pose = 'panic';
            if (scene.timer > 480) goChapter(4);
          }
          break;

        /* 5. 弹簧板蓄力空翻跃上 + 按钮（概览页则落回 TabBar） */
        case 4:
          if (scene.phase === 0) {
            props.spring = { x: springX, y: floorY, press: 0 };
            bubble('?', 55);
            if (scene.timer > 140) setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(props.spring.x - 1, 0.46, 'walk') && m.grounded) {
              props.spring.press = 14;
              launchArcTo(fab.visible ? (fab.left + fab.right) / 2 - 5 : barMid, fab.visible ? fab.top : bar.top, -3.35);
              m.pose = 'flip'; setPhase(2);
            }
          } else {
            if (m.grounded) {
              m.vx = 0; m.pose = scene.timer < 160 ? 'sit' : 'idle';
              if (scene.timer === 50) bubble('♥', 65);
              if (scene.timer > 380) goChapter(5);
            } else if (scene.timer > 180) goChapter(5);
          }
          break;

        /* 6. + 按钮顶吹口哨歇脚再跳回 TabBar */
        case 5:
          if (scene.phase === 0) {
            m.pose = scene.timer < 300 ? 'sit' : 'idle'; m.vx = 0;
            if (scene.timer === 60 || scene.timer === 240) bubble('♪', 65);
            if (scene.timer > 380) {
              launchArcTo(bar.right - 16, bar.top, -2.55);
              m.pose = 'jump'; setPhase(1);
            }
          } else {
            if (m.grounded) {
              if (moveTo(barMid + 8, 0.38, 'walk')) m.pose = 'idle';
              if (scene.timer > 360) goChapter(6);
            } else if (scene.timer > 180) goChapter(6);
          }
          break;

        /* 7. 左侧水管食人花伸缩试探吓退后空翻 */
        case 6:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.pipe = { x: leftPipeX, y: floorY, h: 12, plantH: 0, phase: 0, suppressed: false };
            setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(bar.left + 2, 0.4, 'walk')) {
              m.vx = 0; m.pose = 'idle'; m.dir = -1;
              if (scene.timer > 150 && props.pipe && props.pipe.plantH > 5.5) {
                bubble('!', 55);
                launchArcTo(barMid - 6, bar.top, -2.0);
                m.pose = 'flip'; setPhase(2);
              }
            }
          } else {
            if (m.grounded) {
              m.vx = 0; m.pose = scene.timer < 140 ? 'panic' : 'idle';
              if (scene.timer > 380) goChapter(7);
            }
          }
          break;

        /* 8. 顶出超级红蘑菇 → 变身大马里奥踱步 */
        case 7:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.block = { x: barMid + 4, y: bar.top - 22, bump: 0, used: false, kind: 'shroom' };
            bubble('?', 45); setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(props.block.x - 1.5, 0.42, 'walk') && m.grounded) {
              m.vy = -2.25; m.pose = 'jump'; setPhase(2);
            }
          } else if (scene.phase === 2) {
            if (props.item) setPhase(3);
            else if (m.grounded && scene.timer % 45 === 44 && props.block && !props.block.used) {
              m.vy = -2.25; m.pose = 'jump';
            } else if (scene.timer > 150) { m.bigTimer = 1200; setPhase(3); }
          } else {
            if (props.item) {
              moveTo(props.item.x, 0.6, 'sprint');
              if (scene.timer > 240) { props.item = null; m.bigTimer = 1200; }
            } else {
              if (m.bigTimer === 0) m.bigTimer = 1200;
              var pat = scene.timer < 240 ? bar.right - 18 : bar.left + 16;
              if (scene.timer < 380) moveTo(pat, 0.44, 'walk'); else { m.vx = 0; m.pose = 'idle'; }
              if (scene.timer === 30) bubble('♥', 70);
              if (scene.timer > 560) goChapter(8);
            }
          }
          break;

        /* 9. 大马里奥跃上左水管压制食人花 */
        case 8:
          if (scene.phase === 0) {
            props.pipe = { x: leftPipeX, y: floorY, h: 12, plantH: 6, phase: 1.2, suppressed: false };
            setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(bar.left + 2, 0.52, 'sprint') && m.grounded) {
              launchArcTo(props.pipe.x, props.pipe.y - props.pipe.h, -2.35);
              m.pose = 'flip'; setPhase(2);
            }
          } else {
            if (m.grounded && props.pipe && !props.pipe.suppressed) {
              props.pipe.suppressed = true; props.pipe.plantH = 0;
              m.vx = 0; m.pose = 'idle'; bubble('!', 55);
            }
            if (m.grounded && props.pipe && props.pipe.suppressed && scene.timer > 480) goChapter(9);
            else if (scene.timer > 510) goChapter(9);
          }
          break;

        /* 10. 爬回 TabBar 踩绿乌龟踢飞弹射躲避 */
        case 9:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.mob = { x: bar.right - 12, y: bar.top - 8, vx: -0.26, dir: -1, kind: 'koopa', flat: 0, kicks: 0 };
            setPhase(1);
          } else {
            var ko = props.mob;
            if (!ko) { goChapter(10); break; }
            if (ko.kind === 'koopa') {
              m.dir = ko.x > m.x ? 1 : -1; m.vx = m.dir * 0.54; m.pose = 'sprint';
              if (Math.abs(ko.x - m.x) < 15 && m.grounded) { m.vy = -1.95; m.pose = 'jump'; }
              if (scene.timer > 380) goChapter(10);
            } else {
              m.vx = 0; m.pose = 'idle';
              if (Math.abs(ko.x - m.x) < 16 && m.grounded) { m.vy = -2.05; m.pose = 'flip'; ko.kicks++; }
              if (scene.timer > 620 || ko.kicks >= 7) goChapter(10);
            }
          }
          break;

        /* 11. 【稀有 UFO 彩蛋】+ 按钮信号塔召来 UFO 吸走 */
        case 10:
          if (scene.phase === 0) {
            var bx3 = fab.visible ? (fab.left + fab.right) / 2 - 2 : (bar.right - 14);
            props.beacon = { x: bx3, y: fab.visible ? fab.top : bar.top, triggered: false };
            bubble('?', 55);
            if (scene.timer > 140) setPhase(1);
          } else if (scene.phase === 1) {
            if (fab.visible && m.x < bar.right + 2) {
              if (moveTo(bar.right - 8, 0.52, 'walk') && m.grounded) {
                launchArcTo((fab.left + fab.right) / 2 - 5, fab.top, -2.55);
                m.pose = 'jump'; setPhase(2);
              }
            } else setPhase(2);
          } else if (scene.phase === 2) {
            if (!m.grounded) break;
            if (moveTo(props.beacon.x - 4, 0.45, 'walk')) {
              m.pose = 'idle'; props.beacon.triggered = true;
              if (scene.timer > 150) {
                props.ufo = { x: gw + 18, y: 2, phase: 'in', beam: 0, timer: 0 };
                scene.ignoreGrav = true; m.vx = 0; m.vy = 0; setPhase(3);
              }
            }
          } else {
            scene.ignoreGrav = true;
            var u = props.ufo;
            if (!u) { goChapter(11); break; }
            u.timer++;
            var wantUx = (m.x + 5) - 6;
            if (u.phase === 'in') {
              u.x += (wantUx - u.x) * 0.045;
              if (Math.abs(u.x - wantUx) < 0.7 || u.timer > 170) {
                u.x = wantUx; u.phase = 'lock'; u.timer = 0; m.pose = 'panic'; bubble('!', 50);
              }
            } else if (u.phase === 'lock') {
              u.x = wantUx; u.beam = Math.min(1, u.timer / 30);
              if (u.timer > 48) { u.phase = 'lift'; u.timer = 0; }
            } else if (u.phase === 'lift') {
              u.x = wantUx; u.beam = 1; m.y -= 0.28;
              if (m.y <= u.y + 4 || u.timer > 190) { m.show = false; u.phase = 'out'; u.timer = 0; }
            } else {
              u.beam = Math.max(0, 1 - u.timer / 18);
              if (u.timer > 22) { u.x -= 1.25; u.y -= 0.22; }
              if (u.x < -22 || u.timer > 190) goChapter(11);
            }
          }
          break;

        /* 12. 降落伞飘回左侧地面 + 翻滚休息 */
        case 11:
          if (scene.phase === 0) {
            m.show = false; scene.ignoreGrav = true;
            if (scene.timer > 170) {
              m.show = true; m.x = Math.max(12, bar.left - 20); m.y = -10;
              m.pose = 'chute'; setPhase(1);
            }
          } else if (scene.phase === 1) {
            scene.ignoreGrav = true;
            m.x += Math.sin(scene.timer * 0.06) * 0.24; m.y += 0.19;
            if (m.y >= floorY - 12 || scene.timer > 460) {
              m.y = floorY - 12; scene.ignoreGrav = false;
              m.pose = 'roll'; m.vx = 0.72; m.dir = 1; setPhase(2);
            }
          } else {
            if (scene.timer > 46) { m.vx = 0; m.pose = scene.timer < 220 ? 'sit' : 'idle'; }
            if (scene.timer === 120) bubble('♪', 65);
            if (scene.timer > 400) goChapter(12);
          }
          break;

        /* 13. 重登 TabBar 左右折返杂技 */
        case 12:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            bubble('♪', 55); setPhase(1);
          } else {
            var acroX = (scene.step % 2 === 0) ? bar.right - 20 : bar.left + 16;
            if (moveTo(acroX, 0.42, 'walk')) {
              scene.step++; m.pose = 'roll';
              if (scene.step >= 4 || scene.timer > 760) goChapter(13);
            }
          }
          break;

        /* 14. 无敌星星全速往返空翻 */
        case 13:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.item = { x: barMid + 14, y: bar.top - 7, vx: 0, vy: 0, kind: 'star', life: 360 };
            bubble('?', 50); setPhase(1);
          } else if (scene.phase === 1) {
            if (props.item) {
              moveTo(props.item.x - 2, 0.52, 'walk');
              if (scene.timer > 240) props.item = null;
            } else { m.starTimer = 700; m.dir = 1; bubble('!', 50); setPhase(2); }
          } else {
            m.vx = m.dir * 1.28; m.pose = m.grounded ? 'sprint' : 'flip';
            if (m.x >= bar.right - 10) m.dir = -1;
            if (m.x <= bar.left + 2) m.dir = 1;
            if (scene.timer % 34 === 0 && m.grounded) m.vy = -2.0;
            if (scene.timer > 680) { m.vx = 0; m.starTimer = 0; goChapter(14); }
          }
          break;

        /* 15. 飞翔金币矩阵：在 TabBar 上连跳采集三枚悬浮星星 */
        case 14:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            scene.step = 0;
            props.item = { x: bar.left + 20, y: bar.top - 22, vx: 0, vy: 0, kind: 'star', life: 280 };
            setPhase(1);
          } else if (scene.phase === 1) {
            var cxArr = [bar.left + 20, barMid, bar.right - 22];
            var tx14 = cxArr[scene.step % 3] - 3;
            if (props.item) {
              if (moveTo(tx14, 0.45, 'walk') && m.grounded) { m.vy = -2.18; m.pose = 'jump'; }
              if (scene.timer > 220) props.item = null;
            } else {
              scene.step++;
              if (scene.step >= 3 || scene.timer > 620) { m.vx = 0; bubble('♥', 60); setPhase(2); }
              else {
                props.item = { x: cxArr[scene.step], y: bar.top - 22, vx: 0, vy: 0, kind: 'star', life: 280 };
                scene.timer = 0;
              }
            }
          } else {
            m.vx = 0; m.pose = scene.timer < 90 ? 'roll' : 'idle';
            if (scene.timer > 200) goChapter(15);
          }
          break;

        /* 16. 左侧水管吐出低空火球 → 马里奥多次空翻闪避 */
        case 15:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.pipe = { x: leftPipeX, y: floorY, h: 12, plantH: 6, phase: 1.5, suppressed: true };
            setPhase(1);
          } else {
            if (moveTo(barMid + 8, 0.45, 'walk')) { m.vx = 0; m.dir = -1; m.pose = 'idle'; }
            if (scene.timer % 140 === 35) {
              props.shots.push({ x: props.pipe.x + 10, y: bar.top - 4, vx: 0.68, vy: 0, b: true });
              bubble('!', 35);
            }
            for (var si = 0; si < props.shots.length; si++) {
              if (Math.abs(props.shots[si].x - m.x) < 16 && m.grounded) { m.vy = -2.1; m.pose = 'flip'; }
            }
            if (scene.timer > 660) { m.vx = 0; goChapter(16); }
          }
          break;

        /* 17. 咚咚石墩机关：先停稳等待石墩砸下回升再冲过 */
        case 16:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.thwomp = { x: barMid - 2, y: 12, state: 'approach', timer: 0 };
            setPhase(1);
          } else {
            var tw = props.thwomp;
            tw.timer++;
            if (tw.state === 'approach') {
              if (moveTo(bar.left + 12, 0.48, 'walk')) {
                m.vx = 0; m.pose = 'idle'; tw.state = 'wait'; tw.timer = 0;
              }
              if (tw.timer > 220) { m.vx = 0; tw.state = 'drop'; tw.timer = 0; }
            } else if (tw.state === 'wait') {
              m.vx = 0; m.pose = 'idle';
              if (tw.timer > 90) { tw.state = 'drop'; tw.timer = 0; bubble('!', 40); }
            } else if (tw.state === 'drop') {
              m.vx = 0; tw.y += 1.5;
              if (tw.y >= bar.top - 7) { tw.y = bar.top - 7; tw.state = 'hold'; tw.timer = 0; spawnP(tw.x + 4, bar.top, 0.4, -0.4, '#8E8E93', 14); }
            } else if (tw.state === 'hold') {
              m.vx = 0;
              if (tw.timer > 80) { tw.state = 'rise'; tw.timer = 0; }
            } else if (tw.state === 'rise') {
              m.vx = 0; tw.y -= 0.36;
              if (tw.y <= 12) { tw.y = 12; tw.state = 'dash'; tw.timer = 0; }
            } else {
              if (moveTo(bar.right - 16, 0.85, 'sprint')) {
                m.vx = 0; m.pose = 'idle'; bubble('♪', 55);
                if (tw.timer > 240) goChapter(17);
              }
            }
            if (scene.timer > 880) goChapter(17);
          }
          break;

        /* 18. 钻进左侧水管消失，片刻后从右侧缝隙水管神奇冒出 */
        case 17:
          if (scene.phase === 0) {
            props.pipe = { x: leftPipeX, y: floorY, h: 12, plantH: 0, phase: 0, suppressed: true };
            var rPipeX = gapOk ? (bar.right + fab.left) / 2 - 5 : Math.min(gw - 14, bar.right + 12);
            props.pipe2 = { x: rPipeX, y: floorY, h: 12 };
            setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(bar.left + 2, 0.48, 'walk') && m.grounded) {
              launchArcTo(props.pipe.x, props.pipe.y - props.pipe.h, -2.3);
              m.pose = 'jump'; setPhase(2);
            }
          } else if (scene.phase === 2) {
            if (m.grounded && scene.timer > 50) {
              scene.ignoreGrav = true; m.vx = 0; m.pose = 'sit'; m.y += 0.3;
              if (m.y >= floorY - 10 || scene.timer > 160) { m.show = false; setPhase(3); }
            }
          } else if (scene.phase === 3) {
            if (scene.timer > 120 && props.pipe2) {
              m.show = true; m.x = props.pipe2.x; m.y = floorY - 12;
              setPhase(4);
            }
          } else {
            scene.ignoreGrav = true; m.pose = 'idle'; m.vx = 0;
            if (m.y > props.pipe2.y - props.pipe2.h - 12) m.y -= 0.32;
            else {
              scene.ignoreGrav = false; m.grounded = true;
              if (scene.timer === 80) bubble('!', 55);
              if (scene.timer > 240) goChapter(18);
            }
          }
          break;

        /* 19. 搭乘高空漂浮云朵横渡整个舞台 */
        case 18:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.cloud = { x: Math.max(8, bar.left - 14), y: bar.top - 10, dir: 1 };
            setPhase(1);
          } else if (scene.phase === 1) {
            if (moveTo(bar.left + 6, 0.46, 'walk') && m.grounded) {
              launchArcTo(props.cloud.x + 1, props.cloud.y, -2.2);
              m.pose = 'jump'; setPhase(2);
            }
          } else {
            var cl = props.cloud;
            cl.x += cl.dir * 0.32;
            if (m.grounded) { m.vx = 0; m.x = cl.x + 1; m.y = cl.y - 12; m.pose = 'sit'; }
            if (cl.x >= bar.right - 8) { cl.dir = -1; bubble('♪', 55); }
            if (cl.x <= bar.left && scene.timer > 420) {
              props.cloud = null; goChapter(19);
            }
            if (scene.timer > 680) { props.cloud = null; goChapter(19); }
          }
          break;

        /* 20. 顶出火焰花 → 朝右发射弹跳小火花烟花 */
        case 19:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            props.item = { x: barMid, y: bar.top - 6, vx: 0, vy: 0, kind: 'flower', life: 280 };
            setPhase(1);
          } else if (scene.phase === 1) {
            if (props.item) {
              if (moveTo(props.item.x - 1, 0.48, 'walk')) {
                props.item = null; bubble('♥', 60); setPhase(2);
              }
            } else setPhase(2);
          } else {
            m.vx = 0; m.dir = 1; m.pose = 'idle';
            if (scene.timer % 75 === 20) {
              props.shots.push({ x: m.x + 8, y: m.y + 4, vx: 0.95, vy: -0.9, b: true });
            }
            if (scene.timer > 520) goChapter(20);
          }
          break;

        /* 21. 坐在 TabBar 左边沿安静甩竿垂钓，钓起像素小鱼 */
        case 20:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            if (moveTo(bar.left + 12, 0.42, 'walk')) {
              m.pose = 'sit'; m.dir = 1; m.vx = 0;
              props.fish = { x: bar.left + 24, y: bar.top, caught: false };
              bubble('♪', 65); setPhase(1);
            }
          } else if (scene.phase === 1) {
            m.pose = 'sit'; m.vx = 0;
            if (props.fish && props.fish.y < floorY - 4) props.fish.y += 0.2;
            else if (scene.timer > 580) {
              if (props.fish) props.fish.caught = true;
              bubble('!', 55); setPhase(2);
            }
          } else {
            m.vx = 0;
            if (props.fish && props.fish.y > bar.top - 10) props.fish.y -= 0.35;
            else {
              m.pose = 'idle'; if (scene.timer === 50) bubble('♥', 70);
              if (scene.timer > 380) goChapter(21);
            }
          }
          break;

        /* 22. TabBar 上加速助跑接力空翻四连跳 */
        case 21:
          if (scene.phase === 0) {
            if (!ensureOnBar()) break;
            setPhase(1);
          } else {
            var tx21 = (scene.step % 2 === 0) ? bar.right - 14 : bar.left + 10;
            if (moveTo(tx21, 0.56, m.grounded ? 'sprint' : 'flip')) {
              scene.step++;
              if (scene.step >= 5 || scene.timer > 760) goChapter(22);
            } else if (m.grounded && scene.timer % 60 === 24) {
              m.vy = -2.25; m.pose = 'flip';
            }
          }
          break;

        /* 23. 走下左侧屏底，和小蘑菇散步碰头后告别 */
        case 22:
          if (scene.phase === 0) {
            m.dir = -1; m.vx = -0.44; m.pose = 'walk';
            if (m.x < bar.left - 8 && m.grounded) {
              m.vx = 0;
              props.item = { x: 6, y: floorY - 6, vx: 0.18, vy: 0, kind: 'shroom', life: 560 };
              setPhase(1);
            }
          } else {
            if (props.item) moveTo(props.item.x + 8, 0.34, 'walk');
            else { m.vx = 0; m.pose = 'idle'; if (scene.timer > 520) goChapter(23); }
            if (scene.timer > 660) goChapter(23);
          }
          break;

        /* 24. 左侧屏底点亮小篝火暖手许愿，结束完整 5.2 分钟循环 */
        case 23:
          if (scene.phase === 0) {
            if (moveTo(Math.max(8, bar.left - 24), 0.4, 'walk')) {
              m.vx = 0; m.pose = 'sit'; m.dir = 1;
              props.fire = { x: m.x + 13, y: floorY };
              bubble('♪', 100); setPhase(1);
            }
          } else {
            m.pose = 'sit'; m.vx = 0;
            if (scene.timer % 9 === 0 && props.fire) {
              spawnP(props.fire.x + 2, floorY - 5, (Math.random() - 0.5) * 0.2, -0.35, '#C98A3A', 14);
            }
            if (scene.timer === 400) bubble('♥', 70);
            if (scene.timer > 820) goChapter(0);
          }
          break;
      }
    }

    function updatePhysics(tick) {
      if (m.bubbleTimer > 0) m.bubbleTimer--;
      if (m.bigTimer > 0) m.bigTimer--;
      if (m.starTimer > 0) m.starTimer--;

      if (!scene.ignoreGrav && m.show) {
        var prevFeetY = m.y + 12;
        m.x += m.vx;
        if (m.x < 2) m.x = 2;
        if (m.x > gw - 12) m.x = gw - 12;
        var sy = surfAt(m.x, prevFeetY, m.vy);
        m.y += m.vy;
        if (m.y < sy - 12) {
          m.vy += GRAV;
          m.grounded = false;
        } else {
          m.y = sy - 12;
          m.vy = 0;
          m.grounded = true;
        }
      }

      if (props.block) {
        var b = props.block;
        if (b.bump > 0) b.bump -= 0.5;
        if (m.vy < 0 && Math.abs((m.x + 5) - (b.x + 3.5)) < 7 && m.y <= b.y + 8 && m.y >= b.y - 3) {
          m.vy = 0.4; b.bump = 4;
          if (!b.used) {
            b.used = true;
            props.item = {
              x: b.x + 1, y: b.y - 6,
              vx: b.kind === 'coin' ? 0 : 0.42,
              vy: b.kind === 'coin' ? -1.8 : -1.2,
              kind: b.kind, life: b.kind === 'coin' ? 34 : 260
            };
          }
        }
      }

      if (props.spring && props.spring.press > 0) props.spring.press--;

      if (props.item) {
        var o = props.item;
        o.life--;
        if (o.kind === 'coin') {
          o.y += o.vy; o.vy += 0.11;
          if (o.life <= 0) props.item = null;
        } else if (o.kind === 'shroom') {
          o.x += o.vx; o.y += o.vy;
          var sf = surfAt(o.x, o.y + 6, o.vy);
          if (o.y < sf - 6) o.vy += 0.12; else { o.y = sf - 6; o.vy = 0; }
          if (o.x <= 2 || o.x >= gw - 8 || (sf === bar.top && (o.x <= bar.left + 2 || o.x >= bar.right - 8))) o.vx *= -1;
          if (Math.abs((m.x + 5) - (o.x + 3)) < 8 && Math.abs((m.y + 6) - (o.y + 3)) < 10) {
            m.bigTimer = 900;
            spawnP(o.x + 3, o.y + 3, -0.4, -0.5, '#B54B43', 16);
            spawnP(o.x + 3, o.y + 3, 0.4, -0.5, '#B54B43', 16);
            props.item = null;
          }
        } else if (o.kind === 'star' || o.kind === 'flower') {
          if (Math.abs((m.x + 5) - (o.x + 4)) < 9 && Math.abs((m.y + 6) - (o.y + 3)) < 11) {
            spawnP(o.x + 4, o.y + 3, 0, -0.6, '#C9A43B', 18);
            props.item = null;
          }
        }
      }

      if (props.mob) {
        var mb = props.mob;
        if (mb.flat > 0) {
          mb.flat--;
        } else {
          mb.x += mb.vx;
          if (mb.x <= bar.left + 2) { mb.x = bar.left + 2; mb.dir = 1; mb.vx = Math.abs(mb.vx); }
          if (mb.x >= bar.right - 10) { mb.x = bar.right - 10; mb.dir = -1; mb.vx = -Math.abs(mb.vx); }
          mb.y = bar.top - (mb.kind === 'shell' ? 5 : 7);
          if (m.vy > 0 && Math.abs((m.x + 5) - (mb.x + 4)) < 7 && Math.abs((m.y + 12) - (mb.y + 4)) < 8) {
            if (mb.kind === 'goomba') { mb.flat = 40; m.vy = -1.6; }
            else if (mb.kind === 'koopa') { mb.kind = 'shell'; mb.vx = 1.35; m.vy = -1.7; }
          }
        }
      }

      for (var si = props.shots.length - 1; si >= 0; si--) {
        var sh = props.shots[si];
        sh.x += sh.vx; sh.y += sh.vy; sh.vy += 0.08;
        if (sh.y >= bar.top - 2 && sh.x >= bar.left && sh.x <= bar.right) { sh.y = bar.top - 2; sh.vy = -1.1; }
        else if (sh.y >= floorY - 2) { sh.y = floorY - 2; sh.vy = -1.1; }
        if (sh.x > gw + 6 || sh.x < -6) props.shots.splice(si, 1);
      }

      if (props.pipe && !props.pipe.suppressed) {
        props.pipe.phase += 0.045;
        props.pipe.plantH = Math.max(0, Math.sin(props.pipe.phase) * 8);
      }

      if (m.starTimer > 0 && tick % 4 < 2) spawnP(m.x + Math.random() * 8, m.y + Math.random() * 10, 0, -0.25, '#C9A43B', 10);

      for (var i = props.particles.length - 1; i >= 0; i--) {
        var pt = props.particles[i];
        pt.x += pt.vx; pt.y += pt.vy; pt.life--;
        if (pt.life <= 0) props.particles.splice(i, 1);
      }
    }

    function drawPipe(pp) {
      if (pp.plantH > 0.5) drawSprite(ctx, PIRANHA, pp.x + 1, pp.y - pp.h - pp.plantH, false, 0);
      ctx.fillStyle = '#334E3C'; ctx.fillRect((pp.x + 1) | 0, (pp.y - pp.h + 3) | 0, 8, pp.h - 3);
      ctx.fillStyle = '#42664E'; ctx.fillRect(pp.x | 0, (pp.y - pp.h) | 0, 10, 3);
    }

    function drawAll(tick) {
      ctx.fillStyle = '#242426';
      ctx.fillRect(0, floorY, gw, 1);

      if (props.block) {
        var bl = props.block, by = (bl.y - bl.bump) | 0;
        ctx.fillStyle = bl.used ? '#3A3A3C' : '#6B5A3E';
        ctx.fillRect(bl.x | 0, by, 7, 7);
        if (!bl.used) {
          ctx.fillStyle = '#A68B5B';
          ctx.fillRect((bl.x + 2) | 0, by + 1, 3, 1);
          ctx.fillRect((bl.x + 4) | 0, by + 2, 1, 1);
          ctx.fillRect((bl.x + 3) | 0, by + 3, 1, 1);
          ctx.fillRect((bl.x + 3) | 0, by + 5, 1, 1);
        }
      }

      if (props.pipe) drawPipe(props.pipe);
      if (props.pipe2) drawPipe({ x: props.pipe2.x, y: props.pipe2.y, h: props.pipe2.h, plantH: 0 });
      if (props.thwomp) drawSprite(ctx, THWOMP, props.thwomp.x, props.thwomp.y, false, 0);
      if (props.cloud) drawSprite(ctx, CLOUD, props.cloud.x, props.cloud.y - 3, false, 0);

      if (props.spring) {
        var sp = props.spring, sh = sp.press > 0 ? 2 : 4;
        ctx.fillStyle = '#B54B43'; ctx.fillRect(sp.x | 0, (sp.y - sh) | 0, 8, 2);
        ctx.fillStyle = '#8E8E93'; ctx.fillRect((sp.x + 2) | 0, (sp.y - sh + 2) | 0, 4, sh - 2);
      }

      if (props.beacon) {
        var bc = props.beacon;
        ctx.fillStyle = '#636366'; ctx.fillRect(bc.x | 0, (bc.y - 7) | 0, 3, 7);
        ctx.fillStyle = (tick % 12 < 6) ? '#64D2FF' : '#3A3A3C';
        ctx.fillRect(bc.x | 0, (bc.y - 9) | 0, 3, 2);
      }

      if (props.fire) {
        var fx = props.fire.x | 0, fy = props.fire.y | 0;
        ctx.fillStyle = '#504035'; ctx.fillRect(fx, fy - 1, 5, 1);
        ctx.fillStyle = (tick % 8 < 4) ? '#C98A3A' : '#B54B43';
        ctx.fillRect(fx + 1, fy - 4, 3, 3);
        ctx.fillStyle = '#E5C068';
        ctx.fillRect(fx + 2, fy - (tick % 6 < 3 ? 5 : 3), 1, 2);
      }

      if (props.item) {
        var o = props.item;
        if (o.kind === 'coin') { ctx.fillStyle = '#C9A43B'; ctx.fillRect(o.x | 0, o.y | 0, (o.life % 6 < 3) ? 3 : 1, 4); }
        else if (o.kind === 'shroom') drawSprite(ctx, MUSHROOM, o.x, o.y, false, 0);
        else if (o.kind === 'flower') drawSprite(ctx, FLOWER, o.x, o.y, false, 0);
        else drawSprite(ctx, STAR, o.x, o.y, false, 0);
      }

      if (props.mob) {
        var mb = props.mob;
        if (mb.flat > 0) { ctx.fillStyle = PAL.K; ctx.fillRect(mb.x | 0, (mb.y + 5) | 0, 8, 2); }
        else if (mb.kind === 'goomba') drawSprite(ctx, GOOMBA, mb.x, mb.y, mb.dir < 0, 0);
        else if (mb.kind === 'koopa') drawSprite(ctx, KOOPA, mb.x, mb.y - 1, mb.dir < 0, 0);
        else drawSprite(ctx, SHELL, mb.x, mb.y, false, 0);
      }

      for (var si = 0; si < props.shots.length; si++) {
        ctx.fillStyle = (tick % 4 < 2) ? '#E5C068' : '#B54B43';
        ctx.fillRect(props.shots[si].x | 0, props.shots[si].y | 0, 2, 2);
      }

      if (props.fish) {
        var fs = props.fish;
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect((m.x + 11) | 0, (bar.top - 5) | 0, 1, Math.max(1, (fs.y - (bar.top - 5)) | 0));
        if (fs.caught) drawSprite(ctx, FISH, m.x + 8, fs.y, false, 0);
      }

      if (props.ufo) {
        var u = props.ufo;
        if (u.beam > 0) {
          var cx = u.x + 6, topY = u.y + 6, botY = Math.min(floorY, m.y + 13);
          ctx.fillStyle = 'rgba(100, 210, 255, 0.16)';
          for (var ly = topY; ly < topY + (botY - topY) * u.beam; ly++) {
            var hw = 3 + Math.round(((ly - topY) / Math.max(1, botY - topY)) * 5);
            ctx.fillRect((cx - hw) | 0, ly | 0, hw * 2, 1);
          }
        }
        drawSprite(ctx, UFO, u.x, u.y + Math.round(Math.sin(tick * 0.14)), false, 0);
      }

      if (m.show) {
        if (m.pose === 'chute') {
          ctx.fillStyle = '#B54B43'; ctx.fillRect((m.x + 1) | 0, (m.y - 6) | 0, 8, 2);
          ctx.fillStyle = 'rgba(255,255,255,.45)';
          ctx.fillRect((m.x + 2) | 0, (m.y - 4) | 0, 1, 4);
          ctx.fillRect((m.x + 7) | 0, (m.y - 4) | 0, 1, 4);
        }

        var isBig = m.bigTimer > 0;
        var sprite = isBig ? MB_IDLE : M_IDLE, rot = 0;
        if (m.pose === 'panic') sprite = (Math.floor(tick / 4) % 2 === 0) ? (isBig ? MB_PANIC1 : M_PANIC1) : (isBig ? MB_PANIC2 : M_PANIC2);
        else if (m.pose === 'climb') sprite = (Math.floor(tick / 6) % 2 === 0) ? (isBig ? MB_CLIMB1 : M_CLIMB1) : (isBig ? MB_CLIMB2 : M_CLIMB2);
        else if (m.pose === 'sit') sprite = isBig ? MB_SIT : M_SIT;
        else if (m.pose === 'roll' || m.pose === 'flip') { sprite = isBig ? MB_ROLL : M_ROLL; rot = Math.floor(tick / 3) % 4; }
        else if (!m.grounded) sprite = isBig ? MB_JUMP : M_JUMP;
        else if (Math.abs(m.vx) > 0.08) sprite = (Math.floor(tick / (m.pose === 'sprint' ? 4 : 7)) % 2 === 0) ? (isBig ? MB_RUN1 : M_RUN1) : (isBig ? MB_RUN2 : M_RUN2);

        if (isBig) {
          var bigY = (m.pose === 'roll' || m.pose === 'flip') ? (m.y | 0) : ((m.y - 4) | 0);
          drawSprite(ctx, sprite, (m.x - 1) | 0, bigY, m.dir < 0, rot);
        } else {
          drawSprite(ctx, sprite, m.x, m.y, m.dir < 0, rot);
        }

        if (m.bubbleTimer > 0 && m.bubble) {
          ctx.fillStyle = m.bubble === '♥' ? '#B54B43' : (m.bubble === '♪' ? '#8FA8BF' : '#C9A43B');
          var bx = (m.x + 4) | 0, by = (m.y - (isBig ? 10 : 6)) | 0;
          if (m.bubble === '!') { ctx.fillRect(bx, by, 1, 3); ctx.fillRect(bx, by + 4, 1, 1); }
          else if (m.bubble === '?') { ctx.fillRect(bx - 1, by, 3, 1); ctx.fillRect(bx + 1, by + 1, 1, 1); ctx.fillRect(bx, by + 2, 1, 1); ctx.fillRect(bx, by + 4, 1, 1); }
          else if (m.bubble === '♥') { ctx.fillRect(bx - 1, by + 1, 1, 1); ctx.fillRect(bx + 1, by + 1, 1, 1); ctx.fillRect(bx - 1, by + 2, 3, 1); ctx.fillRect(bx, by + 3, 1, 1); }
          else { ctx.fillRect(bx, by + 1, 1, 3); ctx.fillRect(bx + 1, by, 2, 1); ctx.fillRect(bx - 1, by + 3, 2, 2); }
        }
      }

      for (var i = 0; i < props.particles.length; i++) {
        var pt = props.particles[i];
        ctx.fillStyle = pt.c;
        ctx.fillRect(pt.x | 0, pt.y | 0, 1, 1);
      }
    }

    var tick = 0;
    function loop() {
      if (!document.hidden) {
        tick++;
        if (tick % 45 === 0) measure();
        ctx.clearRect(0, 0, gw, gh);
        runStory();
        updatePhysics(tick);
        drawAll(tick);
      }
      requestAnimationFrame(loop);
    }

    requestAnimationFrame(loop);
  }

  R.PixelArena = { init: init };
})(window.Radar);
