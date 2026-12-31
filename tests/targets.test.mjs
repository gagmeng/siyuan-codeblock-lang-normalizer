// Unit tests for src/targets.js and src/dialog-html.js (pure parts of the UI)
import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const core = require("../src/core.js");
const targets = require("../src/targets.js");
const html = require("../src/dialog-html.js");

const NB = "20261230181254-yomnymt";
const NB2 = "20261230181259-abcdefg";
const DOC_ROOT = "20261230181259-h1nm302";
const DOC_CHILD = "20261230181259-x815604";
const DOC_GRAND = "20261230181259-4fuccsg";
const DOC_OTHER = "20261230181259-cu33ovm";

/* ---------------- tiny element stubs ---------------- */

function el(attrs, parent = null, classes = []) {
    return {
        getAttribute: (name) => (name in attrs ? attrs[name] : null),
        closest(selector) {
            let cur = this;
            while (cur) {
                if (matches(cur, selector)) {
                    return cur;
                }
                cur = cur._parent || null;
            }
            return null;
        },
        parentElement: parent,
        _parent: parent,
        classList: {
            contains: (c) => classes.includes(c)
        }
    };
}
function matches(node, selector) {
    if (selector === "ul[data-url]") {
        return "data-url" in node._attrs && node._tag === "ul";
    }
    return false;
}
function make(attrs, parent = null, tag = "li") {
    const node = el(attrs, parent);
    node._attrs = attrs;
    node._tag = tag;
    return node;
}

/* ---------------- open-menu-doctree payloads ---------------- */

test("v3.9 single document (items with notebookId)", () => {
    const t = targets.targetsFromMenu({
        type: "doc",
        items: [{id: DOC_ROOT, path: `/${DOC_ROOT}.sy`, notebookId: NB, effectiveSortMode: 15}],
        elements: []
    });
    assert.deepEqual(t.notebookIds, []);
    assert.deepEqual(t.docs, [{id: DOC_ROOT, notebookId: NB, path: `/${DOC_ROOT}.sy`}]);
});

test("v3.9 notebook root (id === notebookId, path '/')", () => {
    const t = targets.targetsFromMenu({type: "notebook", items: [{id: NB, path: "/", notebookId: NB}], elements: []});
    assert.deepEqual(t.notebookIds, [NB]);
    assert.deepEqual(t.docs, []);
});

test("v3.9 multi-selection mixes notebooks and documents", () => {
    const t = targets.targetsFromMenu({
        type: "items",
        items: [
            {id: NB, path: "/", notebookId: NB},
            {id: DOC_CHILD, path: `/${DOC_ROOT}/${DOC_CHILD}.sy`, notebookId: NB},
            {id: DOC_OTHER, path: `/${DOC_OTHER}.sy`, notebookId: NB2}
        ],
        elements: []
    });
    assert.deepEqual(t.notebookIds, [NB]);
    assert.deepEqual(t.docs.map((d) => d.id), [DOC_CHILD, DOC_OTHER]);
});

test("v3.8 items without notebookId fall back to the selected elements", () => {
    const ul = make({"data-url": NB2}, null, "ul");
    const row = make({"data-node-id": DOC_OTHER, "data-type": "navigation-file", "data-path": `/${DOC_OTHER}.sy`}, ul);
    const t = targets.targetsFromMenu({type: "doc", items: [{id: DOC_OTHER, path: `/${DOC_OTHER}.sy`}], elements: [row]});
    assert.deepEqual(t.docs, [{id: DOC_OTHER, notebookId: NB2, path: `/${DOC_OTHER}.sy`}]);
});

test("v3.8 notebook item without notebookId resolves from its element", () => {
    const ul = make({"data-url": NB}, null, "ul");
    const root = make({"data-type": "navigation-root", "data-path": "/", "data-node-id": ""}, ul);
    const t = targets.targetsFromMenu({type: "notebook", items: [{id: NB, path: "/"}], elements: [root]});
    assert.deepEqual(t.notebookIds, [NB]);
});

test("v3.9.1 elements use data-tree-key to identify the notebook", () => {
    const row = make({"data-type": "navigation-file", "data-node-id": DOC_GRAND, "data-path": `/${DOC_ROOT}/${DOC_CHILD}/${DOC_GRAND}.sy`, "data-tree-key": `notebook:${NB}/${DOC_ROOT}/${DOC_CHILD}/${DOC_GRAND}`});
    const t = targets.targetsFromMenu({type: "doc", elements: [row]});
    assert.deepEqual(t.docs, [{id: DOC_GRAND, notebookId: NB, path: `/${DOC_ROOT}/${DOC_CHILD}/${DOC_GRAND}.sy`}]);
});

test("v3.5 elements only: open document, notebook root and closed notebook", () => {
    const ul = make({"data-url": NB}, null, "ul");
    const root = make({"data-type": "navigation-root", "data-path": "/"}, ul);
    const doc = make({"data-type": "navigation-file", "data-node-id": DOC_ROOT, "data-path": `/${DOC_ROOT}.sy`}, ul);
    const closed = make({"data-url": NB2}); // no data-type, no data-node-id
    const t = targets.targetsFromMenu({type: "items", elements: [root, doc, closed]});
    assert.deepEqual(t.notebookIds, [NB, NB2]);
    assert.deepEqual(t.docs, [{id: DOC_ROOT, notebookId: NB, path: `/${DOC_ROOT}.sy`}]);
    assert.equal(t.skipped, 0);
});

test("v3.5 multi-selection of two documents", () => {
    const ul = make({"data-url": NB}, null, "ul");
    const a = make({"data-type": "navigation-file", "data-node-id": DOC_ROOT, "data-path": `/${DOC_ROOT}.sy`}, ul);
    const b = make({"data-type": "navigation-file", "data-node-id": DOC_OTHER, "data-path": `/${DOC_OTHER}.sy`}, ul);
    const t = targets.targetsFromMenu({type: "docs", elements: [a, b]});
    assert.deepEqual(t.docs.map((d) => d.id), [DOC_ROOT, DOC_OTHER]);
});

test("malformed input is ignored safely", () => {
    assert.deepEqual(targets.targetsFromMenu(null), {notebookIds: [], docs: [], skipped: 0});
    assert.deepEqual(targets.targetsFromMenu({}), {notebookIds: [], docs: [], skipped: 0});
    const t = targets.targetsFromMenu({items: [{id: "bad", path: "/x.sy"}, null], elements: []});
    assert.deepEqual(t.docs, []);
    assert.equal(t.skipped, 2);
    const t2 = targets.targetsFromMenu({elements: [null, {}]});
    assert.equal(t2.skipped, 2);
    // a NodeList-like object (not an array) is accepted
    const t3 = targets.targetsFromMenu({elements: {0: make({"data-url": NB}), length: 1}});
    assert.deepEqual(t3.notebookIds, [NB]);
});

test("targetsFromEditor reads the protyle root", () => {
    const t = targets.targetsFromEditor({protyle: {block: {rootID: DOC_ROOT}, notebookId: NB}});
    assert.deepEqual(t.docs, [{id: DOC_ROOT, notebookId: NB, path: ""}]);
    assert.equal(targets.targetsFromEditor({protyle: {block: {}}}), null);
    assert.equal(targets.targetsFromEditor(undefined), null);
    // getAllEditor() entries are Protyle objects themselves
    const t2 = targets.targetsFromEditor({block: {rootID: DOC_ROOT}, notebookId: NB});
    assert.equal(t2.docs[0].id, DOC_ROOT);
});

/* ---------------- plan building ---------------- */

const NOTEBOOKS = [
    {id: NB, name: "CB-Test", closed: false, encrypted: false},
    {id: NB2, name: "Closed nb", closed: true, encrypted: false},
    {id: "20261230181259-zzzzzzz", name: "Secret", closed: false, encrypted: true}
];

test("buildPlan: notebook target covers its documents", () => {
    const plan = targets.buildPlan({notebookIds: [NB], docs: []}, true, NOTEBOOKS);
    assert.deepEqual(plan.notebookIds, [NB]);
    assert.deepEqual(plan.docTargets, []);
    assert.equal(plan.empty, false);
});

test("buildPlan: descendants flag follows includeSubdocs", () => {
    const on = targets.buildPlan({notebookIds: [], docs: [{id: DOC_ROOT, notebookId: NB, path: `/${DOC_ROOT}.sy`}]}, true, NOTEBOOKS);
    assert.deepEqual(on.docTargets, [{id: DOC_ROOT, box: NB, descendants: true}]);
    const off = targets.buildPlan({notebookIds: [], docs: [{id: DOC_ROOT, notebookId: NB, path: `/${DOC_ROOT}.sy`}]}, false, NOTEBOOKS);
    assert.deepEqual(off.docTargets, [{id: DOC_ROOT, box: NB, descendants: false}]);
});

test("buildPlan: document inside a selected notebook is dropped", () => {
    const plan = targets.buildPlan({
        notebookIds: [NB],
        docs: [
            {id: DOC_CHILD, notebookId: NB, path: `/${DOC_ROOT}/${DOC_CHILD}.sy`},
            {id: DOC_OTHER, notebookId: "20261230181259-zzzzzzz", path: `/${DOC_OTHER}.sy`}
        ]
    }, true, NOTEBOOKS);
    assert.deepEqual(plan.notebookIds, [NB]);
    assert.deepEqual(plan.docTargets.map((t) => t.id), [DOC_OTHER]);
    assert.deepEqual(plan.encrypted.map((n) => n.name), ["Secret"]);
});

test("buildPlan: closed notebooks are reported, not queried", () => {
    const plan = targets.buildPlan({notebookIds: [NB2], docs: []}, true, NOTEBOOKS);
    assert.deepEqual(plan.closed, [{id: NB2, name: "Closed nb"}]);
    assert.equal(plan.empty, true);
});

test("buildPlan: selected parent without descendants + child both kept when not recursive", () => {
    const plan = targets.buildPlan({
        notebookIds: [],
        docs: [
            {id: DOC_ROOT, notebookId: NB, path: `/${DOC_ROOT}.sy`},
            {id: DOC_CHILD, notebookId: NB, path: `/${DOC_ROOT}/${DOC_CHILD}.sy`}
        ]
    }, false, NOTEBOOKS);
    assert.deepEqual(plan.docTargets.map((t) => t.id), [DOC_ROOT, DOC_CHILD]);
    const rec = targets.buildPlan({
        notebookIds: [],
        docs: [
            {id: DOC_ROOT, notebookId: NB, path: `/${DOC_ROOT}.sy`},
            {id: DOC_CHILD, notebookId: NB, path: `/${DOC_ROOT}/${DOC_CHILD}.sy`}
        ]
    }, true, NOTEBOOKS);
    assert.deepEqual(rec.docTargets.map((t) => t.id), [DOC_ROOT]);
});

/* ---------------- language lists ---------------- */

const HLJS = ["python", "javascript", "Typescript", "go", "rust", "c", "cpp", "sql", "bash", "shell", "xml", "css", "json", "yaml", "markdown", "plaintext", "lua", "kotlin", "dart", "swift", "scala", "elixir", "haskell", "r", "perl", "php", "ruby", "java", "csharp", "mermaid", "x86asm", "nginx", "dos"];

test("buildLanguageList: common first, the rest sorted and deduplicated case-insensitively", () => {
    const lists = targets.buildLanguageList(HLJS);
    assert.equal(lists.common[0], "c");
    assert.ok(lists.common.includes("mermaid"));
    assert.ok(!lists.common.includes("javascript" === "js" ? "js" : "__"));
    const all = lists.extra.map((l) => l.toLowerCase());
    assert.equal(new Set(all).size, all.length, "no duplicates");
    assert.ok(!lists.extra.includes("python"));
    assert.ok(!lists.extra.includes("mermaid"));
    assert.ok(!lists.extra.includes("Typescript"), "duplicate of typescript removed");
    assert.ok(lists.extra.includes("kotlin"));
    assert.ok(lists.extra.includes("js"), "alias included");
    assert.ok(lists.extra.includes("graphviz"), "render language included");
    const sorted = lists.extra.slice().sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
    assert.deepEqual(lists.extra, sorted);
    // garbage entries are ignored; aliases and render languages are always offered
    const dirty = targets.buildLanguageList(["ok", "bad lang", "", null, 3, "x".repeat(40)]);
    const extras = dirty.common.concat(dirty.extra).filter((l) =>
        !core.COMMON_LANGUAGES.includes(l) && !core.RENDER_LANGUAGES.includes(l) && !core.ALIAS_LANGUAGES.includes(l));
    assert.deepEqual(extras, ["ok"]);
});

test("filterLanguages: exact, prefix, substring ordering", () => {
    const lists = targets.buildLanguageList(HLJS);
    const view = targets.filterLanguages("py", lists);
    assert.equal(view.matched[0], "python");
    const js = targets.filterLanguages("js", lists);
    assert.equal(js.matched[0], "js", "exact alias first");
    assert.ok(js.matched.includes("json"));
    const none = targets.filterLanguages("zzzz", lists);
    assert.deepEqual(none.matched, []);
    const empty = targets.filterLanguages("  ", lists);
    assert.equal(empty.matched, null);
    assert.deepEqual(empty.common, lists.common);
    const ts = targets.filterLanguages("typesc", lists);
    assert.deepEqual(ts.matched, ["typescript"]);
});

test("isKnownLanguage ignores case", () => {
    const lists = targets.buildLanguageList(HLJS);
    assert.equal(targets.isKnownLanguage("Python", lists), true);
    assert.equal(targets.isKnownLanguage("c++", lists), false);
});

/* ---------------- dialog templates ---------------- */

const tt = (dict) => (key, params) => {
    const template = dict[key] || key;
    return params ? core.formatMessage(template, params) : template;
};

test("targetChips escapes names and limits", () => {
    const out = html.targetChips({notebooks: [{name: "<b>NB</b>", closed: false}], docs: [{title: 'a "doc"'}], moreCount: 3}, tt({notebookLabel: "笔记本", moreTargets: "另有 ${count} 项"}));
    assert.ok(out.includes("&lt;b&gt;NB&lt;/b&gt;"));
    assert.ok(out.includes("a &quot;doc&quot;"));
    assert.ok(out.includes("另有 3 项"));
    assert.equal(out.includes("<b>"), false);
});

test("statChips marks the selection and offers a pick attribute only for valid non-empty languages", () => {
    const out = html.statChips([{lang: "", count: 2}, {lang: "python", count: 1}, {lang: "c++", count: 1}], "python", tt({noLanguage: "无语言", pickStatHint: "pick"}));
    assert.ok(out.includes("无语言"));
    assert.ok(out.includes("data-lang-pick=\"c++\""));
    assert.equal(out.includes("data-lang-pick=\"\""), false);
    assert.ok(out.includes("cbn-chip--active"));
});

test("pickerBody: grouped lists, custom language and invalid custom name", () => {
    const lists = targets.buildLanguageList(HLJS);
    const dict = {
        commonLanguages: "常用", moreLanguages: "全部", searchResults: "搜索结果", useCustom: "使用“${lang}”",
        customInvalid: "不合法", noMatches: "无匹配", noLanguage: "无语言"
    };
    const grouped = html.pickerBody(targets.filterLanguages("", lists), lists, "", "", tt(dict));
    assert.ok(grouped.includes("常用") && grouped.includes("全部"));
    assert.ok(grouped.includes("data-lang=\"python\""));

    const custom = html.pickerBody(targets.filterLanguages("zig", lists), lists, "zig", "", tt(dict));
    assert.ok(custom.includes("data-custom=\"zig\""));
    assert.ok(custom.includes("使用“zig”"));

    const invalid = html.pickerBody(targets.filterLanguages("bad lang!", lists), lists, "bad lang!", "", tt(dict));
    assert.ok(invalid.includes("cbn-custom--invalid"));
    assert.equal(invalid.includes("data-custom"), false);

    // a known language typed in full gets no custom button
    const known = html.pickerBody(targets.filterLanguages("python", lists), lists, "python", "", tt(dict));
    assert.equal(known.includes("data-custom"), false);
    assert.ok(known.includes("data-lang=\"python\""));
});

test("resultHtml: success, partial failure with list, and network failure", () => {
    const dict = {
        resultTitle: "处理完成", resultPartial: "部分完成", resultFailed: "未能完成", resultUpdated: "已修改",
        resultSkipped: "已是目标语言", resultFailedCount: "失败", resultElapsed: "耗时 ${seconds} 秒",
        resultPending: "另有 ${count} 个未处理", alreadyTarget: "全部已是“${lang}”", failureListTitle: "失败列表",
        failureItem: "${doc} · 第 ${index} 个代码块", failureUnknownDoc: "未知文档", failRead: "无法读取", failParse: "无法解析",
        failMissing: "已不存在", failUpdate: "写入失败", failUpdateDetail: "写入失败：${msg}", failuresMore: "仅列出前 ${shown} 条，其余 ${rest} 条",
        errorNetwork: "无法连接到内核"
    };
    const T = tt(dict);
    const titleOf = (id) => (id === "r1" ? "Root doc" : "未知文档");

    const ok = html.resultHtml({lang: "python", total: 3, updated: 2, skipped: 1, failed: 0, pending: 0, failures: [], failuresTotal: 0}, titleOf, 1234, T);
    assert.ok(ok.includes("处理完成"));
    assert.ok(ok.includes("1.2"));
    assert.equal(ok.includes("失败列表"), false);

    const partial = html.resultHtml({
        lang: "python", total: 4, updated: 1, skipped: 0, failed: 2, pending: 1, failuresTotal: 2,
        failures: [
            {id: "b1", rootId: "r1", index: 2, kind: "update", msg: "block not found"},
            {id: "b2", rootId: "rx", index: 1, kind: "read", msg: "500"}
        ]
    }, titleOf, 500, T);
    assert.ok(partial.includes("部分完成"));
    assert.ok(partial.includes("Root doc · 第 2 个代码块"));
    assert.ok(partial.includes("写入失败：block not found"));
    assert.ok(partial.includes("未知文档 · 第 1 个代码块"));
    assert.ok(partial.includes("无法读取"));
    assert.ok(partial.includes("另有 1 个未处理"));

    const network = html.resultHtml({lang: "go", total: 5, updated: 0, skipped: 0, failed: 0, pending: 5, failures: [], failuresTotal: 0, networkFailed: true}, titleOf, 100, T);
    assert.ok(network.includes("未能完成"));
    assert.ok(network.includes("无法连接到内核"));
    assert.ok(network.includes("另有 5 个未处理"));

    const same = html.resultHtml({lang: "c", total: 2, updated: 0, skipped: 2, failed: 0, pending: 0, failures: [], failuresTotal: 0}, titleOf, 10, T);
    assert.ok(same.includes("全部已是“c”"));

    const overflow = html.resultHtml({
        lang: "c", total: 60, updated: 0, skipped: 0, failed: 60, pending: 0, failuresTotal: 60,
        failures: [{id: "x", rootId: "r1", index: 1, kind: "parse", msg: ""}]
    }, titleOf, 10, T);
    assert.ok(overflow.includes("仅列出前 1 条，其余 59 条"));
});

test("bodyHtml states do not throw with minimal models", () => {
    const T = tt({loading: "加载中", renderNote: "渲染", loading: "加载中"});
    assert.ok(html.bodyHtml("loading", {}, T).includes("加载中"));
    assert.ok(html.bodyHtml("error", {title: "t", text: "m"}, T).includes("m"));
    assert.ok(html.bodyHtml("empty", {hint: "h"}, T).includes("h"));
    const ready = html.bodyHtml("ready", {total: 1, stats: [], selected: "python", pickerHtml: "<x>"}, T);
    assert.ok(ready.includes("data-role=\"search\""));
    assert.ok(ready.includes("data-role=\"picker\""));
    assert.equal(ready.includes("data-role=\"rendernote\" hidden"), true);
    // when selected is a render language the note row is visible and filled
    const renderSel = html.bodyHtml("ready", {total: 1, stats: [], selected: "mermaid", pickerHtml: ""}, tt({renderNote: "渲染"}));
    assert.equal(renderSel.includes("data-role=\"rendernote\" hidden"), false);
    assert.ok(renderSel.includes("渲染"));
    assert.ok(html.selectionHtml("mermaid", tt({renderNote: "渲染"})).includes("渲染"));
    assert.equal(html.selectionHtml("python", tt({renderNote: "渲染"})).includes("渲染"), false);
});

/* ---------------- auto-detect mode templates ---------------- */

const AUTO_DICT = {
    targetLanguage: "目标语言", modeFixed: "指定语言", modeAuto: "自动识别", autoUnavailable: "缺少高亮组件",
    autoTitle: "自动识别语言", autoText: "逐个读取代码块内容，推断最匹配的语言并写回。",
    autoPoint1: "要点一", autoPoint2: "要点二", autoPoint3: "要点三", autoPoint4: "要点四",
    searchPlaceholder: "搜索", notChosen: "尚未选择", noLanguage: "无语言", pickStatHint: "点击选中",
    renderNote: "渲染", statsTitle: "当前语言", blocksCount: "共 ${count} 个代码块", commonLanguages: "常用",
    moreLanguages: "全部"
};

test("modeSwitchHtml marks the active mode and disables auto when unavailable", () => {
    const T = tt(AUTO_DICT);
    const fixed = html.modeSwitchHtml("fixed", true, T);
    assert.ok(fixed.includes("data-role=\"modes\""));
    assert.ok(fixed.includes("data-mode=\"fixed\""));
    assert.ok(fixed.includes("data-mode=\"auto\""));
    assert.ok(/data-mode="fixed"[^>]*aria-selected="true"/.test(fixed));
    assert.ok(/data-mode="auto"[^>]*aria-selected="false"/.test(fixed));
    assert.ok(fixed.includes("cbn-mode__btn--active"));
    assert.equal(fixed.includes(" disabled"), false);

    const auto = html.modeSwitchHtml("auto", true, T);
    assert.ok(/data-mode="auto"[^>]*aria-selected="true"/.test(auto));
    assert.ok(/data-mode="fixed"[^>]*aria-selected="false"/.test(auto));

    const off = html.modeSwitchHtml("fixed", false, T);
    assert.ok(/data-mode="auto"[^>]*disabled title="缺少高亮组件"/.test(off));

    // anything unknown behaves as fixed
    assert.ok(/data-mode="fixed"[^>]*aria-selected="true"/.test(html.modeSwitchHtml(undefined, true, T)));
});

test("autoPanelHtml lists the four points, or the unavailable notice", () => {
    const T = tt(AUTO_DICT);
    const on = html.autoPanelHtml(true, T);
    assert.ok(on.includes("自动识别语言"));
    assert.ok(on.includes("逐个读取代码块内容"));
    for (const key of ["autoPoint1", "autoPoint2", "autoPoint3", "autoPoint4"]) {
        assert.ok(on.includes(AUTO_DICT[key]), key);
    }
    assert.equal(on.includes("cbn-auto__unavailable"), false);
    const off = html.autoPanelHtml(false, T);
    assert.ok(off.includes("cbn-auto__unavailable"));
    assert.ok(off.includes("缺少高亮组件"));
    assert.equal(off.includes("autoPoint1"), false);
});

test("autoSelectionHtml shows the auto tag with its own icon", () => {
    const out = html.autoSelectionHtml(tt(AUTO_DICT));
    assert.ok(out.includes("cbn-selection__tag--auto"));
    assert.ok(out.includes("自动识别"));
    assert.ok(out.includes("#iconCbnWand"));
});

test("bodyHtml ready: fixed panel by default, auto panel + no pick chips in auto mode", () => {
    const T = tt(AUTO_DICT);
    const stats = [{lang: "c", count: 3}, {lang: "python", count: 1}];
    const fixed = html.bodyHtml("ready", {total: 4, stats, selected: "python", mode: "fixed", autoAvailable: true, pickerHtml: "<x>"}, T);
    assert.ok(/class="cbn-fixed-panel" data-role="fixedpanel">/.test(fixed));
    assert.ok(/class="cbn-auto-panel" data-role="autopanel" hidden>/.test(fixed));
    assert.ok(fixed.includes("data-lang-pick=\"c\""));
    assert.ok(fixed.includes("data-role=\"search\""));
    assert.ok(/data-mode="fixed"[^>]*aria-selected="true"/.test(fixed));

    const auto = html.bodyHtml("ready", {total: 4, stats, selected: "python", mode: "auto", autoAvailable: true, pickerHtml: "<x>"}, T);
    assert.ok(/class="cbn-fixed-panel" data-role="fixedpanel" hidden>/.test(auto));
    assert.ok(/class="cbn-auto-panel" data-role="autopanel">/.test(auto));
    assert.equal(auto.includes("data-lang-pick"), false, "stats chips are not pickable in auto mode");
    assert.equal(auto.includes("cbn-chip--active"), false, "no chip is highlighted in auto mode");
    assert.ok(auto.includes("data-role=\"autopanel\"") && auto.includes("要点一"));
    assert.ok(/class="cbn-selection"[^>]*><span class="cbn-selection__tag cbn-selection__tag--auto"/.test(auto));
    assert.ok(/data-mode="auto"[^>]*aria-selected="true"/.test(auto));

    // auto unavailable: switch disabled + notice inside the auto panel
    const unavailable = html.bodyHtml("ready", {total: 4, stats, selected: "", mode: "auto", autoAvailable: false, pickerHtml: ""}, T);
    assert.ok(/data-mode="auto"[^>]*disabled/.test(unavailable));
    assert.ok(unavailable.includes("cbn-auto__unavailable"));
});

test("statChips: allowPick=false drops the pick attribute", () => {
    const T = tt(AUTO_DICT);
    const out = html.statChips([{lang: "c", count: 2}, {lang: "python", count: 1}], "", T, false);
    assert.equal(out.includes("data-lang-pick"), false);
    assert.equal(out.includes("cbn-chip--active"), false);
    assert.ok(out.includes("cbn-chip--stat"));
    assert.ok(out.includes(">2<") || out.includes(">2</span>"));
    const on = html.statChips([{lang: "c", count: 2}], "c", T, true);
    assert.ok(on.includes("data-lang-pick=\"c\""));
    assert.ok(on.includes("cbn-chip--active"));
});

test("resultHtml auto mode: four metrics, undetermined note and language distribution", () => {
    const dict = Object.assign({}, AUTO_DICT, {
        resultTitle: "处理完成", resultPartial: "部分完成", resultFailed: "未能完成", resultUpdated: "已修改",
        resultSkippedAuto: "已是匹配语言", resultSkipped: "已是目标语言", resultUndetermined: "未识别",
        resultUndeterminedNote: "${count} 个代码块无法判断语言，已保持原样。", resultFailedCount: "失败",
        resultElapsed: "耗时 ${seconds} 秒", resultPending: "另有 ${count} 个未处理", alreadyTarget: "全部已是“${lang}”",
        autoNothingToChange: "所有代码块都已是最匹配的语言，无需修改。", autoDistTitle: "已修改的语言分布",
        failureListTitle: "失败列表", failureItem: "${doc} · 第 ${index} 个代码块", failureUnknownDoc: "未知文档",
        failRead: "无法读取", failParse: "无法解析", failMissing: "已不存在", failUpdate: "写入失败",
        failUpdateDetail: "写入失败：${msg}", failuresMore: "仅列出前 ${shown} 条，其余 ${rest} 条", errorNetwork: "无法连接到内核"
    });
    const T = tt(dict);
    const titleOf = (id) => (id === "r1" ? "Root doc" : "未知文档");

    const mixed = html.resultHtml({
        mode: "auto", lang: "", total: 6, updated: 3, skipped: 1, undetermined: 2, failed: 0, pending: 0,
        updatedByLanguage: [{lang: "python", count: 2}, {lang: "javascript", count: 1}], failures: [], failuresTotal: 0
    }, titleOf, 250, T);
    assert.ok(mixed.includes("cbn-metrics--4"));
    assert.ok(mixed.includes("处理完成"));
    assert.ok(mixed.includes("已是匹配语言"));
    assert.ok(mixed.includes("未识别"));
    assert.ok(mixed.includes("2 个代码块无法判断语言，已保持原样。"));
    assert.ok(mixed.includes("已修改的语言分布"));
    assert.ok(mixed.includes("python") && mixed.includes("javascript"));
    assert.ok(mixed.includes("cbn-chip--dist"));
    assert.equal(mixed.includes("全部已是"), false);
    assert.equal(mixed.includes("已是目标语言"), false, "fixed-mode wording is not used in auto mode");
    assert.equal(mixed.includes("失败列表"), false);

    // nothing to change: every block already matched, no undetermined ones
    const same = html.resultHtml({
        mode: "auto", lang: "", total: 2, updated: 0, skipped: 2, undetermined: 0, failed: 0, pending: 0,
        updatedByLanguage: [], failures: [], failuresTotal: 0
    }, titleOf, 10, T);
    assert.ok(same.includes("所有代码块都已是最匹配的语言，无需修改。"));
    assert.equal(same.includes("已修改的语言分布"), false);
    assert.equal(same.includes("已是目标语言"), false);

    // skipped > 0 with undetermined > 0 is not "all same"
    const mixedSkip = html.resultHtml({
        mode: "auto", lang: "", total: 2, updated: 0, skipped: 1, undetermined: 1, failed: 0, pending: 0,
        updatedByLanguage: [], failures: [], failuresTotal: 0
    }, titleOf, 10, T);
    assert.equal(mixedSkip.includes("所有代码块都已是最匹配的语言"), false);
    assert.ok(mixedSkip.includes("1 个代码块无法判断语言，已保持原样。"));

    // failures still listed in auto mode
    const partial = html.resultHtml({
        mode: "auto", lang: "", total: 3, updated: 1, skipped: 0, undetermined: 0, failed: 2, pending: 0,
        updatedByLanguage: [{lang: "go", count: 1}], failures: [{id: "b1", rootId: "r1", index: 2, kind: "update", msg: "locked"}], failuresTotal: 2
    }, titleOf, 100, T);
    assert.ok(partial.includes("部分完成"));
    assert.ok(partial.includes("Root doc · 第 2 个代码块"));
    assert.ok(partial.includes("写入失败：locked"));

    // fixed mode output is unchanged: 3 metrics, skipped wording, no distribution
    const fixed = html.resultHtml({
        mode: "fixed", lang: "python", total: 3, updated: 2, skipped: 1, undetermined: 0, failed: 0, pending: 0,
        updatedByLanguage: [{lang: "python", count: 2}], failures: [], failuresTotal: 0
    }, titleOf, 10, T);
    assert.ok(fixed.includes("cbn-metrics\""));
    assert.equal(fixed.includes("cbn-metrics--4"), false);
    assert.ok(fixed.includes("已是目标语言"));
    assert.equal(fixed.includes("已修改的语言分布"), false);
    assert.equal(fixed.includes("未识别"), false);
});

/* ---------------- language map mode templates ---------------- */

const MAP_DICT = Object.assign({}, AUTO_DICT, {
    modeMapped: "语言映射", mapTitle: "按映射表改写语言", mapText: "说明文字", mapPlaceholder: "每行一条",
    mapSummary: "${hits} 个代码块命中映射（共 ${count} 条规则）", mapSummaryNone: "${count} 条规则，当前范围内没有代码块命中映射", mapRuleCount: "${count} 条规则", mapNoRules: "还没有规则",
    mapEmptyHint: "还没有映射规则。", mapUnsaved: "有未保存的修改", mapSaved: "已保存", mapSaveFailed: "保存失败",
    mapErrFormat: "第 ${line} 行格式不正确。", mapErrInvalidFrom: "第 ${line} 行源不合法。", mapErrInvalidTo: "第 ${line} 行目标不合法。",
    mapErrSelf: "第 ${line} 行相同。", mapErrDuplicate: "第 ${line} 行源“${key}”重复。", startMapped: "按映射修改",
    mapNeedRules: "请先填写映射规则", mapNoMatch: "没有命中映射。", resultSkippedMap: "未命中映射", mapNothingToChange: "都已命中。",
    resultTitle: "处理完成", resultPartial: "部分完成", resultUpdated: "已修改", resultFailedCount: "失败",
    resultElapsed: "耗时 ${seconds} 秒", resultPending: "另有 ${count} 个未处理", failureListTitle: "失败列表",
    failureItem: "${doc} · 第 ${index} 个代码块", failureUnknownDoc: "未知文档", failRead: "无法读取", failParse: "无法解析",
    failMissing: "已不存在", failUpdate: "写入失败", failUpdateDetail: "写入失败：${msg}", failuresMore: "仅列出前 ${shown} 条",
    errorNetwork: "无法连接到内核", autoDistTitle: "已修改的语言分布"
});

test("modeSwitchHtml: three tabs, mapped active state and aria-selected", () => {
    const T = tt(MAP_DICT);
    const fixed = html.modeSwitchHtml("fixed", true, T);
    assert.ok(fixed.includes("cbn-mode--3"));
    assert.equal((fixed.match(/data-mode="/g) || []).length, 3);
    assert.ok(/data-mode="fixed"[^>]*aria-selected="true"/.test(fixed));
    assert.ok(/data-mode="mapped"[^>]*aria-selected="false"/.test(fixed));
    assert.ok(/data-mode="auto"[^>]*aria-selected="false"/.test(fixed));
    const mapped = html.modeSwitchHtml("mapped", true, T);
    assert.ok(/data-mode="mapped"[^>]*cbn-mode__btn--active/.test(mapped) || /cbn-mode__btn--active[^>]*data-mode="mapped"/.test(mapped));
    assert.ok(/data-mode="mapped"[^>]*aria-selected="true"/.test(mapped));
    assert.ok(/data-mode="fixed"[^>]*aria-selected="false"/.test(mapped));
    // mapped stays usable without the highlight.js component
    const noHljs = html.modeSwitchHtml("mapped", false, T);
    assert.ok(/data-mode="auto"[^>]*disabled/.test(noHljs));
    assert.equal(/data-mode="mapped"[^>]*disabled/.test(noHljs), false);
    assert.ok(noHljs.includes("语言映射"));
});

test("mapPanelHtml: textarea value escaped, textarea is not disabled in ready state", () => {
    const T = tt(MAP_DICT);
    const out = html.mapPanelHtml({draft: "js = javascript\nc++ = cpp", rules: [], hits: 0}, T);
    assert.ok(out.includes("<textarea"));
    assert.ok(out.includes("data-role=\"mapinput\""));
    assert.ok(out.includes(">js = javascript\nc++ = cpp</textarea>"));
    assert.ok(out.includes("data-role=\"mapdyn\""));
    assert.ok(out.includes("placeholder=\"每行一条\""));
    assert.ok(out.includes("aria-label=\"按映射表改写语言\""));
    const xss = html.mapPanelHtml({draft: "<script>\"&", rules: [], hits: 0}, T);
    assert.ok(xss.includes("&lt;script&gt;&quot;&amp;</textarea>"));
    assert.equal(xss.includes("<script>"), false);
});

test("mapDynHtml: empty hint, saved state, unsaved state, error, save failure", () => {
    const T = tt(MAP_DICT);
    const empty = html.mapDynHtml({rules: [], hits: 0}, T);
    assert.ok(empty.includes("还没有映射规则。"));
    assert.ok(empty.includes("data-role=\"mapsummary\"") || empty.includes("cbn-map__empty"));
    assert.equal(empty.includes("data-role=\"maprules\""), false);

    const saved = html.mapDynHtml({rules: [{from: "js", to: "javascript", count: 3}, {from: "shell", to: "bash", count: 0}], hits: 3}, T);
    assert.ok(saved.includes("已保存"));
    assert.ok(saved.includes("3 个代码块命中映射（共 2 条规则）"));
    assert.ok(saved.includes("data-role=\"maprules\""));
    assert.ok(saved.includes(">js<") && saved.includes(">javascript<"));
    assert.ok(saved.includes("cbn-chip--none"), "a rule with no hit is dimmed");
    assert.equal(saved.includes("data-role=\"mapdirty\""), false);

    // an unsaved but valid draft still previews its rules and hit counts
    const dirty = html.mapDynHtml({rules: [{from: "js", to: "javascript", count: 2}], hits: 2, savedDirty: true}, T);
    assert.ok(dirty.includes("有未保存的修改"));
    assert.ok(dirty.includes("data-role=\"mapdirty\""));
    assert.ok(dirty.includes("data-role=\"maprules\""));
    assert.ok(dirty.includes("2 个代码块命中映射（共 1 条规则）"));
    assert.equal(dirty.includes("已保存"), false);

    // a saved map that matches nothing in scope gets its own wording
    const noMatch = html.mapDynHtml({rules: [{from: "go", to: "golang", count: 0}], hits: 0}, T);
    assert.ok(noMatch.includes("1 条规则，当前范围内没有代码块命中映射"));
    assert.equal(noMatch.includes("已保存"), true);

    const failed = html.mapDynHtml({rules: [], hits: 0, savedFailed: true}, T);
    assert.ok(failed.includes("保存失败"));

    const err = html.mapDynHtml({rules: [{from: "js", to: "x", count: 9}], hits: 9, errorText: "第 2 行格式不正确。"}, T);
    assert.ok(err.includes("data-role=\"maperr\""));
    assert.ok(err.includes("第 2 行格式不正确。"));
    assert.equal(err.includes("data-role=\"maprules\""), false, "no rule chips while the draft is invalid");
    assert.equal(err.includes("已保存"), false);
});

test("mapSelectionHtml: rule count or no-rules wording", () => {
    const T = tt(MAP_DICT);
    const none = html.mapSelectionHtml(T, 0);
    assert.ok(none.includes("还没有规则"));
    assert.ok(none.includes("iconCbnMap"));
    const some = html.mapSelectionHtml(T, 3);
    assert.ok(some.includes("3 条规则"));
});

test("bodyHtml ready mapped: map panel visible, picker/auto panels hidden, stats not clickable", () => {
    const T = tt(MAP_DICT);
    const stats = [{lang: "js", count: 2}, {lang: "python", count: 1}];
    const out = html.bodyHtml("ready", {
        total: 3, stats, selected: "python", mode: "mapped", autoAvailable: true, pickerHtml: "<i>p</i>",
        ruleCount: 1, mapModel: {draft: "js = javascript", rules: [{from: "js", to: "javascript", count: 2}], hits: 2}
    }, T);
    assert.ok(/class="cbn-fixed-panel" data-role="fixedpanel" hidden>/.test(out));
    assert.ok(/class="cbn-auto-panel" data-role="autopanel" hidden>/.test(out));
    assert.ok(/class="cbn-map-panel" data-role="mappanel">/.test(out));
    assert.ok(out.includes("js = javascript</textarea>"));
    assert.ok(out.includes("2 个代码块命中映射（共 1 条规则）"));
    assert.equal(out.includes("data-lang-pick"), false, "stat chips are read-only in mapped mode");
    assert.equal(out.includes("cbn-chip--active"), false, "the fixed-mode selection is not shown as active");
    assert.ok(/class="cbn-selection"[^>]*>.*1 条规则/.test(out));
});

test("bodyHtml ready fixed/auto keep the map panel hidden", () => {
    const T = tt(MAP_DICT);
    const fixed = html.bodyHtml("ready", {total: 1, stats: [], selected: "", mode: "fixed", autoAvailable: true, pickerHtml: "", mapModel: {rules: []}}, T);
    assert.ok(/class="cbn-map-panel" data-role="mappanel" hidden>/.test(fixed));
    assert.ok(/class="cbn-fixed-panel" data-role="fixedpanel">/.test(fixed));
    const auto = html.bodyHtml("ready", {total: 1, stats: [], selected: "", mode: "auto", autoAvailable: true, pickerHtml: "", mapModel: {rules: []}}, T);
    assert.ok(/class="cbn-map-panel" data-role="mappanel" hidden>/.test(auto));
    assert.ok(/class="cbn-auto-panel" data-role="autopanel">/.test(auto));
});

test("resultHtml mapped mode: three metrics, skipped wording, distribution, no undetermined", () => {
    const T = tt(MAP_DICT);
    const titleOf = (id) => (id === "r1" ? "Root doc" : "未知文档");
    const mixed = html.resultHtml({
        mode: "mapped", lang: "", total: 5, updated: 2, skipped: 3, undetermined: 0, failed: 0, pending: 0,
        updatedByLanguage: [{lang: "javascript", count: 1}, {lang: "bash", count: 1}], failures: [], failuresTotal: 0
    }, titleOf, 250, T);
    assert.ok(mixed.includes("处理完成"));
    assert.ok(mixed.includes("result") || mixed.includes("cbn-result--success"));
    assert.ok(mixed.includes("cbn-metrics\""));
    assert.equal(mixed.includes("cbn-metrics--4"), false);
    assert.ok(mixed.includes("未命中映射"));
    assert.ok(mixed.includes("已修改的语言分布"));
    assert.ok(mixed.includes("javascript") && mixed.includes("bash"));
    assert.equal(mixed.includes("已是目标语言"), false);
    assert.equal(mixed.includes("未识别"), false);
    assert.equal(mixed.includes("全部已是"), false);

    const none = html.resultHtml({
        mode: "mapped", lang: "", total: 3, updated: 0, skipped: 3, undetermined: 0, failed: 0, pending: 0,
        updatedByLanguage: [], failures: [], failuresTotal: 0
    }, titleOf, 10, T);
    assert.ok(none.includes("都已命中。"));
    assert.equal(none.includes("已修改的语言分布"), false);

    const partial = html.resultHtml({
        mode: "mapped", lang: "", total: 3, updated: 1, skipped: 1, undetermined: 0, failed: 1, pending: 0,
        updatedByLanguage: [{lang: "bash", count: 1}], failures: [{id: "b1", rootId: "r1", index: 2, kind: "update", msg: "locked"}], failuresTotal: 1
    }, titleOf, 100, T);
    assert.ok(partial.includes("部分完成"));
    assert.ok(partial.includes("cbn-metric--bad"));
    assert.ok(partial.includes("Root doc · 第 2 个代码块"));
    assert.ok(partial.includes("写入失败：locked"));
});
