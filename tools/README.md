# tools/ · 离线能力回归

`offline-deadnet-test.mjs` —— 离线图片能力的验收脚本。

```bash
node tools/offline-deadnet-test.mjs --dir public --port 8907 --cdp 9351
```

它做的事：本地起静态服务 → 用 Chrome（独立临时 profile）打开一次，等 Service Worker 把 55 张器械图预热完
→ **直接把服务器关掉**（真断网，Service Worker 也拿不到网）→ 重载页面 → 统计 49 张动作图是否全部渲染
→ 再把一张图从缓存里删掉，确认占位图（320×200 中性灰）能正常显示而不是破图。

期望输出：`imgCached: 55`、`netDead: "http 408"`、`offline.ok: 49 / total: 49`、`brokenCount: 0`、`placeholder: {w:320,h:200}`。

## 为什么不用 CDP 断网模拟

`Network.emulateNetworkConditions({offline:true})` 只作用在页面 target 上，Service Worker 自己的 `fetch()`
不受影响 —— 用它测会得出「图片照常加载」的假绿。判断离线能力必须让网络真的死掉（关服务器 / 拔网）。

另一个坑：`loading="lazy"` 的图不滚动就永远不请求，统计前必须先滚一遍，否则会把「没请求」算成「加载失败」。
