# 需求文档 — 代码块语言统一（siyuan-codeblock-lang-normalizer）

> 版本基线：**v1.1.0**（2026-12-31）。本文档把项目从立项到上架的整个过程、最终需求、实现决策、已知限制与后续待办整理成一份可供继续开发的规格说明。
> 相关文件：`README.zh-CN.md` / `README.md`（用户向说明）、`src/*.js`（源码）、`tests/*.test.mjs`（测试）。
> 变更：v1.0.0 只有指定语言与自动识别两种模式；v1.1.0 新增**语言映射模式（mapped）**（完成 T1、解决 T11），见 §3.6、§4.8。

---

## 1. 背景与目标

### 1.1 问题
思源笔记用户在长期写笔记（尤其嵌入式开发类笔记）时，同一个笔记本里的代码块语言标识（fence info string）常常不一致：有的写 `shell` 有的写 `bash`，有的把 C 代码标成 `plaintext`，有的干脆没有语言。手动逐个修改成本高、容易漏。

### 1.2 目标
开发一个思源笔记插件，**一次操作把选定范围内所有代码块的语言统一改为指定语言**，并能按用户选择**自动推断每个代码块最匹配的语言**、或**按自定义映射表逐类改写**，让旧笔记的代码高亮恢复正常。

### 1.3 非目标（当前不做）
- ~~不提供「自定义语言映射表」（如 `shell→bash` 规则表）~~：v1.0.0 未提供，v1.1.0 已作为第三种模式「语言映射」实现（见 §3.6、T1）。
- 不做跨工作空间 / 云端批量处理；不修改代码块正文内容。
- 不支持手机端 / 移动端前端（`frontends` 仅 `desktop`、`browser-desktop`）。
- 语言映射只做「源语言 → 目标语言」的整块查表，不提供正则 / 条件匹配、不改写正文、不支持链式（A→B 的产物不会在同一次运行里再被 B→C 命中）。

---

## 2. 硬性约束（必须始终遵守）

| 编号 | 约束 | 说明 |
| --- | --- | --- |
| C1 | **只走内核 API** | 所有读写通过公开插件 API 与内核 HTTP 接口（`/api/query/sql`、`/api/notebook/lsNotebooks`、`/api/block/getBlockDOMs`、`/api/block/batchUpdateBlock`）。禁止 `fs`/Electron 直接改文件，禁止直接改 `.sy`、数据库或数据目录。 |
| C2 | **零第三方运行时依赖** | 插件入口 `index.js` 为单文件 CommonJS 包，只 `require("siyuan")`；构建脚本 `scripts/*.mjs` 也零依赖。 |
| C3 | **纯公共 Plugin API 入口** | 通过 `addIcons` / `addCommand` / `addTopBar` / `eventBus.on("open-menu-doctree")` 接入。 |
| C4 | **UI 文本全部进 i18n** | `i18n/zh-CN.json` 与 `i18n/en.json` 键集合必须完全一致（107 键），构建脚本会校验；`src/i18n-fallback.js` 由构建自动生成，禁止手改。 |
| C5 | **图标用 SVG，禁用 emoji** | 所有图标为手绘 24×24 线性 SVG，经 `addIcons` 注册；菜单/顶栏/对话框均用 `<use>` 引用。 |
| C6 | **不伤数据** | 只提交 SQL 查出的 `type='c'` 代码块；保留块的 IAL（书签、命名、自定义属性、样式、行号等）；插件自身数据只通过 `loadData` / `saveData` 读写。 |
| C7 | **不自动安装/启用** | 本地生成的 `package.zip` 不得擅自装进用户真实环境；验证只在临时工作空间进行。 |
| C8 | **真实工作空间只读** | 用户的 `F:\SiYuanData` 及其真实内核（端口 6806）绝不写入、绝不杀进程。 |
| C9 | **提交/发布需明确授权** | 仅在用户明确要求时才 `git commit` / `push` / 发 Release / 提集市 PR。v1.0.0 的提交、发布与集市 PR 已获授权并完成；v1.1.0 仅获授权提交并推送 `main`（未发 Release、未改集市 PR）。 |
| C10 | **凭证安全** | 任何 token（Git Credential Manager 中的 `gho_` 凭证等）不得打印、写入仓库或记忆文件。 |

---

## 3. 用户旅程与功能需求

### 3.1 入口（三种，打开同一个对话框）
| 入口 | 触发 | 作用范围 |
| --- | --- | --- |
| 文档树右键菜单 | 右键笔记本 / 文档 / 多选项 → **插件 → 统一代码块语言…** | 所选项（笔记本、若干文档，或混合） |
| 顶栏按钮 | 顶栏右侧代码块图标（`position: "right"`，悬停提示「统一代码块语言」） | 当前打开的文档 |
| 命令面板 / 快捷键 | 命令「统一代码块语言」，默认 `⌥⌘L`（可在 设置 → 快捷键 修改） | 当前打开的文档 |

- 同一时间只允许一个对话框；未打开文档时点顶栏/快捷键给出提示 `errorNoEditor`；无有效目标时提示 `errorNoTarget`。
- 文档树事件 `open-menu-doctree` 载荷在思源 3.5.x / 3.8.x / 3.9.x 形态不同，必须全部兼容（见 §4.4）。

### 3.2 处理范围（targets）
- **笔记本**：该笔记本下全部文档的所有代码块。
- **文档**：可选「包含子文档」开关（默认开）。开启时递归包含所有后代文档。
- **多选**：可同时混选笔记本与文档；去重与覆盖裁剪规则：
  - 已选笔记本内的文档自动去重；
  - 递归文档目标的后代文档自动去重（依据 `path` 前缀）。
- **关闭的笔记本**：不参与查询，对话框顶部给出提示（`closedNotebook`），若只有关闭的笔记本则显示空态并提示先打开。
- **加密笔记本**：给出温和提示（`encryptedWarning`），不阻止操作。
- **无效 id**：忽略并在统计里计入 `skipped`（提示 `skippedTargets`）。
- 切换「包含子文档」或模式时重新统计文档数、代码块数与语言分布。

### 3.3 对话框状态机
```
loading ──► ready ──► running ──► done
   │          │  ▲                  │
   ├──► error │  └── 切换 includeSubdocs 重新加载
   └──► empty
```
- `loading`：读取笔记本列表 + SQL 统计（刷新时显示 `refreshing`）。
- `empty`：范围内没有代码块（`noneBlocks`），或仅选中关闭的笔记本。
- `error`：查询失败 / 网络失败 / 结果 `truncated`（代码块过多）/ 空目标；提供「重试」按钮重新加载。
- `ready`：显示范围标签、提示条、统计芯片、目标语言选择区（分段按钮三选一：指定语言面板 / 自动识别面板 / 语言映射面板）、底部主按钮。
- `running`：进度条 + 阶段文字（`reading` 读取 / `writing` 更新）+ `已处理 n / total` + 计数；**运行期间禁止关闭对话框**（`beforeClose` 返回 `!busy`，并包裹 `dialog.destroy`，3.9+ 与 3.5.x 都生效）：点击关闭只在底部闪现 `busyCloseHint`。
- `done`：结果页（指标 / 失败列表 / 重试 / 关闭）。

### 3.4 指定语言模式（fixed）
1. 顶部显示「处理范围」标签（最多 4 个，多出显示 `moreTargets`）与「包含子文档」开关。
2. 「待处理的代码块」显示总数、文档数与语言分布芯片；点击某个语言芯片可直接把它设为目标语言（`pickStatHint`）。
3. 目标语言选择器：
   - 常用语言（`COMMON_LANGUAGES` 21 个，顺序固定）在前；
   - 「更多」为宿主 `window.hljs.listLanguages()` + 别名（`ALIAS_LANGUAGES`）+ 渲染语言（`RENDER_LANGUAGES`），按字典序去重；
   - 支持搜索/过滤（精确 > 前缀 > 子串排序）；
   - 允许输入自定义语言名，必须匹配 `^[A-Za-z0-9][A-Za-z0-9_+#.\-]{0,31}$`（不合法给出 `customInvalid`）；不合法时主按钮禁用并提示 `pickLanguageHint`。
   - 选中渲染语言（mermaid / echarts / abc / graphviz / flowchart / plantuml / infographic）时显示 `renderNote` 提示：将以渲染节点保存，由前端绘制。
4. 点击「开始修改」：已是目标语言的代码块自动跳过（计入 `skipped`）。
5. 结果页：已修改 / 已是目标语言 / 失败 三个指标 + 耗时；全为已是目标语言时显示 `alreadyTarget`；失败项列出（文档 · 第 n 个代码块 + 原因：读取失败 / 解析失败 / 不存在或不可访问 / 写入失败），最多列出 50 条（`MAX_FAILURE_DETAILS`），其余折叠提示；若有失败或未处理（pending）项，显示「重试」按钮只重跑这部分。

### 3.5 自动识别模式（auto）
- 入口：目标语言区的分段按钮切换到「自动识别」。若宿主缺少 `window.hljs`（或缺少 `highlight`/`getLanguage`），按钮禁用并显示 `autoUnavailable`；只读模式下也禁用。
- 就绪面板列出四条规则说明（`autoPoint1..4`）与主按钮「识别并修改」。
- 语义（**重要**）：
  - 对每个代码块推断目标语言；**已是该语言** → 跳过（`skipped`，结果页标签「已是匹配语言」`resultSkippedAuto`）。
  - **无法判断** → 保持原样，计入「未识别」（`undetermined`），不写入。
  - **有把握** → 写回推断出的语言；推断为 `plaintext` 也是有效写入（命令输出、编译/链接诊断、转储、自然语言说明等非代码文本）。
  - **渲染语言 / 渲染节点**（`render-node` 或当前语言属于 `RENDER_LANGUAGES`）→ 保持不变（视为渲染选择而非语法猜测）。
  - 空代码块保持原样（`undetermined`）。
  - 推断函数返回非法语言名时永不写入（视为无法判断）。
- 结果页：**已修改 / 已是匹配语言 / 未识别 / 失败** 四个指标（`.cbn-metrics--4`）；未识别数量 > 0 时显示说明 `resultUndeterminedNote`；若有修改，显示「已修改的语言分布」（`autoDistTitle`）；全部已匹配时显示 `autoNothingToChange`；失败/未处理可重试。
- 自动识别依赖宿主 highlight.js（仅桌面端与浏览器桌面端）；组件缺失时自动模式不可用，固定模式不受影响。

### 3.6 语言映射模式（mapped，v1.1.0）
- 入口：目标语言区的分段按钮第三项「语言映射」（`data-mode="mapped"`，图标 `iconCbnMap`）；不依赖 hljs，始终可用（只读模式下主按钮仍禁用）。
- 规则语法：文本框（`data-role="mapinput"`，`wrap="off"`）每行一条 `源语言 = 目标语言`；空行忽略；按**第一个** `=` 分割，两侧 trim。源语言匹配**不区分大小写**（`JS` 与 `js` 视为同一源语言，`languageKey` 小写归一），目标语言按用户输入原样写入。两侧都必须满足 `LANGUAGE_PATTERN`（`^[A-Za-z0-9][A-Za-z0-9_+#.\-]{0,31}$`）。
- 实时校验（`core.checkMappingDraft`）：每次输入立即校验并给出行号（1-based）；错误类型与文案键：
  - `format`（没有 `=`）→ `mapErrFormat`
  - `invalidFrom` → `mapErrInvalidFrom`
  - `invalidTo` → `mapErrInvalidTo`
  - `self`（源与目标相同，按小写比较）→ `mapErrSelf`
  - `duplicate`（同一源语言第二次出现，按小写比较）→ `mapErrDuplicate`（带 `key` 占位符）
  - 一行同时有多种问题时优先级：parse 错 > self > duplicate。出错时文本框标红（`aria-invalid="true"`）、`mapdyn` 区显示错误、主按钮禁用。`normalizeMapping` 对保存/载入的数据做同样清洗（丢弃非对象、空、以 `=` 开头、自映射、重复，首次优先）。
- 命中预览：有效规则时基于当前范围统计（`core.mappingSummary(stats, rules)`）：逐条规则显示 `from → to count`（0 命中置灰 `.cbn-chip--none`）；有命中显示 `mapSummary`（`${hits} 个代码块命中映射（共 ${count} 条规则）`），无命中显示 `mapSummaryNone`；无规则显示 `mapEmptyHint`。草稿未保存时用草稿规则算预览（`mapPreview`），已保存时用 `mapSummary`。
- 主按钮：文案 `startMapped`（「按映射修改」/ "Apply map"）。禁用条件：只读；草稿无效；规则数为 0（提示 `mapNeedRules`）；有效规则命中数为 0（提示 `mapNoMatch`）。
- 持久化：规则保存在插件数据中（`this.loadData("langMapping")` / `this.saveData("langMapping", rules)`，宿主写入 `data/storage/petal/<name>/langMapping`，**无扩展名**，内容为 `[{from,to},…]`；`loadData` 也兼容 `{rules:[…]}` 形态）。保存时机：有效且已修改的输入停顿 1.5 秒防抖保存；失焦时保存；切换到其他模式离开映射时保存；开始运行前保存；关闭对话框（取消 / 完成）前保存。`plugin._saveMapping` 规范化后以 Promise 链串行写入；对话框 `persistMapping` 用递增序号 `mapSaveSeq` 丢弃过期响应，避免回写旧值。状态在 `mapdyn` 区显示：`mapSaved`（已保存）/ `mapUnsaved`（有未保存的修改）/ `mapSaveFailed`（保存失败，本次对话框内仍按草稿运行）。下次打开对话框或重启思源时由 `onload` 的 `loadData` 自动载入并规范化。
- 运行语义：`engine.applyLanguage(api, blocks, langFn, {mode: "mapped", …})`；每个块按其**当前语言**查表（`core.mapLanguage(rules, current)`）：
  - 无规则 / 当前语言为空 → 保持原样，计入 `skipped`（结果页标签「未命中映射」`resultSkippedMap`）；
  - 有规则但已是目标语言 → 同样计入 `skipped`；
  - 有规则且不同 → 改写为目标语言（含渲染语言与普通代码块互转）；
  - DOM 无法解析 → `parse` 失败，不调用映射函数；映射函数返回非空但非法的语言 → `parse` 失败不写入；映射函数抛异常 → 视为无规则、计入 `skipped`。
- 结果页：三个指标**已修改 / 未命中映射 / 失败**（`.cbn-metrics` 3 列）；有修改时显示已修改的语言分布（`autoDistTitle`）；全部命中块都已是目标语言时显示 `mapNothingToChange`；失败 / 未处理可重试（沿用 mapped 模式与草稿规则）。
- 进度计数（`progressCountsMap`）：`已修改 x · 跳过 y · 失败 z`；`onProgress` 载荷带 `mode: "mapped"`，无 `undetermined`。
- 对话框内按键：textarea 内按 Enter 不触发表单提交（`keydown` 拦截，换行正常）。

### 3.7 进度与结果文案（i18n 键）
- 关键指标标签长度约束：英文标签需 ≤ 约 13 个字符（结果页指标格内宽约 111px；`resultSkippedAuto` 已由 "Already the best match" 缩短为 "Already matched"；`resultSkippedMap` = "Not in map"，10 字符）。
- 进度计数：固定模式 `已修改 x · 跳过 y · 失败 z`（`progressCounts`）；自动模式 `已修改 x · 跳过 y · 未识别 z · 失败 w`（`progressCountsAuto`）；映射模式 `已修改 x · 跳过 y · 失败 z`（`progressCountsMap`）。

### 3.8 只读工作空间
`window.siyuan.config.readonly` 为真时：顶部显示 `readonlyNotice`（error 条），主按钮禁用（三种模式都禁用）。

### 3.9 其他交互细节
- 写入进行中不响应关闭；`forceClose()` 仅在插件卸载时调用；正在发送的请求无法撤销，但引擎在下一批之前会因 `isAlive()` 返回 false 而停止。
- 顶栏按钮在 `onLayoutReady` 中创建，避免重复创建；`onunload` 中解除事件监听、关闭对话框、移除顶栏按钮。
- 对话框元素监听器全部绑定在对话框内部元素上，随对话框销毁自动释放（不挂在持久 DOM 上）。

---

## 4. 技术规格

### 4.1 总体架构与数据流
```
右键目标 / 顶栏 / 命令
   └─► targets.js   解析 open-menu-doctree 载荷 或 活动编辑器 → {notebookIds, docs[{id,notebookId,path}]}
        └─► /api/notebook/lsNotebooks → buildPlan(includeSubdocs) → {notebookIds, docTargets, closed, encrypted, empty}
             └─► engine.loadTargetData：
                   /api/query/sql → 文档列表（buildDocQuery）
                   /api/query/sql → 代码块行 {id, root_id, box, markdown}（buildCodeBlockQuery）
                   computeStats → {total, stats[]}
             └─► 用户选择模式与语言
                  └─► engine.applyLanguage(api, blocks, target, hooks)：
                        按批（默认 batchSize=30）：
                          /api/block/getBlockDOMs → 当前 DOM（失败则二分隔离）
                          fixed：core.changeCodeBlockLanguage(dom, lang)
                          auto ：detect.targetForDOM(dom, hljs) → 目标语言或 ""
                          mapped：core.mapLanguage(rules, 当前语言) → 目标语言或 null（保持原样）
                          /api/block/batchUpdateBlock（失败则二分隔离）
                       → summary
```

映射模式的规则表在插件 `onload` 时由 `loadData("langMapping")` 载入，在对话框内编辑后由 `saveData("langMapping", rules)` 串行写回；不经过任何文件接口。

### 4.2 源码模块清单（v1.1.0）
| 文件 | 行数 | 职责 | 导出/要点 |
| --- | --- | --- | --- |
| `src/core.js` | 854 | 纯函数：DOM 解析/重建、语言校验、HTML 实体、SQL 构造、语言映射规则 | `parseCodeBlockDOM`, `buildCodeBlockDOM`, `changeCodeBlockLanguage`, `languageFromMarkdown`, `sortLanguageStats`, `isValidLanguage`, `buildCodeBlockQuery`, `buildDocQuery`, `pruneDocTargets`, `filterValidIds`, `sqlQuote`, `descendantPathPattern`(内部)；映射：`languageKey`, `normalizeMapping`, `findMappingRule`, `mapLanguage`, `sameMapping`, `parseMappingLine`, `checkMappingDraft`, `mappingSummary`, `mappingToText` |
| `src/detect.js` | 1633 | 自动识别：规则层 + 带守卫的 hljs 评分 | `detect(code, hljs)` → `{lang, reason, score, runnerUp}`；`targetForDOM(dom, hljs)`；`byRules`；`cEvidence`；常量 `MIN_SCORE=3`, `MAX_SAMPLE=8000` |
| `src/engine.js` | 532 | 内核 API 编排、批量写入、二分隔离、进度回调 | `post`, `sql`, `fetchNotebooks`, `computeStats`, `loadTargetData`, `fetchDOMs`, `applyLanguage`, `countLanguages`, `DEFAULT_BATCH_SIZE=30`, `MAX_FAILURE_DETAILS=50` |
| `src/targets.js` | 415 | 目标解析、查询计划、语言列表 | `targetsFromMenu`, `targetsFromEditor`, `buildPlan`, `buildLanguageList`, `filterLanguages`, `isKnownLanguage`, `notebookIdFromElement` |
| `src/dialog-html.js` | 377 | 纯函数 HTML 模板（可脱离 DOM 单测） | `targetChips`, `statChips`, `langButton`, `langGroup`, `pickerBody`, `selectionHtml`, `autoSelectionHtml`, `mapSelectionHtml`, `modeSwitchHtml`, `autoPanelHtml`, `mapPanelHtml`, `mapDynHtml`, `renderNoteHtml`, `bodyHtml`, `resultHtml`, `failureItem`, `svg` |
| `src/dialog.js` | 1127 | 对话框控制器与状态机；映射草稿校验、命中预览、保存 | `openDialog(opts)` → `{forceClose, isBusy, getState}`；`opts.mapping` / `opts.saveMapping`（可选） |
| `src/icons.js` | 127 | SVG 图标 sprite | `SPRITE`, `IDS`（20 个图标 id：`iconCbLang`, `iconCbnNotebook`, `iconCbnDoc`, `iconCbnDocs`, `iconCbnFolder`, `iconCbnSearch`, `iconCbnCheck`, `iconCbnClose`, `iconCbnChevronRight`, `iconCbnChevronDown`, `iconCbnAlert`, `iconCbnInfo`, `iconCbnSparkle`, `iconCbnTree`, `iconCbnClock`, `iconCbnArrowRight`, `iconCbnLock`, `iconCbnWand`, `iconCbnMap`, `iconCbnPlus`） |
| `src/plugin.js` | 298 | `Plugin` 子类：入口、生命周期、i18n 注入、映射表持久化 | 三个入口；`hljs` 与 `readonly` 采集；单一对话框管理；`onload` 中 `loadData("langMapping")`；`_saveMapping(rules)` 串行 `saveData("langMapping", rules)` |
| `src/i18n-fallback.js` | 111 | **生成物**：`i18n/en.json` 的副本，宿主未提供完整 i18n 时的兜底 | 由 `scripts/build.mjs` 生成 |
| `index.css` | 1378 | 全部样式，类名统一 `cbn-` 前缀（133 个），颜色取自思源主题变量，亮/暗主题自适应 | 结果页 `.cbn-metrics` 3 列、`.cbn-metrics--4` 4 列（自动模式）；模式切换 `.cbn-mode--3` 3 列（小屏隐藏图标）；映射面板 `.cbn-map__*`；`@media (max-width:520px)` 改 2 列（规则顺序不可调换） |
| `index.js` | 5543 | **生成物**：根目录单文件 CJS 包 | 由 `scripts/build.mjs` 生成，禁止手改 |

### 4.3 数据与 DOM 规格（Lute 渲染结构）
普通高亮代码块：
```html
<div data-node-id=… data-type="NodeCodeBlock" class="code-block" …IAL>
  <div class="protyle-action"><span class="protyle-action--first protyle-action__language" contenteditable="false">LANG</span>…</div>
  <div class="hljs"><div></div><div contenteditable="true" …>CODE</div></div>
  <div class="protyle-attr" contenteditable="false"></div>
</div>
```
渲染节点（mermaid / echarts / abc / graphviz / flowchart / plantuml / infographic）：
```html
<div data-node-id=… data-type="NodeCodeBlock" class="render-node" data-subtype="LANG" data-content="CODE" …IAL><div spin="1"></div>…</div>
```
- `RENDER_LANGUAGES = ["mermaid","echarts","abc","graphviz","flowchart","plantuml","infographic"]`（Lute `languagesNoHighlight` 去掉 `mindmap`：mindmap 按普通代码块渲染）。
- `parseCodeBlockDOM`：解析开标签保留**原始属性字符串**（未改动属性逐字节回写）；提取语言与代码文本；实体解码；支持代码内的嵌套 div / 搜索高亮标记。无法识别返回 `{ok:false, error:"unexpected-dom"}`。
- `buildCodeBlockDOM`：继承全部根级属性（IAL）；渲染节点设置 `class="render-node"`、`data-content`（首尾 trim）、`data-subtype`；普通块 `class="code-block"` 并移除 `data-content` / `data-subtype`；重建的标准 DOM 与真实 Lute 输出**逐字节一致**（有单测）。
- `changeCodeBlockLanguage(dom, newLang)`：语言非法 → `{ok:false,error:"invalid-language"}`；相同 → `changed:false`；否则 `changed:true` 并给出两种形态转换。
- `languageFromMarkdown(markdown)`：从 `blocks.markdown` 首行提取 fence info（支持 ```` ``` ```` 与 `~~~`，最多 3 个前导空格，取空白前第一个词；反引号 fence 的 info 含反引号则返回 null）。
- 语言名合法模式：`/^[A-Za-z0-9][A-Za-z0-9_+#.\-]{0,31}$/`；块 ID 模式：`/^\d{14}-[a-z0-9]{7}$/`。
- 写入时内核用 `BlockDOM2Tree` 重新解析并由 Lute 重新渲染；`updated` 由内核覆盖。

### 4.4 兼容性规格（思源 3.5.x / 3.8.x / 3.9.x）
- **`open-menu-doctree` 载荷**：
  - 3.9.x：`detail.items` 每项含 `{id, path, notebookId}`；`path === "/"` 或 `id === notebookId` 或 `kind === "notebook"` 视为笔记本；行元素上有 `data-tree-key="notebook:<nb>"` 或 `"notebook:<nb>/<docId>/…"`。
  - 3.8.x：`items` 有 `{id, path}` 无 `notebookId` → 回退用选中的 `elements` 解析所属笔记本。
  - 3.5.x：只有 `elements`：`data-type="navigation-root" | "navigation-closed"` 为笔记本；`navigation-file` 为文档；`<li data-url="<nb>">` 为关闭的笔记本行；`notebookIdFromElement` 依次查 `data-tree-key` → 最近 `ul[data-url]` → 自身 `data-url` → 父元素 `data-url`。
- **活动编辑器**：`protyle.block.rootID` 为文档 id，`protyle.notebookId` 为笔记本 id。
- **对话框**：宿主 `Dialog` 会在容器上写内联 `style="width:${width||"auto"};…"` 并在 resize 时重算，因此必须通过 `width: "min(600px, 92vw)"` 传宽度，不能只靠 CSS。
- **关闭拦截**：3.9+ 用 `beforeClose` 返回 `!busy`；兜底包裹 `dialog.destroy`；3.5.x 两者均生效。
- **宿主 hljs**：`window.hljs` 在桌面页面约 202 种语言，在 `resources/stage/protyle/js/highlight.js/highlight.min.js`（Node 离线评估用）为 193 种；仅当含 `highlight` 与 `getLanguage` 时才启用自动模式；`listLanguages()` 缺失时语言列表退化为常用 + 别名 + 渲染语言。
- **插件清单**：`minAppVersion: "3.5.3"`，`backends: ["all"]`，`frontends: ["desktop","browser-desktop"]`。
- **Lute 语言别名**：`ALIAS_LANGUAGES = ["js","ts","html","toml","c#","bat"]`（来自思源前端语言菜单，可直接作为 fence info 写入）。

### 4.5 SQL 规格
- `/api/query/sql` 无显式 LIMIT 会被内核 `search.limit` 截断；所有查询显式 `LIMIT 500000`（`SQL_LIMIT`），并检查响应信封 `truncated === true` → 报 `errorTruncated`。
- 文档后代判定：`descendantPathPattern(docId)` 基于该文档行自身的 `path`（形如 `/父id/…/docId.sy`）去 `.sy` 后拼 `/%`，不能假设为 `/<docId>/`。
- 代码块查询：`type='c' AND (box=<nb> OR root_id IN (SELECT id FROM blocks WHERE type='d' AND (…)))`；直接文档用 `id=…`，递归文档用 `id=<docId> OR path LIKE (…)`；`box` 条件只在已知时加入，防跨笔记本误匹配。
- 文档查询 `buildDocQuery` 同理，返回 `id, box, path, hpath, content`。
- `filterValidIds`：`/api/block/getBlockDOMs` 只要有一个格式错误的 id 就会整批返回 `code:-1`，因此只发送合法且去重的 id。
- `sqlQuote`：单引号转义为 `''`。

### 4.6 引擎规格
- `post(api,url,body)` 永不抛异常：网络错误 / 非零 code 统一返回 `{ok:false, network, msg, code}`。
- `fetchNotebooks` → `[{id, name, closed, encrypted}]`。
- `computeStats(rows)`：按 `languageFromMarkdown` 统计；无效 id 行忽略；`sortLanguageStats`：数量降序 → 无语言排最后 → 名称升序。
- `fetchDOMs(api, ids, isAlive)`：批量读 DOM；整批失败时**二分**（深度上限 8）直到隔离坏 id；单 id 仍失败 → `errors[id]=msg`；响应中缺失 → `"missing"`；任一请求网络失败立即停止并标记 `network`。
- `submitUpdates`：批量 `batchUpdateBlock`（`dataType:"dom"`）；失败时同样二分隔离；网络失败时该批保持未结算（`pending`，因为结果未知）。
- `applyLanguage(api, blocks, lang, hooks)`：
  - `lang` 为字符串 = 固定模式（非法则整次返回 `null`）；为函数 `(dom,row,currentLang)=>target` = 自动模式（`hooks.mode !== "mapped"`）或映射模式（`hooks.mode === "mapped"`）。`hooks.mode === "mapped"` 但没有函数时直接返回 `Promise.resolve(null)`。
  - 去重与非法 id 过滤；`index` 按 `root_id` 每文档从 1 递增（失败列表显示「文档 · 第 n 个代码块」）。
  - 每批：读 DOM → 计算目标 → 跳过相同/未识别/无规则 → 写入 → 下一批。`hooks.isAlive()` 为假时在当前请求后停止，剩余计入 `pending`。
  - 自动模式：DOM 无法解析 → `failed(kind:"parse")`；检测函数抛异常 / 返回非法 → 视为 `""`（未识别，不写入）。
  - 映射模式：先解析当前 DOM（失败 → `failed(kind:"parse")`，不调用映射函数）；调用 `lang(dom, row, 当前语言)`：返回 `null`/`undefined`/`""` → 保持原样、`skipped++`（不写入）；返回非空字符串但不合法 → `failed(kind:"parse")`；抛异常 → 视为无规则、`skipped++`；返回值与当前语言相同 → `skipped++`（不写入）。
  - 返回 summary：`{mode, lang, total, updated, skipped, undetermined, failed, pending, updatedByLanguage, failures, failuresTotal, failedIds, pendingIds, networkFailed}`；`mode` 为 `"fixed"|"auto"|"mapped"`；`lang` 在函数模式（auto / mapped）下为 `""`；`failures` 最多 50 条 `{id, rootId, index, kind: "read"|"parse"|"update"|"missing", msg}`。
  - `onProgress({stage, mode, total, processed, updated, skipped, undetermined?, failed})`，回调异常被吞掉不影响运行；映射模式 `mode: "mapped"` 且无 `undetermined`。
- 对话框重试：只把 `failedIds + pendingIds` 对应的原始行重新跑一遍（沿用上次模式）。

### 4.7 自动识别（detect.js）规格
**输入归一化**：去 BOM、`\r\n`→`\n`、各类 Unicode 空格（NBSP 等）→ 普通空格。空文本 → `{lang:"", reason:"empty"}`。

**判定顺序**：
1. **规则层 `byRules`**（无需 hljs，直接给出强结论），大体顺序：
   JSON → Mermaid → Diff → 工具输出/诊断（objdump 内存段、gcc/ld 诊断、汇编混合诊断、`In function` 报错）→ XML/HTML（`<?xml`、`<!doctype html>`/`<html>`）→ LaTeX → 汇编 `isAsm`（`armasm` / `x86asm`：ARM/AArch64/AT&T/x86，含纯 `nop` 行等）→ 链接脚本（`SECTIONS`/`MEMORY`/`PROVIDE`/`ASSERT`/`KEEP`/IAR ILINK `place at address`/scatter `LR_IRAM… {}`，统一标 `plaintext`）→ CMake（强函数、内联语句、系统变量）→ Tcl（FPGA XDC/SDC 约束、`[get_ports …]` 等）→ Dockerfile → Makefile（变量+目标+tab 配方、`isMakefileVars` 支持空格缩进配方 / `VAR=value` / 函数 / `$(var): deps`）→ Shell `isShell`（命令、提示符、gdb 脚本、反斜杠续行、绝对路径单命令、`r2` 等）→ TOML（`[table]` + TOML 形态值，弱于 INI）→ YAML `isYaml` → INI → Ruby（`CMock.new`、hash-rocket、`:sym:` 配置、`cfg[:k]=`）→ Lua（`--` 注释的调用序列）→ 文本/清单 `looksLikeToolText` / `looksLikeListing`（编译器/链接器/objdump/make 输出、Keil fromelf 清单、内存转储、Valgrind、shell 报错、demo 运行输出、日志、中文说明/图示、`plaintext` 型列表等）→ 中文说明等 `plaintext`。
2. **带守卫的 hljs 评分**：
   - `GUARDS` 定义 36 种语言及其「自身语法构造」正则（cpp, csharp, java, kotlin, scala, go, rust, python, typescript, javascript, php, ruby, swift, dart, lua, perl, r, bash, powershell, dos, sql, html, xml, css, markdown, ini, verilog, vhdl, matlab, lisp, scheme, haskell, ocaml, fortran, elixir, erlang）。只有守卫命中 ≥1 才参评。
   - 得分 = `hljs.highlight(text, {language, ignoreIllegals:true}).relevance` + `min(6, 2 + (hits-1)*2)`。
   - 互斥规则：`typescript` 与 `javascript` 同时命中时，只有存在类型层证据（`TS_TYPE_PATTERNS`）才保留 TS，否则保留 JS；`ini` 需 `[section]` + `key=value`；`bash` 需 shebang / `fi|done|esac` / `${}` / `$()` / 管道命令之一；`markdown` 需 ≥2 个 markdown 构造且非 `#include` 等 C 预处理；`css` 需选择器块或 `@media` 等。
   - **C 回退**：`cEvidence(text)` ≥2 才让 `c` 参评，得分 = C 的 relevance + `min(6, cEv)`。当 `cpp` 在榜首、C 也有证据且没有 C++ 专属构造（`CPP_ONLY`）时，若 C 的 relevance ≥ cpp 的 relevance 则判 `c`（`reason:"evidence"`）。
   - 阈值 `MIN_SCORE = 3`；低于阈值 → 若是自然语言 `looksLikeProse` → `plaintext`（`reason:"prose"`），否则 `""`（`reason:"uncertain"`）。
   - 超长文本只取前 8000 字符（`MAX_SAMPLE`）评分。
3. `targetForDOM(dom, hljs)`：不可解析 → `""`；`render` 节点或当前语言是渲染语言 → 返回原语言（引擎会跳过）；否则 `detect(parsed.code, hljs)`，空或非法 → `""`。

**可返回语言集合（自动模式实际会写出的）**：规则层：`json, mermaid, diff, xml, html, latex, cmake, tcl, dockerfile, makefile, bash, toml, yaml, ini, ruby, lua, armasm, x86asm, plaintext`；评分层：`GUARDS` 中的语言 + `c`。其余语言可由用户通过指定语言模式或自定义语言名写入。

### 4.8 语言映射（core.js 纯函数 + dialog/plugin，v1.1.0）
**规则数据**：`[{from, to}, …]`；`from` 保留用户输入的大小写用于显示，比较时统一转小写（`languageKey`）。

| 函数 | 行为 |
| --- | --- |
| `languageKey(lang)` | 小写归一，用于源语言比较。 |
| `normalizeMapping(rules)` | 返回清洗后的新数组：丢弃非对象、非字符串字段；两侧 trim；丢弃空、以 `=` 开头、自映射（小写比较）、重复源语言（首次优先）。用于 `loadData` 载入与 `saveData` 写入前。 |
| `parseMappingLine(line)` | `{empty:true}`（空行） / `{ok:true, from, to, self}` / `{ok:false, error:"format"\|"invalidFrom"\|"invalidTo"}`。按第一个 `=` 分割；`format` = 没有 `=` 或任一侧为空；`invalidFrom` / `invalidTo` 用 `core.isValidLanguage` 校验。 |
| `checkMappingDraft(text, linesOf?)` | 逐行解析并汇总：`{ok:true, rules}` 或 `{ok:false, line (1-based), error, key?}`；`key` 仅 `duplicate` 携带（小写源语言）。错误优先级：parse 错 > self > duplicate。对话框传入 `text => String(text).split("\n")` 保留行号。 |
| `findMappingRule(rules, lang)` | 按 `languageKey` 查找，返回规则或 `null`。 |
| `mapLanguage(rules, lang)` | 无规则或 `lang` 为空 → `null`；否则返回规则的目标语言（原样）。 |
| `sameMapping(a, b)` | 规范化后按顺序逐条比较 `from`/`to`，判断草稿是否与已保存一致（决定 `mapDirty`）。 |
| `mappingSummary(stats, rules)` | 按 `languageKey` 聚合 `stats`（`{lang,count}` 数组）：`{hits, matched, rules:[{from,to,count}]}`；`hits` = 命中规则的块总数（含已是目标语言的）。对话框用来做命中预览。 |
| `mappingToText(rules)` | 生成 `from + " = " + to` 换行拼接的文本，载入时填入 textarea。 |

**对话框侧**（`src/dialog.js`）：
- `openDialog(opts)` 新增 `mapping`（已保存规则）与 `saveMapping(rules)`（可选；由 `plugin._saveMapping` 提供）；缺省时仅草稿有效、不持久化。
- 状态：`mapping`（已保存）、`mapText`（textarea 文本）、`mapDraft`（`checkMappingDraft` 结果）、`mapSummary`（已保存规则的命中汇总）、`mapPreview`（未保存草稿的命中汇总）、`mapDirty`、`mapSaveFailed`、`mapSaveTimer`、`mapSaveSeq`。
- `refreshMapDraft()` 只刷新 `mapdyn` 区域（不重建 textarea，避免光标跳动）；`refreshMapDraft` 的触发：`input` 事件；`blur` 时若有效且 dirty 立即 `persistMapping()`；`input` 时若有效且 dirty 设 1.5 秒定时器。
- `persistMapping()`：清定时器；只读或正在关闭时跳过；无草稿 / 非 dirty / 无 `saveMapping` 时跳过；`seq = ++mapSaveSeq`；成功：`mapping = rules`、`mapSaveFailed = false`、重新计算 `mapDirty = !sameMapping(draft.rules, mapping)`，不再 dirty 时 `mapSummary = mappingSummary(stats, mapping)` 并清 `mapPreview`；失败：`mapSaveFailed = true`；响应回来时若 `disposed`/`closing`/序号过期则丢弃。
- `applyModePanel()`：三面板（`.cbn-fixed-panel` / `.cbn-auto-panel` / `.cbn-map-panel`）按 `mode` 显隐；三个分段按钮 active / `aria-selected`；语言分布芯片仅在 fixed 模式可点。
- `mappedTarget(dom, row, current)`：用当前草稿规则（草稿无效时退回已保存规则）调用 `core.mapLanguage`。
- `requestClose()`：关闭前有效且 dirty 则 `persistMapping()`；`onDestroyed` 清 `mapSaveTimer`。
- 错误文案 `mapErrorTextOf(draft)`：错误类型首字母大写后拼成 i18n 键（`mapErrFormat` / `mapErrInvalidFrom` / `mapErrInvalidTo` / `mapErrSelf` / `mapErrDuplicate`），传入 `{line, key}`。

**插件侧**（`src/plugin.js`）：
- 构造：`_mapping = []`、`_mappingSaveChain = Promise.resolve()`。
- `onload`：`loadData("langMapping")` → 接受数组或 `{rules:[…]}`，`normalizeMapping` 后赋给 `_mapping`；失败只 `console.error`，不影响插件加载。
- `_saveMapping(rules)`：`normalizeMapping` → 挂到 `_mappingSaveChain` 串行执行 `saveData("langMapping", normalized)`（前一次失败不阻断后续）；`disposed` 时不再写入。
- 打开对话框时传入 `mapping: this._mapping` 与 `saveMapping: rules => self._saveMapping(rules)`。

**持久化位置**（实测 3.9.1 桌面端）：`saveData("langMapping", rules)` → `/api/file/putFile` 写入 `data/storage/petal/<插件名>/langMapping`（**无扩展名**）；`loadData("langMapping")` → `/api/file/getFile`，文件不存在时宿主返回 `""`（按空规则处理）；只读 / 发布模式下宿主以 `{code:403}` 拒绝。

**调参原则（踩过的坑）**：
- `countOf(text, re)` 用 `text.match(re)`，**正则必须带 `g` 标志**，否则计数永远 ≤1（曾导致一条线程日志规则失效）。
- 任何规则放宽后必须对全量语料重新 diff，防止把代码块误判为 `plaintext` / 其他语言（例如 demo 输出规则前缀放宽后曾吞掉以 `1. Files written…` 开头的 xml 块，后加 `(?!\d+\.\s)` 行首守卫）。
- 动词/关键字需加词边界与行尾守卫（`Blocking` 匹配到 `LPUART_WriteBlocking`、`Sleeping` 匹配 python 等）。
- 输出型规则需要 `!/[;{}]\s*$/m` 守卫，避免吞掉 `if(flag==0);` 之类代码。

---

## 5. 项目历程（演进记录）

| 阶段 | 日期 | 内容与结果 |
| --- | --- | --- |
| 0 立项与学习 | 2026-12-30 | 拉取仓库；调研思源插件规范、社区集市、Lute 渲染结构；分析真实 `.sy` 中代码块组织。 |
| 1 核心插件 | 2026-12-30 | 指定语言模式：三个入口、文档树载荷兼容 3.5/3.8/3.9、对话框状态机、内核 API 流水线、二分隔离、i18n（zh-CN/en）、SVG 图标、亮/暗主题、只读提示、README + 英文版。 |
| 2 子文档 bug 修复 | 2026-12-30 | 选中文档未包含子文档 → `descendantPathPattern` 改为基于文档自身 `path`；`pruneDocTargets` 覆盖裁剪。 |
| 3 自动识别模式 | 2026-12-30 | 新增 `detect.js`、模式切换 UI、结果页四指标与语言分布、`targetForDOM`；测试 mock hljs。 |
| 4 README 截图 | 2026-12-30 | 在临时测试工作空间抓真实界面图，裁剪量化后放 `docs/images/{zh,en}-*.png`；README 增加「使用说明」章节。 |
| 5 旧笔记自动识别调优（第 7 轮） | 2026-12-31 | 对真实工作空间 2687 个代码块的只读导出做离线评估；未识别 533 → 76；过程产物：Notebook 副本端到端跑通（82 修改、336 已匹配、2 未识别、0 失败）。 |
| 6 笔记本级深度调优（第 8 轮） | 2026-12-31 | 针对「嵌入式开发」笔记本 2687 块：未识别 76 → 12；全库 11235 块：未识别 2203 → 2091。修复失效规则、扩展 `looksLikeListing`、新增 INI/Ruby/Lua/shell/makefile 规则与 C/C++ 证据；全库 diff 共 124 处翻转：112 处 und→已识别、0 丢失、12 处类型纠正（c→plaintext 5、javascript→ruby 4、c→ruby 1、swift→plaintext 1、rust→plaintext 1）。测试 111 个。 |
| 7 发布 v1.0.0 | 2026-12-31 | 版本 0.1.0 → 1.0.0；重新构建打包；初始提交 `f1f415d` 推送 `main`；tag `v1.0.0` + Release（附 `package.zip`）；向 `siyuan-note/bazaar` 提交上架 PR **#2791**（新增 `plugins.txt` 一行），自动检查通过（`plugin, ci-passed`），等待维护者人工合并。 |
| 8 需求文档 | 2026-12-31 | 撰写 `requirement.md`（本文件）；README 中英两版增加指向它的链接。 |
| 8b 语言映射截图 | 2026-12-31 | 在临时工作空间（6811，3.9.1 + 浏览器桌面端，1600×900 视口）用 v1.1.0 实测界面补拍语言映射模式截图：`docs/images/{zh,en}-map-ready.png`（就绪面板：4 条规则 + 命中预览 + 「已保存」）与 `{zh,en}-map-result.png`（结果页：已修改 4 / 未命中映射 7 / 失败 0 + 语言分布）；裁剪为 618px 宽、256 色量化后放进 README 第 4 节（中英两版）。截图时浏览器扩展的悬浮按钮曾遮住 textarea 右下角，截图前用 `display:none` 隐藏；截完已把 fixture 的文档语言全部恢复（含把 `ljubgz2` 恢复为 mermaid 渲染节点）、删除测试留下的 `langMapping`、把测试工作空间界面语言改回 zh-CN，并停止 6811 测试内核。 |
| 9 T1 自定义语言映射（v1.1.0） | 2026-12-31 | 新增第三种模式「语言映射」：`core.js` 9 个映射纯函数（校验/查表/汇总/格式化）+ `engine.applyLanguage` 的 `mapped` 分支（`hooks.mode === "mapped"`、映射函数、`summary.mode`、`onProgress.mode`）+ 对话框第三个分段按钮/面板/实时校验/命中预览/防抖保存 + `plugin.js` 的 `loadData`/`saveData("langMapping")` 持久化 + 2 个 SVG 图标（`iconCbnMap`、`iconCbnPlus`）+ 23 个 i18n 键（84 → 107）+ CSS；测试 111 → 129；在临时工作空间（6811）浏览器桌面端端到端验证：校验错误、命中预览、运行（asm→armasm、mermaid 渲染节点→plaintext、c→cpp 共 4 块；反向 plaintext→mermaid、cpp→c++ 共 3 块）、刷新后规则自动载入、切换模式/关闭对话框时保存、无命中禁用。解决 T1 与 T11（仓库简介 "customizable language mapping" 自此属实）。版本 1.0.0 → 1.1.0，构建打包并提交推送 `main`（`3fbaae0`）；另一次提交把 `requirement.md` 加入 `BASE_FILES` 随 `package.zip` 发布，使 README 链接在已安装插件目录内也可打开；**未发新 Release、未改集市 PR**（未获授权）。 |

### 5.1 关键数字（v1.1.0）
- 源码：`src/*.js` 共 8 个业务文件 5,363 行（未含生成物 `src/i18n-fallback.js`）；`index.css` 1,378 行；`scripts/*.mjs` 595 行；测试 4 个文件 129 个用例（core 33、detect 26、engine 34、targets 36）。
- i18n：zh-CN 107 键 / en 107 键（键集一致；v1.0.0 为 84 键，新增 23 个映射相关键）。
- 图标：20 个 SVG 图标（24×24，stroke=currentColor；v1.0.0 为 18 个，新增 `iconCbnMap`、`iconCbnPlus`）。
- 构建产物：`index.js` 262,710 B（sha256 `0ad2420f434501a9e9c1c05be8ee998a44db98e576dd748c7c7de3e6722806b0`）；`package.zip` 1,298,639 B（sha256 `600af21a3f715dfce91128dc3aa9aea79c709a15007d25565a2577d54964ce12`，27 个条目：23 个基础/文档条目 + 16 张 README 图片 986,051 B；含 `requirement.md` 与 4 张 `docs/images/{zh,en}-map-{ready,result}.png`）。
- 截图：`docs/images/{zh,en}-{entry-doctree,entry-topbar,fixed-language,fixed-result,auto-detect,auto-result,map-ready,map-result}.png` 共 16 张（618px 宽对话框裁切、256 色量化；`docs/images` 合计 986,051 B）。
- 识别效果（离线评估，真实 hljs；v1.0.0 后未再调参）：全库 11,235 块未识别 2,091（18.6%）；「嵌入式开发」笔记本 2,687 块未识别 12（0.45%）。

### 5.2 关键数字（v1.0.0，历史）
- 源码：`src/*.js` 共 8 个业务文件 4,792 行（未含生成物）；`index.css` 1,184 行；`scripts/*.mjs` 595 行；测试 4 个文件 111 个用例（core 27、detect 26、engine 29、targets 29）。
- i18n：zh-CN 84 键 / en 84 键（键集一致）。
- 图标：18 个 SVG 图标。
- 构建产物：`index.js` 234,003 B（sha256 `8369655e3928c3176725082dfa54e16016f96d23b38306477a4f3fe31fb921e8`）；`package.zip` 989,116 B（sha256 `596fe8cf2ba22c08ca50781adb8af29bc03c3308ad989a1535cbb3fccf6edb40`，22 个条目）。
- Release：https://github.com/gagmeng/siyuan-codeblock-lang-normalizer/releases/tag/v1.0.0 （release id 504728843，asset id 975075930）。
- 集市 PR：https://github.com/siyuan-note/bazaar/pull/2791 （head `gagmeng:add-plugin-siyuan-codeblock-lang-normalizer` @ `ff8bd2eb`，标签 `plugin, ci-passed`，**待人工审核合并**）。

---

## 6. 已知限制与后续待办

| 编号 | 类型 | 描述 | 建议 |
| --- | --- | --- | --- |
| T1 | ✅ 已完成（v1.1.0） | 自定义语言映射：新增第三种模式「语言映射」（`mode: "mapped"`），每行一条 `源语言 = 目标语言`，源语言不区分大小写；实时校验并给出行号（`format` / `invalidFrom` / `invalidTo` / `self` / `duplicate`）；命中预览（逐规则命中数 + 总计）；规则通过 `loadData` / `saveData("langMapping")` 持久化并自动载入；结果页「已修改 / 未命中映射 / 失败」+ 语言分布；新增 23 个 i18n 键、2 个 SVG 图标、18 个测试用例（129 个全过）。实现细节见 §3.6、§4.8 | 无；后续可选增强见 T13 |
| T2 | 功能增强 | 自动识别结果为 18.6% 未识别（全库），主要是零散片段、伪代码、配置行等 | 继续按笔记本导出 → 离线评估 → 规则调优；优先看剩余 12 块的同类特征；保持「宁可不改不误改」原则 |
| T3 | 功能增强 | 无法在结果页直接回滚本次批量修改 | 可记录 `updated` 块的 `{id, oldLang}` 到插件数据，提供「撤销上一次」；需评估分批与失败时的部分回滚语义 |
| T4 | 功能增强 | 自动识别模式不提供逐块预览（每块将改成什么语言） | 在 ready 阶段增加「预览」选项：调用 `targetForDOM` 汇总将要改的语言分布（只读 DOM，不写入） |
| T5 | 兼容性 | 仅在思源 3.9.1 真实内核 + 浏览器桌面端做过端到端验证（含 v1.1.0 语言映射模式）；3.5.x / 3.8.x 的 `open-menu-doctree` 形态、`beforeClose` 缺失路径只有单测覆盖 | 发布后在桌面端 3.5.x / 3.8.x 实测三个入口 |
| T6 | 平台 | 未支持移动端前端；未在真实移动端 / 浏览器移动端验证 | 视需要把 `frontends` 加 `mobile`/`browser-mobile` 并测试对话框在小屏下的布局（已有 `@media (max-width:520px)` 2 列规则） |
| T7 | 测试质量 | `tests/detect.test.mjs:442` 存在恒真断言 `… !== "listing" \|\| true`；`tests/engine.test.mjs:324` 的 `p.changed === undefined \|\| true` 意义不明 | 改成真实断言（例如断言其语言为 `plaintext` 或非 `listing` 的具体值） |
| T8 | 代码整洁 | `src/detect.js:1503` 注释写「markdown needs at least two markdown constructs」但紧邻的是 `bash` 守卫（原 markdown 注释在下方重复） | 修正注释位置，避免误导后续调参 |
| T9 | 集市状态 | PR #2791 等待维护者人工合并（首次上架不会自动合并，`add-owner-not-listed`）；合并后 Stage 重启索引，集市数分钟内更新 | 关注 PR 状态；不要关闭 PR 或重推 head（会改变 head SHA）。合并后在思源集市验证搜索「代码块语言统一」并本地安装测试 |
| T10 | 发布流程 | 后续版本更新无需再提 PR，只需递增 `plugin.json` 版本 + 新 Release 附件 `package.zip` | 每次更新同步 `plugin.json`/`package.json` 版本（测试夹具里的版本号不要动），运行 `npm run pack`，提交推送，用 Release API 附带 `package.zip` |
| T11 | ✅ 已解决（v1.1.0） | 仓库简介里的 "customizable language mapping" 与现状不符 | T1 实现后仓库描述（"...支持批量修改与自定义语言映射 / supporting batch updates and customizable language mapping"）已属实，无需修改 GitHub 仓库 description |
| T12 | 文档（部分完成） | `docs/images` 截图基于测试工作空间示例文档，已补齐语言映射模式截图（`{zh,en}-map-ready.png`、`{zh,en}-map-result.png`）；README 仍无「自动识别原理」章节 | 如需对外宣传识别策略，可把 §4.7 精简后补进 README |
| T13 | 功能增强（语言映射） | 语言映射只支持精确的 `源语言 = 目标语言`；没有逐块预览（只按语言汇总命中数）、不支持链式规则、没有规则导入/导出、没有内置常见规则模板（如 `js → javascript`） | 视需要增加：结果页重试沿用草稿（已支持）；规则模板按钮；文本导入导出；链式规则需先定义语义 |
| T14 | 发布 | v1.1.0 已提交推送 `main` 并重建 `package.zip`，但**未**创建 GitHub Release / 未更新集市（集市以 Latest Release 为准） | 需要发布时：按 §7.3 步骤 4 创建 `v1.1.0` Release 并上传 `package.zip`（无需再提 bazaar PR）；若 v1.0.0 Release 尚未被集市合并，合并后集市会在下次更新时读取 Latest Release |

---

## 7. 开发、测试与发布规范

### 7.1 环境与命令
- Node ≥ 20（当前 v24.18.0）；**Node 24 在 Windows 上必须用 glob**：`node --test tests/*.test.mjs`（`node --test tests/` 会被当成文件报错）。`npm test` 已配置为 glob。
- `npm run build` / `node scripts/build.mjs`：校验 i18n 键一致 → 生成 `src/i18n-fallback.js` → 将 `MODULES`（core, detect, engine, targets, icons, dialog-html, dialog, i18n-fallback）与 `plugin.js` 内联打包为根 `index.js`（自制 `__cbnDefine/__cbnRequire` 模块注册表，`require("siyuan")` 透传给宿主）→ `node --check` 校验每个源文件与 `index.js`。
- `npm run pack` = build + `node scripts/build-zip.mjs`：零依赖生成 `package.zip`（确定性时间戳 2026-01-01 00:00、deflate 9、固定顺序、无目录条目、正斜杠）。基础文件：`plugin.json, index.js, index.css, i18n/zh-CN.json, i18n/en.json, icon.png, preview.png, README.md, README.zh-CN.md, requirement.md, LICENSE` 以及两份 README 中引用的 `docs/images/*.png`（`requirement.md` 随包发布，使已安装插件目录里 README 指向它的链接也能打开）；校验 icon ≤ 64 KiB、preview ≤ 512 KiB、其他图 ≤ 256 KiB/张且 ≤ 2 MiB 总计、魔数与扩展名一致；写出 `dist-manifest.json`（file/size/sha256/builtAt/entries）。
- `node scripts/make-icons.mjs`：生成 `icon.png`。
- 新增 `src/*.js` 模块时必须同时加入 `scripts/build.mjs` 的 `MODULES`。

### 7.2 测试
- 4 个测试文件 129 个用例（v1.1.0；v1.0.0 为 111 个），全部纯 Node（不依赖思源）：
  - `tests/core.test.mjs`（33）：DOM 解析/重建（含与真实 Lute 输出逐字节比对、真实 DOM 夹具 `tests/fixtures/real-doms.json`）、语言校验、Markdown 提取、SQL 构造与 `pruneDocTargets`；映射纯函数 `normalizeMapping` / `findMappingRule` / `mapLanguage` / `sameMapping` / `parseMappingLine` / `checkMappingDraft` / `mappingSummary` / `mappingToText`（6 个新增用例）。
  - `tests/detect.test.mjs`（26）：`mockHljs(rel)` 注入 relevance；规则层（无需 hljs）、评分层、C 证据、`targetForDOM`、NBSP、汇编/CMake/FPGA/Keil/Makefile/shell/中文说明等、第 8 轮调优回归。
  - `tests/engine.test.mjs`（34）：假内核 API 镜像 3.9.1 响应信封；`post`/`sql` 截断/`fetchNotebooks`/`computeStats`/`loadTargetData`/`fetchDOMs` 二分/`applyLanguage` 固定与自动模式、网络失败 pending、isAlive 中止、重复与非法 id、失败详情上限、进度回调；mapped 模式（只改写有规则的块、不可解析 DOM 不调用映射函数、非法目标 parse 失败 / 抛异常跳过、渲染节点与普通块互转、无函数不运行、进度带 `mode:"mapped"`）（5 个新增用例）。
  - `tests/targets.test.mjs`（36）：3.5/3.8/3.9 载荷解析、编辑器目标、`buildPlan`、语言列表与过滤、对话框 HTML 模板（ready/auto/result 等）；三 tab `modeSwitchHtml`、`mapPanelHtml`、`mapDynHtml` 各状态、`mapSelectionHtml`、mapped 的 `bodyHtml` / `resultHtml`（7 个新增用例）。
- 真实环境验证（只在临时工作空间 `C:\Users\ZHZX\AppData\Local\Temp\siyuan-test-ws\ws`，端口 6811）：启动内核需 `--fixed-port=false` 避免抢占真实内核的 6806；`netstat -ano | grep ":6811 "` 核实 PID 后再 `taskkill`（或停掉后台任务）。v1.1.0 语言映射模式的端到端验证即在此工作空间完成（见 §5 阶段 9）；测试结束后测试工作空间里的 `langMapping` 数据文件已删除，示例文档的代码块语言已恢复（其中 `ljubgz2` 为当初以 markdown 方式恢复的普通无语言代码块，原始内容未丢，与初始的渲染节点形态略有差异，仅影响该临时工作空间）。离线评估脚本：`eval_all.mjs <module> <out.json> [hljs|nohljs]`、`diff_all.mjs`、`eval_real3.mjs` 等，真实 hljs 位于 `D:/Program Files/SiYuan/resources/stage/protyle/js/highlight.js/highlight.min.js`。
- 任何规则改动后：`node --test tests/*.test.mjs` 全过 + 对全量语料重新评估 diff（关注 und→已识别 翻转、0 丢失、类型纠正），并把回归样本加入 `tests/detect.test.mjs`。

### 7.3 发布流程（v1.0.0 已执行：步骤 1~6；v1.1.0 只执行到步骤 3）
1. 修改 `plugin.json` 与 `package.json` 的 `version`（语义化版本，无 `v` 前缀；集市 `minAppVersion` 等字段规则见 §7.4），**不要改测试夹具里的版本号**。
2. `npm run pack` → 记录 `index.js` 与 `package.zip` 大小/sha256；运行测试。
3. `git add -A && git commit && git push origin main`（需要用户明确授权）。
4. 创建 GitHub Release：tag = `v<version>`，name = `v<version>`，上传 `package.zip` 为 Release Asset（必须是 Latest Release 且文件名精确为 `package.zip`）。
5. 仅首次上架需向 `siyuan-note/bazaar` 提 PR：fork → 从 `main` 拉分支 `add-plugin-<name>` → 在 `plugins.txt` 按 `owner/repo` 字典序（大小写不敏感）插入一行 `gagmeng/siyuan-codeblock-lang-normalizer`（LF、单行、无空行、不夹带其他改动）→ 提交信息与 PR 标题均为 `Add gagmeng/siyuan-codeblock-lang-normalizer` → PR 正文使用 `.github/PULL_REQUEST_TEMPLATE.md` 原文并在末尾加 `仓库：https://github.com/gagmeng/siyuan-codeblock-lang-normalizer`（Windows 上用 UTF-8 无 BOM 的 `--body-file`，勿提交临时文件）。
6. 当前仓库无 `gh` CLI；GitHub 操作通过 Git Credential Manager 的 `gho_` token 走 REST API（`curl -H "Authorization: Bearer $TOKEN"`，token 绝不打印/落盘；无认证 API 限额很低）。Release：`POST /repos/{o}/{r}/releases`，上传资产 `POST https://uploads.github.com/repos/{o}/{r}/releases/{id}/assets?name=package.zip`（`Content-Type: application/zip`，`--data-binary @package.zip`）；fork：`POST /repos/siyuan-note/bazaar/forks {"default_branch_only":true}`；PR：`POST /repos/siyuan-note/bazaar/pulls`，改正文 `PATCH /pulls/{n}`。构造 JSON 载荷时用 Node 脚本文件写文件，避免 shell 反引号吞掉 `` `package.zip` ``（曾发生一次，已 PATCH 修复）。

### 7.4 集市（bazaar）规则要点（`siyuan-note/bazaar` 抽取，提交前自查）
- 仓库必须公开，根目录有 `LICENSE` 或 `LICENSE.txt`（本项目 MIT）。
- Latest Release 必须存在且含名为 `package.zip` 的资产；tag 必须能解析到有效 commit。
- `package.zip` 解压后包根需有 `README.md`、`plugin.json`、`index.js`；文件名大小写敏感；zip 内路径用 `/`；不得包含点开头的文件/目录（`.DS_Store`、`__MACOSX`）、`*.tmp`、符号链接等（思源数据同步会忽略，导致多端不一致）。
- `plugin.json` 允许字段：`name, author, url, version, displayName, description, readme, icon, preview, funding, keywords, minAppVersion, backends, frontends, kernels, bootAppearances, disabledInPublish, settingsWindow, publish`；未知字段会被拒绝。
  - `name`：唯一（跨类型不区分大小写）、ASCII 可打印、≤64 字节、不得以 `.` 开头或空格/句点结尾、不得为 Windows 保留名；上架后不可改。
  - `url`：必须等于 `https://github.com/<owner>/<repo>`（大小写不敏感，无尾斜杠、无 `.git`）。
  - `version`：合法 semver，无 `v` 前缀；更新时必须高于已上架版本。
  - `author`：非空；`readme.default` 必须存在且文件在包内（按大小写敏感匹配）。
  - `backends` 取值：`windows, linux, darwin, ios, android, harmony, docker, all`（`all` 不能与其它混用）；`frontends` 取值：`desktop, desktop-window, mobile, browser-desktop, browser-mobile, all`（同上）。本项目 `backends:["all"]`、`frontends:["desktop","browser-desktop"]`。
  - `icon` / `preview` 必须在包根、PNG/JPEG/WebP/AVIF（不支持 SVG）、icon ≤ 64 KiB、preview ≤ 512 KiB，实际格式与扩展名一致。本项目 `icon.png` 4,202 B、`preview.png` 191,619 B。
- 一个 PR 只新增一个包；PR Check 通过后打 `ci-passed`；首次上架的 owner 不在列表中 → 不自动合并，由维护者人工审阅（`manual-review`/合并）。
- 合并后 Stage 定时/增量重建 `stage/plugins.json` 索引；后续更新只需新版本 Release，无需 PR。

---

## 8. 常见坑与注意事项（给后续开发者）

1. **`index.js` 与 `src/i18n-fallback.js` 是生成物**：一律改 `src/` 后重新构建；直接改 `index.js` 会被下次 build 覆盖。
2. **`i18n` 键必须成对**：增删文案时 `zh-CN.json` 与 `en.json` 同时改，否则 build 直接退出。插件运行时 `this.i18n` 缺失的键会回退到 `i18n-fallback.js`（英文）。
3. **结果页英文标签 ≤ ~13 字符**：否则 `.cbn-metric__label` 被省略号截断（`.cbn-metrics` 3 列 / `.cbn-metrics--4` 4 列规则顺序不可调换，`@media (max-width:520px)` 的 2 列覆盖必须在最后）。
4. **`Dialog` 宽度必须通过构造参数 `width` 传入**（`min(600px, 92vw)`），宿主内联样式会覆盖纯 CSS 宽度。
5. **`countOf` 正则必须带 `g`**；新增或放宽规则后必须全量 diff，宁可不改（返回 `""`）也不误改。
6. **`/api/block/getBlockDOMs` 一坏俱坏**（一个坏 id 整批 `code:-1`）；`/api/block/batchUpdateBlock` 原子失败 → 引擎靠二分隔离；`batchUpdateBlock` 绝不能收到非代码块 id（例如文档 id，会清空文档！）——只发送 SQL 查出的 `type='c'` id。
7. **SQL 一定带显式 LIMIT** 并检查 `truncated`；文档路径前缀不要假设为 `/<docId>/`，要用该文档行自己的 `path`。
8. **渲染节点与普通代码块互转**：`mermaid` 等 7 种语言要按 `render-node` 结构写；其它语言要移除 `data-content`/`data-subtype`；根级 IAL 全部保留。
9. **自动识别空结果不入写**：`targetForDOM` 对渲染节点返回原语言让引擎跳过；`detect` 对空块、低置信、无证据的短片段返回 `""`（未识别），只有明确判断为非代码文本才返回 `plaintext`。
10. **测试数据**：`tests/` 内不使用真实工作空间路径；真实语料评估只在临时目录进行；真实工作空间 `F:\SiYuanData` 及 PID 42156 内核绝不动。
11. **Git**：`.gitignore` 忽略 `node_modules/`、`*.log`、`.DS_Store`、`Thumbs.db`；`package.zip`、`index.js`、`dist-manifest.json` 是**提交进仓库**的（源码仓库 + 发布物同仓）；本仓库未设 `.gitattributes`，本机 `core.autocrlf=true` 对文本文件只做检出转换（入库仍为 LF），而 `package.zip` 等二进制按二进制处理，提交后远端 `package.zip` 的 blob 与本地一致。当前本地 `main` 已跟踪 `origin/main`。
12. **不要关闭 PR #2791 或改其 head SHA**（会失效检查产物）；如在 PR 正文中写入反引号内容，用脚本文件生成 JSON。
13. **插件数据文件无扩展名**：`saveData("langMapping", rules)` 在 3.9.1 桌面端写到 `data/storage/petal/<插件名>/langMapping`（不是 `.json`）；`/api/file/getFile` 查 `…/langMapping.json` 得 404 属正常，读无扩展名的那个文件。`loadData` 对不存在的文件返回 `""`，载入时需按「无规则」处理而不是报错。
14. **映射草稿校验不要重建 textarea**：`refreshMapDraft()` 只刷新 `data-role="mapdyn"` 区域，否则每次输入都会丢光标/输入法组合态；保存用 `mapSaveSeq` 递增序号丢弃过期响应，避免慢响应把新草稿覆盖回旧值。
15. **映射模式下 Enter 不提交**：`bindReady` 在 `refs.mappanel` 上拦截 `keydown`，`data-role="mapinput"` 的 Enter 不触发表单/快捷键；否则多行输入里换行会意外触发主按钮。
16. **i18n 模板里的 `${…}` 在 shell 双引号里会被展开**：用 `node -e "…"` 写带 `${hits}` 的中文文案时曾被 bash 吞成空串；写 i18n 用脚本文件（单引号/`String.fromCharCode`）生成，改完跑 `node scripts/build.mjs` 让构建校验键集一致。
17. **映射保存的串行化**：`plugin._saveMapping` 把写操作挂到 `_mappingSaveChain` 上串行执行（前一次失败不阻断后续）；`disposed` 后不再写。对话框关闭（`requestClose`）前若草稿有效且 dirty 会先 `persistMapping()`；`onDestroyed` 清理 `mapSaveTimer`。

---

## 9. 参考资源

- 思源仓库：https://github.com/siyuan-note/siyuan ；插件示例：https://github.com/siyuan-note/plugin-sample ；社区集市：https://github.com/siyuan-note/bazaar （`README.zh-CN.md`、`AGENTS.md`、`rules/`、`actions/` 为规则来源）。
- 社区论坛：https://ld246.com/tag/siyuan ；社区页：https://b3log.org/siyuan/community.html 。
- 本项目 GitHub：https://github.com/gagmeng/siyuan-codeblock-lang-normalizer （v1.0.0 Release 见 §5.2；v1.1.0 已推送 `main`，Release 待发，见 T14）。
- 集市安装试用链接（PR Check 评论生成）：https://siyuan-note.github.io/bazaar/install/?repo=gagmeng/siyuan-codeblock-lang-normalizer&tag=v1.0.0&lang=zh-CN 。
