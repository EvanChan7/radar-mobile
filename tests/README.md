# 竞价模型回归测试

运行环境：Node.js 18 或更高版本（仅测试，无需安装第三方依赖）。

在项目根目录执行：

```sh
sh tests/run-auction-smoke.sh
```

测试覆盖：竞价证据缺失与盘口边界、静态分数封顶、开盘验证与翻脸锁定、P25 时间戳、E7 延迟回填、9:40/15:00 日志补录、指数与股票代码冲突、历史日线并发隔离及失败退避。

这些是隔离环境下的合成数据回归测试，不代表实盘收益率、信号命中率或东财服务器的在线可用性测试。

## 波段信号灯逐值比对

`radar/js/model/wave-indicator.js` 是从 K 线页（`kline/src/js/03-indicators.js`）移植过来的，两套实现在同一份日线上必须输出完全相同的信号。

```sh
node tests/wave-parity.js                              # 合成数据边界（趋势 / 预热不足 / 极短序列）
node tests/wave-parity.js /tmp/sh600519.rows.json      # 真实日 K（腾讯 qfqday 原始行数组）
```

真实日 K 可以用下面这条取下来：

```sh
curl -s "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,260,qfq" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const n=j.data.sh600519;require('fs').writeFileSync('/tmp/sh600519.rows.json',JSON.stringify(n.qfqday||n.day))})"
```

## 设备使用统计（stats/）

`radar/js/core/usage.js` 匿名上报设备 ID → ntfy.sh 公共 topic → `.github/workflows/device-usage.yml` 每 15 分钟调用 `scripts/sync-devices.mjs`，合并进 `stats/devices.json`（机器读）与 `stats/README.md`（设备清单报表）。

```sh
node tests/device-usage.js    # 脏消息过滤 / 合并幂等 / 注入净化 / CLI 端到端（本地模拟 ntfy，不联网）
```
