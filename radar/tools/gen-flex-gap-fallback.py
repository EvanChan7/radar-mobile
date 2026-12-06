#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 iOS 14.0–14.4 的 flex-gap 兜底规则（margin 版）。

背景：Safari 14.0 支持 grid 的 gap，但不支持 flex 的 gap（iOS 14.5 / Safari 14.1 才加）。
全站间距写在 gap 上，14.2 上会全部贴死；`@supports (gap:0)` 在 Safari 14 是伪支持，
所以运行时由 index.html 里的探针量一次真实排版，给 <html> 打 no-flex-gap。

用法（在 radar_split_mobile 目录下）：
    python3 radar/tools/gen-flex-gap-fallback.py                 # 生成两份兜底文件
    python3 radar/tools/gen-flex-gap-fallback.py --diff          # 只打印，不落盘

规则：flex + gap 的容器 → `:where(.no-flex-gap) SEL > * + *{margin-left:N}`；
      列向 → margin-top；flex-wrap:wrap → `> *{margin-right/bottom}`（不产生行首缩进）。
      `:where()` 把类选择器权重归零，只补 margin，不影响现代浏览器。

⚠️ 改完间距要重新跑一次；生成结果里手写的例外（如 .wl-kline-corner 的 -1px）要保留在
   文件末尾的「手工校正」段，重跑后追加回去。
"""
import re, sys, os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # radar_split_mobile/

TARGETS = [
    ("radar/css/compat-ios14.css",
     ["radar/css/base.css", "radar/css/layout.css", "radar/css/watchlist.css",
      "radar/css/radar-card.css", "radar/css/modal.css"],
     """/* ============================================================
   compat-ios14.css · iOS 14.0 ~ 14.4（Safari 14.0）兜底
   ------------------------------------------------------------
   为什么单独一个文件：Safari 14.0 支持 grid-gap，但**不支持 flex 的 gap**
   （14.1 才有）。全站 flex 容器的间距都写在 gap 上，14.0 下会全部塌成 0：
   图标贴着文字、胶囊黏在一起、卡片互相挤压 —— 这就是 iPhone 12 / iOS 14.2
   上「没法用」的主因之一。

   做法：index.html 里一段 feature-detect（见 <head> 内联脚本）量一次
   display:flex + gap 是否生效，不生效就给 <html> 加 no-flex-gap；
   这里用 :where() 把类选择器权重归零，只补 margin，不影响现代浏览器。

   改间距请先改原文件的 gap，然后重跑：
       python3 radar/tools/gen-flex-gap-fallback.py
   ============================================================ */
""",
     """
/* 手工校正 1：名称行尾那枚 8px 的「可看 K 线」小角标。原文靠 gap:6 再叠 margin-left:-1
   得到 5px 的贴合距离；兜底模式里 gap 是 0，所以这里直接补 5px（6-1），
   两种模式下实测都是 5px。 */
:where(.no-flex-gap) .wl-name-row > .wl-kline-corner { margin-left: 5px; }

/* 手工校正 2：.m-tabs 的第一个孩子是绝对定位的滑动指示器（.m-tab-glider），它不参与
   flex 排布，但 `* + *` 会把紧随其后的「自选」误判成第二项、多给一份左边距
   （实测底栏因此宽了 4px、左侧内距变成 8px）。这里把它撤掉。 */
:where(.no-flex-gap) .m-tabs > .wl-group { margin-left: 0; }
"""),
    ("kline/src/css/03-compat.css",
     ["kline/src/css/01-base.css", "kline/src/css/02-components.css"],
     """/* ============================================================
   03-compat.css · iOS 14.0 ~ 14.4（Safari 14.0）兜底
   ------------------------------------------------------------
   同 radar/css/compat-ios14.css：14.0 没有 flex gap，只有 grid gap。
   本页 <head> 内联脚本量一次 flex+gap 是否生效，不生效才加 no-flex-gap。
   改间距先改 01/02，然后重跑：
       python3 radar/tools/gen-flex-gap-fallback.py
   ============================================================ */
""",
     """/* 手工校正 1：#chartHead 在 02-components 的后段被整体改成竖排（flex-direction:column，
   后面只改了 gap 没改方向），生成器按先出现的横排规则补了 margin-right —— 这里撤掉，
   改成上下间距。少补这一条的话，工具条每一行都会被多挤 14px、右侧到不了边。 */
:where(.no-flex-gap) #chartHead > * { margin-right: 0; margin-bottom: 0; }
:where(.no-flex-gap) #chartHead > * + * { margin-top: 6px; }
@media (max-width: 600px) { :where(.no-flex-gap) #chartHead > * + * { margin-top: 8px; } }

/* 手工校正 2：这几个子项原本靠 margin-left:auto 贴住右边缘，兜底补的 margin-left
   会把它覆盖成固定值（按钮就不再贴右）。加回来。 */
:where(.no-flex-gap) .scHead > .scInfo,
:where(.no-flex-gap) .scSum > .took,
:where(.no-flex-gap) #chartHead .chRow > #helpBtn,
:where(.no-flex-gap) #chartHead .chRow > .chip-toggle { margin-left: auto; }
"""),
]


def match_brace(src, i):
    d = 0
    while i < len(src):
        if src[i] == '{':
            d += 1
        elif src[i] == '}':
            d -= 1
            if d == 0:
                return i
        i += 1
    return len(src) - 1


def parse(src):
    src = re.sub(r'/\*.*?\*/', '', src, flags=re.S)
    rules, stack = [], []
    i = start = 0
    while i < len(src):
        c = src[i]
        if c == '{':
            prelude = re.sub(r'\s+', ' ', src[start:i]).strip()
            if prelude.startswith('@'):
                stack.append(prelude)
                start = i + 1
            else:
                j = match_brace(src, i)
                media = ' '.join(s for s in stack
                                 if s.startswith('@media') or s.startswith('@supports'))
                rules.append((media or None, prelude, src[i + 1:j]))
                i = j + 1
                start = i
                continue
        elif c == '}':
            if stack:
                stack.pop()
            start = i + 1
        i += 1
    return rules


def decls(body):
    d = {}
    for part in body.split(';'):
        if ':' in part:
            k, v = part.split(':', 1)
            k, v = k.strip(), v.strip()
            # 同一规则里 `display:flex` 和 `display:none`（配合 .show 用）两段都要保留
            d[k] = (d[k] + ' ' + v) if k in d else v
    return d


def build(files, prefix=':where(.no-flex-gap)'):
    parsed = [(f, parse(open(os.path.join(ROOT, f), encoding='utf-8').read())) for f in files]
    known, wraps = set(), set()
    for _f, rules in parsed:
        for _m, sel, body in rules:
            d = decls(body)
            if 'flex' in d.get('display', '') and 'gap' in d:
                key = re.sub(r'\s+', ' ', sel).strip()
                known.add(key)
                if d.get('flex-wrap') == 'wrap':
                    wraps.add(key)
    out = []
    for _f, rules in parsed:
        for media, sel, body in rules:
            d = decls(body)
            if 'grid' in d.get('display', ''):
                continue
            disp = d.get('display', '')
            key = re.sub(r'\s+', ' ', sel).strip()
            if 'flex' not in disp and not (disp == 'none' and 'flex-direction' in d):
                if key not in known:
                    continue          # @media 里只改了 gap 的覆盖规则，也要补
            gap = d.get('gap')
            if not gap:
                continue
            vals = gap.replace('!important', '').split()
            if not vals or all(v in ('0', '0px', 'normal') for v in vals):
                continue
            row = vals[0]
            col = vals[1] if len(vals) > 1 else row
            vertical = 'column' in d.get('flex-direction', 'row')
            wrap = d.get('flex-wrap') == 'wrap' or key in wraps
            if '::' in key or key.startswith('@'):
                continue
            s = prefix + ' ' + key
            if vertical:
                rule = '%s > * + * { margin-top: %s; }' % (s, row)
            elif wrap:
                rule = '%s > * { margin-right: %s; margin-bottom: %s; }' % (s, col, row)
            else:
                rule = '%s > * + * { margin-left: %s; }' % (s, col)
            out.append(media + ' { ' + rule + ' }' if media else rule)
    return out


def main():
    diff = '--diff' in sys.argv
    for out_file, sources, header, footer in TARGETS:
        body = '\n'.join(build(sources))
        text = header + body + '\n' + footer
        path = os.path.join(ROOT, out_file)
        print('%s → %d 条规则' % (out_file, text.count('no-flex-gap) ')))
        if not diff:
            open(path, 'w', encoding='utf-8').write(text)


if __name__ == '__main__':
    main()
