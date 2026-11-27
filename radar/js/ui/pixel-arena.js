/* ============================================================
   ui/pixel-arena.js · 列表底部趣味像素动画：经典马里奥 + UFO 彩蛋
   · 低饱和深灰暗夜配色，与终端界面融为一体
   · 马里奥沿像素砖道奔跑跳跃，周期性触发彩蛋：UFO 悬停并用牵引光束将其吸走
   ============================================================ */
(function (R) {
  'use strict';

  var GW = 180, GH = 48;
  var GROUND_Y = 41;

  /* 经典马里奥奔跑/站立帧 (12x14, 低饱和复古配色) */
  var MARIO_1 = [
    '...RRRRR....',
    '..RRRRRRRRR.',
    '..HHHSSE....',
    '.HSHSSSEEE..',
    '.HSHHSSSEEE.',
    '.HHSSSSHHHH.',
    '...SSSSSSS..',
    '..RRBRRR....',
    '.RRRBRRBRRR.',
    '.SSBBBBBBSS.',
    '..BBBBBBBB..',
    '..BBB..BBB..',
    '.HHH....HHH.',
    'HHHH....HHHH'
  ];

  var MARIO_2 = [
    '...RRRRR....',
    '..RRRRRRRRR.',
    '..HHHSSE....',
    '.HSHSSSEEE..',
    '.HSHHSSSEEE.',
    '.HHSSSSHHHH.',
    '...SSSSSSS..',
    '..RRBRRR....',
    '.RRRBRRBRRR.',
    '.SSBBBBBBSS.',
    '..BBBBBBBB..',
    '...BBB.BBB..',
    '..HHH...HHH.',
    '..HHHH..HHHH'
  ];

  /* 经典马里奥跳跃 / 被吸起帧 */
  var MARIO_JUMP = [
    '...RRRRR....',
    '..RRRRRRRRR.',
    '..HHHSSE....',
    '.HSHSSSEEE..',
    '.HSHHSSSEEE.',
    '.HHSSSSHHHH.',
    '...SSSSSSS..',
    '.RRRBRRBRRR.',
    'SSBBBBBBBBSS',
    '..BBBBBBBB..',
    '.HHH....HHH.',
    'HHHH....HHHH',
    '............',
    '............'
  ];

  /* 像素飞碟 UFO (18x8) */
  var UFO = [
    '......GGGGGG......',
    '....GGLLLLLLGG....',
    '..MMMMMMMMMMMMMM..',
    '.MMMMMMMMMMMMMMMM.',
    'MMDLMMDLMMDLMMDLMM',
    '.MMMMMMMMMMMMMMMM.',
    '...DDDD....DDDD...',
    '..................'
  ];

  var PAL = {
    R: '#A8423B', // 哑光砖红帽/衣
    B: '#3A4F7A', // 哑光牛仔蓝背带裤
    S: '#B89272', // 柔和肤色
    H: '#47382E', // 深棕头发/靴子
    E: '#1A1C20', // 眼睛/胡子
    G: '#5E6878', // 飞碟穹顶
    L: '#7C93A8', // 穹顶高光
    M: '#464B55', // 碟身金属灰
    D: '#252830'  // 碟身暗部
  };

  function drawSprite(ctx, rows, x, y) {
    for (var r = 0; r < rows.length; r++) {
      var line = rows[r];
      for (var c = 0; c < line.length; c++) {
        var ch = line[c];
        if (ch === '.') continue;
        ctx.fillStyle = PAL[ch] || '#888';
        ctx.fillRect((x + c) | 0, (y + r) | 0, 1, 1);
      }
    }
  }

  function drawGround(ctx) {
    ctx.fillStyle = '#242830';
    ctx.fillRect(0, GROUND_Y, GW, 1);
    ctx.fillStyle = '#181B21';
    for (var x = 0; x < GW; x += 6) {
      ctx.fillRect(x, GROUND_Y + 2, 4, 2);
      ctx.fillRect((x + 3) % GW, GROUND_Y + 5, 4, 2);
    }
  }

  function drawPipe(ctx, px) {
    ctx.fillStyle = '#2B3A32';
    ctx.fillRect(px, GROUND_Y - 10, 12, 10);
    ctx.fillRect(px - 1, GROUND_Y - 13, 14, 3);
    ctx.fillStyle = '#3B4F44';
    ctx.fillRect(px + 2, GROUND_Y - 10, 2, 10);
    ctx.fillRect(px + 1, GROUND_Y - 13, 2, 3);
  }

  function drawQuestionBlock(ctx, bx, by, hitOffset) {
    var y = by + hitOffset;
    ctx.fillStyle = '#554A38';
    ctx.fillRect(bx, y, 10, 10);
    ctx.fillStyle = '#3A3226';
    ctx.fillRect(bx + 1, y + 1, 8, 8);
    ctx.fillStyle = '#8C7A5B';
    ctx.fillRect(bx + 3, y + 2, 4, 1);
    ctx.fillRect(bx + 6, y + 3, 1, 2);
    ctx.fillRect(bx + 4, y + 4, 2, 1);
    ctx.fillRect(bx + 4, y + 6, 2, 1);
    ctx.fillRect(bx + 4, y + 8, 2, 1);
  }

  function init() {
    var cv = R.$('pixelArena');
    if (!cv) return;
    cv.width = GW;
    cv.height = GH;
    var ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    /* 状态机：run -> ufo_in -> beam -> abduct -> ufo_out -> respawn */
    var st = { mode: 'run', mx: -14, my: GROUND_Y - 14, ux: GW + 20, uy: 4, tick: 0, beam: 0 };
    var pipeX = 48, blockX = 96, blockY = GROUND_Y - 29;

    function resetRun() {
      st.mode = 'run';
      st.mx = -14;
      st.my = GROUND_Y - 14;
      st.ux = GW + 24;
      st.uy = 4;
      st.tick = 0;
      st.beam = 0;
    }

    function frame() {
      if (!document.hidden) {
        st.tick += 1;
        ctx.clearRect(0, 0, GW, GH);
        drawGround(ctx);
        drawPipe(ctx, pipeX);

        var blockBump = 0;
        var sprite = MARIO_1;
        var showMario = true;
        var showUfo = false;

        if (st.mode === 'run') {
          st.mx += 0.65;
          var jumpY = 0;
          /* 跳过水管 */
          if (st.mx > pipeX - 16 && st.mx < pipeX + 16) {
            var p = (st.mx - (pipeX - 16)) / 32;
            jumpY = -Math.round(Math.sin(p * Math.PI) * 16);
            sprite = MARIO_JUMP;
          } else if (st.mx > blockX - 10 && st.mx < blockX + 12) {
            /* 顶一下问号砖块 */
            var q = (st.mx - (blockX - 10)) / 22;
            jumpY = -Math.round(Math.sin(q * Math.PI) * 9);
            if (q > 0.35 && q < 0.75) blockBump = -2;
            sprite = MARIO_JUMP;
          } else {
            sprite = (Math.floor(st.tick / 7) % 2 === 0) ? MARIO_1 : MARIO_2;
          }
          st.my = GROUND_Y - 14 + jumpY;

          /* 跑到右侧开阔区触发 UFO 彩蛋 */
          if (st.mx >= 126) {
            st.mode = 'ufo_in';
            st.my = GROUND_Y - 14;
            st.ux = GW + 18;
            st.uy = 4;
          }
        } else if (st.mode === 'ufo_in') {
          showUfo = true;
          var targetUx = st.mx - 3;
          st.ux += (targetUx - st.ux) * 0.08;
          if (Math.abs(st.ux - targetUx) < 0.8) {
            st.ux = targetUx;
            st.mode = 'beam';
            st.tick = 0;
          }
        } else if (st.mode === 'beam') {
          showUfo = true;
          st.beam = Math.min(1, st.tick / 18);
          if (st.tick > 22) {
            st.mode = 'abduct';
            st.tick = 0;
          }
        } else if (st.mode === 'abduct') {
          showUfo = true;
          st.beam = 1;
          st.my -= 0.45;
          /* 悬空挣扎交替切帧 */
          sprite = (Math.floor(st.tick / 5) % 2 === 0) ? MARIO_JUMP : MARIO_1;
          if (st.my <= st.uy + 5) {
            showMario = false;
            st.mode = 'ufo_out';
            st.tick = 0;
          }
        } else if (st.mode === 'ufo_out') {
          showUfo = true;
          showMario = false;
          st.beam = Math.max(0, 1 - st.tick / 12);
          if (st.tick > 14) {
            st.ux -= 1.8;
            st.uy -= 0.45;
          }
          if (st.ux < -24) resetRun();
        }

        drawQuestionBlock(ctx, blockX, blockY, blockBump);

        /* 牵引光束 */
        if (showUfo && st.beam > 0) {
          var bxCenter = st.ux + 9;
          var topY = st.uy + 7;
          var botY = Math.round(topY + (GROUND_Y - topY) * st.beam);
          ctx.fillStyle = 'rgba(100, 210, 255, 0.12)';
          for (var ly = topY; ly < botY; ly++) {
            var halfW = 3 + Math.round(((ly - topY) / Math.max(1, GROUND_Y - topY)) * 6);
            ctx.fillRect(bxCenter - halfW, ly, halfW * 2, 1);
          }
        }

        if (showMario) drawSprite(ctx, sprite, st.mx, st.my);
        if (showUfo) drawSprite(ctx, UFO, st.ux, st.uy + Math.round(Math.sin(st.tick * 0.12)));
      }
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  R.PixelArena = { init: init };
})(window.Radar);
