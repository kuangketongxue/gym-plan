# AGENTS.md — 健身课表（gym-plan）

## 这是什么

单文件静态网页：固定课表（周三上半身 / 周六下半身）+ 现场打勾记录 + JSON 导出，手机/电脑自适应，
可装成 PWA，断网可用。线上 https://gym-plan-ski.pages.dev/ 。

## 怎么跑 / 怎么发

- 本地看：`python -m http.server` 或 `npx serve`，打开 `public/index.html`（必须先起服务，`file://` 下 Service Worker 不生效）。
- 发布：本项目 **没有 GitHub 自动部署**，push 只会更新仓库，线上要另外发。
  ```bash
  set -a; . ~/.workbuddy/.secrets/tokens.env; set +a
  node <wrangler>/bin/wrangler.js pages deploy public --project-name=gym-plan --branch=main --commit-dirty=true
  ```
  项目名是 `gym-plan`（域名是 `gym-plan-ski.pages.dev`，按域名猜会 8000007）。只发 `public/`，别发仓库根。
- 线上核对：`curl` 取 `sw.js` 与 `index.html`，和仓库 `public/` 比 md5；版本徽标在 `index.html` 的 `.kicker`（`v19.5`）。

## 结构

| 路径 | 作用 |
|---|---|
| `public/index.html` | 全部逻辑（约 77 KB）：`PHOTOS` 图路径表、`DATE_OVERRIDE` 临时换课、打卡与持久化、SW 注册 |
| `public/sw.js` | Service Worker：`CORE` 预缓存 + `IMAGES` 预热清单 + 离线回退 |
| `public/img/*.webp` | 封面 `hero` + 器械图 55 张（`l`=下半身 `s`=拉伸 `u`=上半身） |
| `build_plan_v15.py` | 生成 HTML 的辅助脚本（历史工具，非必跑） |
| `tools/offline-deadnet-test.mjs` | 离线能力回归，见 `tools/README.md` |

## 四条硬约束（不遵守会返工）

1. **改页面必换缓存名**：`sw.js` 的 `CACHE`（如 `gym-plan-v195`）必须跟着版本走，否则 Cache-First 让用户永远看旧页 ——「部署成功但线上是旧的」都是这个原因。
2. **图片清单三处要同步**：`public/img/` 文件、`sw.js` 的 `IMAGES`、`index.html` 的 `PHOTOS`。加图/换图漏一处就离线缺图。
3. **离线验收用真断网**：`node tools/offline-deadnet-test.mjs --dir public --port 8907 --cdp 9351`。
   不要用 CDP 的 `offline:true` 模拟（对 SW 的 fetch 无效，会假绿）；统计前必须先滚动，否则 lazy 图没请求会被算成加载失败。
4. **以线上为基线**：改之前先 `curl` 线上版本，确认本地、仓库、线上三方一致再动手；历史上出现过「本地 > 线上 > 仓库」三面漂移。

## 当前状态（2027-01-02）

v19.5 已上线，仓库 main `c7a44a8` 与线上字节一致。离线图片问题已修：首次联网后后台预热 55 张图，
断网重载 49 张动作图全出，未预热完时显示中性占位图。
