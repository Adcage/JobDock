# 测试说明

所有测试都会**启动一个独立的临时浏览器配置**（`tests/.tmp/.profile-*`），不会影响你日常使用的浏览器，也不会动你的真实简历。

## 跑起来

```bash
# 有 package.json，也可以直接 npm test
npm test

# 或者直接用 node
node tests/run-all.mjs

# 只跑某几套
node tests/run-all.mjs ui iframe

# 单独跑一套
node tests/suites/ui.mjs
```

退出码 `0` = 全过，非 `0` = 有失败。

## 前置条件

- Node 18+
- 本机装有 Edge（路径写在每个套件顶部的 `EDGE` 常量里，默认 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）
- 扩展源码默认取仓库根目录（各套件从脚本位置自动推导），也可用环境变量 `AF_EXT` 指向别处
- Edge 路径会自动在 64 位 / 32 位默认位置里找，找不到可用环境变量 `AF_EDGE` 指定

## 六套测试

| 套件 | 文件 | 覆盖内容 | 规模 |
|---|---|---|---|
| `e2e` | `suites/e2e.mjs` | 端到端冒烟：打开页面 → 点字段 → 点目标 → 校验值 | 29 项 |
| `fields` | `suites/fields.mjs` | **逐字段全量**：简历里每个有值的字段都单独填一遍 | 124 字段 + 33 项 |
| `picker` | `suites/picker.mjs` | 日期格式变体、原生 select 三种匹配、四种自定义下拉 | 16 项 |
| `advanced` | `suites/advanced.mjs` | 日期面板跨年导航、日期区间、省市区级联 | 8 项 |
| `ui` | `suites/ui.mjs` | 悬浮球、标签排版、左侧导航、拖拽调尺寸、右键隐藏、取点模式 | 88 项 |
| `iframe` | `suites/iframe.mjs` | TinyMCE（同源 iframe）写入、iframe 内按钮不被拦截 | 14 项 |

合计 **188 项断言 + 124 个字段**。

## 测试数据

`fixtures/resume.fixture.json` —— **合成的假简历**（张小明 / 示例大学 / 示例科技…），与任何人的真实信息无关。

每个套件启动后会把这份数据写进临时浏览器配置的 `chrome.storage.local`，因为扩展现在只从 storage 读简历（仓库里不含真实数据）。

想改测试数据直接改这个文件即可，改完重跑。

## 目录

```
tests/
├── run-all.mjs          总入口
├── suites/              6 套测试
├── pages/
│   ├── form.html        模拟网申表单（e2e 用）
│   └── selfcheck.html   自检页（在你真实浏览器里验证用）
├── tools/
│   ├── shot.mjs         用 CDP 截侧边栏/悬浮球/右键菜单/拖拽热区的图
│   ├── serve.mjs        自检页服务（接收页面回传，写 tests/output/report.log）
│   └── diagnose.js      粘到 DevTools 控制台的控件诊断脚本
├── fixtures/
│   └── resume.fixture.json
├── output/              截图与回传日志（gitignore）
└── .tmp/                临时浏览器配置（gitignore）
```

## 在真实浏览器里做一次自检

`pages/selfcheck.html` 可以在你**日常使用的浏览器**里验证扩展是否正常（不需要开调试端口）：

```bash
node tests/tools/serve.mjs
# 然后在浏览器打开 http://127.0.0.1:8777/selfcheck.html
# 按页面提示点 3 下，页面会把结果回传到 tests/output/report.log
```

## 排查某个控件填不进去

`tools/diagnose.js` 是给页面用的（不依赖扩展）。在出问题的页面按 F12 → Console → 粘贴整个文件 → 回车 → 点那个控件，它会打印控件类型、是否在 iframe 里、以及一次写入测试的结果。
