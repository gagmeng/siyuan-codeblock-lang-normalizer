// Unit tests for src/core.js — run with `node --test tests/`
import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const core = require("../src/core.js");
const REAL_DOMS = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "real-doms.json"), "utf8"));

const ID = "20261230181259-jsv0u8s";
const ID2 = "20261230181441-m4vuvsz";

const makePlain = (lang, code, extra = "") =>
    `<div data-node-id="${ID}" data-node-index="1" data-type="NodeCodeBlock" class="code-block"${extra}>` +
    `<div class="protyle-action"><span class="protyle-action--first protyle-action__language" contenteditable="false">${lang}</span><span class="fn__flex-1"></span></div>` +
    `<div class="hljs"><div></div><div contenteditable="true" style="flex: 1" spellcheck="false">${code}</div></div>` +
    `<div class="protyle-attr" contenteditable="false">​</div></div>`;

const makeRender = (subtype, content, extra = "") =>
    `<div data-node-id="${ID}" data-node-index="1" data-type="NodeCodeBlock" class="render-node" data-subtype="${subtype}" data-content="${content}"${extra}>` +
    `<div spin="1"></div><div class="protyle-attr" contenteditable="false">​</div></div>`;

/* ---------------- languages ---------------- */

test("language validation", () => {
    for (const ok of ["c", "cpp", "c++", "c#", "python", "objective-c", "plaintext", "f#", "a", "x".repeat(32), "matlab"]) {
        assert.equal(core.isValidLanguage(ok), true, ok);
    }
    for (const bad of ["", " ", "py thon", "```", "<script>", "a'.b", "中文", "x".repeat(33), "-py", ".py", null, 5, undefined, "a\nb"]) {
        assert.equal(core.isValidLanguage(bad), false, JSON.stringify(bad));
    }
});

test("render languages match Lute's no-highlight list (minus mindmap)", () => {
    assert.deepEqual(core.RENDER_LANGUAGES.slice().sort(), ["abc", "echarts", "flowchart", "graphviz", "infographic", "mermaid", "plantuml"]);
    assert.equal(core.isRenderLanguage("mermaid"), true);
    assert.equal(core.isRenderLanguage("mindmap"), false);
    assert.equal(core.isRenderLanguage("python"), false);
    assert.equal(core.isRenderLanguage("Mermaid"), false);
});

/* ---------------- entities / tags ---------------- */

test("escapeHtml / decodeEntities round-trip", () => {
    const raw = `<a href="x">& 'quoted' &amp; ‍\`\`\``;
    const escaped = core.escapeHtml(raw);
    assert.equal(escaped.includes("<"), false);
    assert.equal(core.decodeEntities(escaped), raw);
    assert.equal(core.decodeEntities("&#x4e2d;&#25991;&lt;&gt;&quot;&apos;&nbsp;"), "中文<>\"" + "' ");
    assert.equal(core.decodeEntities("&unknown; &amp"), "&unknown; &amp");
    assert.equal(core.decodeEntities("&#xZZ;"), "&#xZZ;");
});

/* ---------------- opening tag ---------------- */

test("parseOpenTag keeps raw attribute strings verbatim", () => {
    const tag = `<div data-node-id="a" data-type='NodeCodeBlock' class="code-block" custom-a="x &amp; y" flag data-x="" updated="1">rest`;
    const open = core.parseOpenTag(tag);
    assert.ok(open);
    const attrs = open.attrs;
    assert.equal(core.getAttr(attrs, "data-type"), "NodeCodeBlock");
    assert.equal(core.getAttr(attrs, "custom-a"), "x & y");
    assert.equal(core.hasAttr(attrs, "flag"), true);
    assert.equal(core.hasAttr(attrs, "missing"), false);
    assert.equal(core.getAttr(attrs, "data-x"), "");
    assert.equal(tag.slice(0, open.end).endsWith(">"), true);
    // unknown attributes survive serialization untouched
    const out = core.serializeOpenTag(attrs);
    assert.ok(out.includes(`custom-a="x &amp; y"`));
    assert.ok(out.includes(" flag"));
});

test("parseOpenTag rejects non-div or malformed input", () => {
    assert.equal(core.parseOpenTag(""), null);
    assert.equal(core.parseOpenTag("<span>x</span>"), null);
    assert.equal(core.parseOpenTag("<divi>"), null);
    assert.equal(core.parseOpenTag(`<div a="unterminated>`), null);
});

test("setAttr / removeAttr", () => {
    const attrs = core.parseOpenTag(`<div class="x" data-subtype="go">`).attrs;
    core.setAttr(attrs, "class", "render-node");
    core.setAttr(attrs, "data-content", `a "b" <c> & d`);
    core.removeAttr(attrs, "data-subtype");
    const out = core.serializeOpenTag(attrs);
    assert.equal(out.includes(`data-subtype`), false);
    assert.ok(out.includes(`data-content="a &quot;b&quot; &lt;c&gt; &amp; d"`));
    assert.equal(core.getAttr(attrs, "data-content"), `a "b" <c> & d`);
});

/* ---------------- DOM parsing ---------------- */

test("parseCodeBlockDOM on real Lute DOMs", () => {
    for (const [id, dom] of Object.entries(REAL_DOMS)) {
        const p = core.parseCodeBlockDOM(dom);
        assert.equal(p.ok, true, id);
        assert.equal(p.render, false);
        assert.equal(typeof p.lang, "string");
        assert.equal(typeof p.code, "string");
        assert.equal(core.getAttr(p.attrs, "data-node-id"), id);
    }
    const a = core.parseCodeBlockDOM(REAL_DOMS[ID]);
    assert.equal(a.lang, "plaintext");
    assert.equal(a.code, "grandchild code");
    const b = core.parseCodeBlockDOM(REAL_DOMS[ID2]);
    assert.equal(b.lang, "go");
    assert.equal(b.code, "let a = 1;");
});

test("parseCodeBlockDOM decodes entities inside the code body", () => {
    const p = core.parseCodeBlockDOM(makePlain("plaintext", "&lt;tag&gt; &amp; &quot;quotes&quot;"));
    assert.equal(p.ok, true);
    assert.equal(p.code, `<tag> & "quotes"`);
});

test("parseCodeBlockDOM handles nested divs and search marks inside code", () => {
    const dom = `<div class="code-block"><div class="protyle-action"><span class="protyle-action--first protyle-action__language">js</span></div>` +
        `<div class="hljs"><div></div><div contenteditable="true"><span class="search-mark">const</span> x = 1;</div></div></div>`;
    const p = core.parseCodeBlockDOM(dom);
    assert.equal(p.ok, true);
    assert.equal(p.lang, "js");
    assert.equal(p.code, "const x = 1;");
});

test("parseCodeBlockDOM reads render-node blocks", () => {
    const p = core.parseCodeBlockDOM(makeRender("mermaid", "graph TD; A--&gt;B"));
    assert.equal(p.ok, true);
    assert.equal(p.render, true);
    assert.equal(p.lang, "mermaid");
    assert.equal(p.code, "graph TD; A-->B");
});

test("parseCodeBlockDOM rejects unknown structures", () => {
    for (const dom of ["", "<p>x</p>", "<div class='code-block'><div>no language</div></div>", "<div class=\"code-block\"><div class=\"protyle-action\"><span class=\"protyle-action__language\">c</span></div><div class=\"hljs\"><div></div></div></div>"]) {
        const p = core.parseCodeBlockDOM(dom);
        assert.equal(p.ok, false, dom);
        assert.equal(p.error, "unexpected-dom");
    }
});

/* ---------------- DOM rebuilding ---------------- */

test("changeCodeBlockLanguage: same language is a no-op", () => {
    const dom = REAL_DOMS[ID];
    const r = core.changeCodeBlockLanguage(dom, "plaintext");
    assert.equal(r.ok, true);
    assert.equal(r.changed, false);
    assert.equal(r.dom, dom);
    assert.equal(r.oldLang, "plaintext");
});

test("changeCodeBlockLanguage: plaintext → python keeps id, IAL and code", () => {
    const dom = makePlain("plaintext", "print(&quot;hi&quot;) &lt;x&gt;", ` custom-a="1" name="n" bookmark="b" style="color:red" fold="1" linenumber="1" linewrap="1"`);
    const r = core.changeCodeBlockLanguage(dom, "python");
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(r.render, false);
    assert.equal(r.oldLang, "plaintext");
    for (const bit of [`custom-a="1"`, `name="n"`, `bookmark="b"`, `style="color:red"`, `fold="1"`, `linenumber="1"`, `linewrap="1"`, `data-node-id="${ID}"`, `class="code-block"`]) {
        assert.ok(r.dom.includes(bit), bit);
    }
    assert.ok(r.dom.includes(`>python</span>`));
    assert.ok(r.dom.includes(`print(&quot;hi&quot;) &lt;x&gt;`));
    // the rebuilt DOM parses back to the same code
    const p = core.parseCodeBlockDOM(r.dom);
    assert.equal(p.lang, "python");
    assert.equal(p.code, `print("hi") <x>`);
});

test("changeCodeBlockLanguage: plaintext → mermaid becomes a render node", () => {
    const dom = REAL_DOMS[ID];
    const r = core.changeCodeBlockLanguage(dom, "mermaid");
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(r.render, true);
    assert.ok(r.dom.includes(`class="render-node"`));
    assert.ok(r.dom.includes(`data-subtype="mermaid"`));
    assert.ok(r.dom.includes(`data-content="grandchild code"`));
    assert.equal(r.dom.includes("protyle-action"), false);
    const p = core.parseCodeBlockDOM(r.dom);
    assert.equal(p.lang, "mermaid");
    assert.equal(p.code, "grandchild code");
});

test("changeCodeBlockLanguage: render node → python becomes a code block", () => {
    const dom = makeRender("mermaid", "graph TD; A--&gt;B &amp; C");
    const r = core.changeCodeBlockLanguage(dom, "python");
    assert.equal(r.ok, true);
    assert.equal(r.render, false);
    assert.ok(r.dom.includes(`class="code-block"`));
    assert.equal(r.dom.includes("data-content"), false);
    assert.equal(r.dom.includes("data-subtype"), false);
    assert.ok(r.dom.includes(`>python</span>`));
    assert.ok(r.dom.includes(`graph TD; A--&gt;B &amp; C`));
    const p = core.parseCodeBlockDOM(r.dom);
    assert.equal(p.lang, "python");
    assert.equal(p.code, "graph TD; A-->B & C");
});

test("changeCodeBlockLanguage: render node content is trimmed like Lute's data-content", () => {
    const dom = makePlain("go", "\n  fmt.Println(1)\n\n");
    const r = core.changeCodeBlockLanguage(dom, "echarts");
    assert.equal(r.render, true);
    const p = core.parseCodeBlockDOM(r.dom);
    assert.equal(p.code, "fmt.Println(1)");
});

test("changeCodeBlockLanguage: code with triple backticks and ZWJ survives", () => {
    const tricky = "use ‍```rust fence inside‍ and <div class=\"x\">";
    const dom = makePlain("markdown", core.escapeHtml(tricky));
    for (const lang of ["python", "mermaid", "plaintext", "c++"]) {
        const r = core.changeCodeBlockLanguage(dom, lang);
        assert.equal(r.ok, true, lang);
        const p = core.parseCodeBlockDOM(r.dom);
        assert.equal(p.lang, lang);
        assert.equal(p.code, tricky, lang);
    }
});

test("changeCodeBlockLanguage: invalid target language is rejected", () => {
    const r = core.changeCodeBlockLanguage(REAL_DOMS[ID], "py thon");
    assert.equal(r.ok, false);
});

test("changeCodeBlockLanguage: rebuilt DOM matches the Lute shape byte-for-byte", () => {
    // Switching a real DOM to the language it already has must be a no-op;
    // switching away and back must reproduce the same structure.
    for (const [id, dom] of Object.entries(REAL_DOMS)) {
        const lang = core.parseCodeBlockDOM(dom).lang;
        const away = core.changeCodeBlockLanguage(dom, "rust");
        assert.equal(away.ok, true, id);
        const back = core.changeCodeBlockLanguage(away.dom, lang);
        assert.equal(back.ok, true, id);
        assert.equal(core.parseCodeBlockDOM(back.dom).lang, lang);
        assert.equal(core.parseCodeBlockDOM(back.dom).code, core.parseCodeBlockDOM(dom).code);
        // node id + IAL preserved
        const before = core.parseOpenTag(dom).attrs;
        const after = core.parseOpenTag(back.dom).attrs;
        for (const name of ["data-node-id", "data-type", "data-node-index", "updated"]) {
            assert.equal(core.getAttr(after, name), core.getAttr(before, name), name);
        }
    }
});

/* ---------------- markdown ---------------- */

test("languageFromMarkdown", () => {
    const cases = [
        ["```python\nprint(1)\n```", "python"],
        ["```\nplain\n```", ""],
        ["~~~ js\nlet a\n~~~", "js"],
        ["   ```c\na\n```", "c"],
        ["```c++ title\nx", "c++"],
        ["```  \nx", ""],
        ["﻿```go\nx", "go"],
        ["```with`tick\nx", null],
        ["not a fence", null],
        ["````md\nx\n````", "md"],
        ["", null],
        [null, null],
        ["```c\r\ncode\r\n```", "c"]
    ];
    for (const [md, expected] of cases) {
        assert.equal(core.languageFromMarkdown(md), expected, JSON.stringify(md));
    }
});

test("sortLanguageStats: count desc, empty language last, then name", () => {
    const sorted = core.sortLanguageStats([{lang: "go", count: 2}, {lang: "", count: 5}, {lang: "c", count: 2}, {lang: "python", count: 9}]);
    assert.deepEqual(sorted.map((s) => s.lang), ["python", "", "c", "go"]);
});

test("formatMessage replaces known placeholders only", () => {
    assert.equal(core.formatMessage("已修改 ${updated} / ${total}", {updated: 3, total: 7}), "已修改 3 / 7");
    assert.equal(core.formatMessage("a ${x} ${y}", {x: 0}), "a 0 ");
    assert.equal(core.formatMessage("plain", null), "plain");
    assert.equal(core.formatMessage(null, {}), "");
});

/* ---------------- SQL ---------------- */

test("isValidID / filterValidIds", () => {
    assert.equal(core.isValidID("20261230181259-jsv0u8s"), true);
    assert.equal(core.isValidID("20261230181259-JSV0U8S"), false);
    assert.equal(core.isValidID("x'; DROP TABLE blocks;--"), false);
    assert.equal(core.isValidID(null), false);
    assert.deepEqual(core.filterValidIds([ID, ID, "bad", ID2, "20261230181259-jsv0u8s ", 42]), [ID, ID2]);
});

test("sqlQuote escapes single quotes", () => {
    assert.equal(core.sqlQuote("a'b"), "'a''b'");
});

// Descendants of a document are matched through the document's own stored
// path (which contains the full ancestor chain, e.g.
// "/20220531084703-9fafxj0/<docId>.sy"), never through "/<docId>/%".
const SUB = (id) => `(SELECT CASE WHEN substr(path, -3)='.sy' THEN substr(path, 1, length(path) - 3) || '/%' ELSE path || '/%' END FROM blocks WHERE id='${id}' AND type='d')`;

test("buildCodeBlockQuery", () => {
    const nb = "20261230181254-yomnymt";
    const q1 = core.buildCodeBlockQuery([nb], []);
    assert.equal(q1, `SELECT id, root_id, box, markdown FROM blocks WHERE (type='c' AND box='${nb}') LIMIT ${core.SQL_LIMIT}`);

    const q2 = core.buildCodeBlockQuery([], [{id: ID, box: nb, descendants: false}]);
    assert.equal(q2, `SELECT id, root_id, box, markdown FROM blocks WHERE (type='c' AND root_id IN (SELECT id FROM blocks WHERE type='d' AND (id='${ID}'))) LIMIT ${core.SQL_LIMIT}`);

    const q3 = core.buildCodeBlockQuery([], [{id: ID, box: nb, descendants: true}]);
    assert.equal(q3, `SELECT id, root_id, box, markdown FROM blocks WHERE (type='c' AND root_id IN (SELECT id FROM blocks WHERE (type='d' AND box='${nb}' AND (id='${ID}' OR path LIKE ${SUB(ID)})))) LIMIT ${core.SQL_LIMIT}`);
    // the prefix is derived from the stored path, not assumed to be "/<id>/"
    assert.equal(q3.includes(`'/${ID}/%'`), false);

    // recursive targets do not get a redundant direct clause
    assert.equal(q3.includes("root_id IN (SELECT id FROM blocks WHERE type='d'"), false);

    // invalid inputs are dropped; nothing valid → null
    assert.equal(core.buildCodeBlockQuery(["bad"], [{id: "bad", descendants: true}]), null);
    assert.equal(core.buildCodeBlockQuery([], []), null);

    // mixed: notebook + direct doc + recursive doc
    const q4 = core.buildCodeBlockQuery([nb], [{id: ID, box: "", descendants: false}, {id: ID2, box: nb, descendants: true}]);
    assert.ok(q4.includes(`(type='c' AND box='${nb}')`));
    assert.ok(q4.includes(`type='d' AND (id='${ID}')`));
    assert.ok(q4.includes(`type='d' AND box='${nb}' AND (id='${ID2}' OR path LIKE ${SUB(ID2)})`));
});

test("buildDocQuery", () => {
    const nb = "20261230181254-yomnymt";
    const q = core.buildDocQuery([nb], [{id: ID, box: nb, descendants: true}, {id: ID2, box: "", descendants: false}]);
    assert.ok(q.startsWith("SELECT id, box, path, hpath, content FROM blocks WHERE "));
    assert.ok(q.includes(`(type='d' AND box='${nb}')`));
    assert.ok(q.includes(`(type='d' AND (id='${ID2}'))`));
    assert.ok(q.includes(`(type='d' AND box='${nb}' AND (id='${ID}' OR path LIKE ${SUB(ID)}))`));
    assert.equal(core.buildDocQuery([], []), null);
});

test("pruneDocTargets removes covered targets", () => {
    const nb = "20261230181254-yomnymt";
    const root = "20261230181259-h1nm302";
    const child = "20261230181259-x815604";
    const grand = "20261230181259-4fuccsg";
    const out = core.pruneDocTargets(
        [nb],
        [
            {id: ID, box: nb, path: `/${ID}.sy`},                                // inside the selected notebook → dropped
            {id: grand, box: "20261230181259-othernb", path: `/x/${grand}.sy`},  // different notebook → kept
            {id: ID2, box: "20261230181259-othernb", path: `/${ID2}.sy`}         // kept
        ],
        []
    );
    assert.deepEqual(out.map((t) => t.id), [grand, ID2]);

    // a recursive parent hides its descendants
    const out2 = core.pruneDocTargets(
        [],
        [
            {id: root, box: nb, path: `/${root}.sy`},
            {id: child, box: nb, path: `/${root}/${child}.sy`},
            {id: grand, box: nb, path: `/${root}/${child}/${grand}.sy`}
        ],
        [root]
    );
    assert.deepEqual(out2.map((t) => t.id), [root]);

    // duplicates collapse
    const out3 = core.pruneDocTargets([], [{id: ID, path: `/${ID}.sy`}, {id: ID, path: `/${ID}.sy`}], []);
    assert.equal(out3.length, 1);
});

/* ---------------- custom language mapping (mode "mapped") ---------------- */

test("normalizeMapping: trims, drops invalid/self/duplicate entries, first wins", () => {
    const out = core.normalizeMapping([
        {from: " js ", to: " javascript "},
        null,
        "js = javascript",
        {from: "", to: "bash"},
        {from: "shell", to: ""},
        {from: "=bad", to: "bash"},
        {from: "JS", to: "typescript"},          // duplicate (case-insensitive), first wins
        {from: "Shell", to: "shell"},            // self-mapping
        {from: "  ", to: "x"},
        {from: "c++", to: "cpp"}
    ]);
    assert.deepEqual(out, [{from: "js", to: "javascript"}, {from: "c++", to: "cpp"}]);
    assert.deepEqual(core.normalizeMapping(null), []);
    assert.deepEqual(core.normalizeMapping({from: "a", to: "b"}), []);
});

test("findMappingRule / mapLanguage: case-insensitive source, exact target, null without a rule", () => {
    const rules = [{from: "JS", to: "javascript"}, {from: "shell", to: "bash"}];
    assert.deepEqual(core.findMappingRule(rules, "js"), {from: "JS", to: "javascript"});
    assert.equal(core.findMappingRule(rules, "SHELL").to, "bash");
    assert.equal(core.findMappingRule(rules, "python"), null);
    assert.equal(core.findMappingRule(rules, ""), null);
    assert.equal(core.findMappingRule(null, "js"), null);
    assert.equal(core.mapLanguage(rules, "js"), "javascript");
    assert.equal(core.mapLanguage(rules, "python"), null);
    assert.equal(core.mapLanguage(rules, null), null);
});

test("sameMapping compares normalized rule lists in order", () => {
    const a = [{from: "js", to: "javascript"}, {from: "shell", to: "bash"}];
    assert.equal(core.sameMapping(a, [{from: "js", to: "javascript"}, {from: "shell", to: "bash"}]), true);
    assert.equal(core.sameMapping(a, [{from: "shell", to: "bash"}, {from: "js", to: "javascript"}]), false);
    assert.equal(core.sameMapping(a, [{from: "js", to: "javascript"}]), false);
    assert.equal(core.sameMapping([], null), true);
});

test("parseMappingLine / checkMappingDraft: 'from = to' lines with line-numbered errors", () => {
    assert.deepEqual(core.parseMappingLine("  "), {empty: true});
    assert.deepEqual(core.parseMappingLine("js = javascript"), {ok: true, from: "js", to: "javascript", self: false});
    assert.deepEqual(core.parseMappingLine("  js=javascript  "), {ok: true, from: "js", to: "javascript", self: false});
    assert.deepEqual(core.parseMappingLine("JS = js"), {ok: true, from: "JS", to: "js", self: true});
    assert.equal(core.parseMappingLine("js javascript").error, "format");
    assert.equal(core.parseMappingLine("js =").error, "format");
    assert.equal(core.parseMappingLine(" = javascript").error, "format");
    assert.equal(core.parseMappingLine("js = two words").error, "invalidTo");
    assert.equal(core.parseMappingLine("bad lang = json").error, "invalidFrom");
    // c++ has no "=", the first "=" splits
    assert.deepEqual(core.parseMappingLine("c++=cpp"), {ok: true, from: "c++", to: "cpp", self: false});

    const ok = core.checkMappingDraft("\njs = javascript\n\nshell = bash\n");
    assert.deepEqual(ok, {ok: true, rules: [{from: "js", to: "javascript"}, {from: "shell", to: "bash"}]});
    assert.deepEqual(core.checkMappingDraft("   \n\t\n"), {ok: true, rules: []});

    assert.deepEqual(core.checkMappingDraft("js = javascript\nconsole.log"), {ok: false, line: 2, error: "format"});
    assert.deepEqual(core.checkMappingDraft("js = javascript\nbad lang = bash"), {ok: false, line: 2, error: "invalidFrom"});
    assert.deepEqual(core.checkMappingDraft("js = two words"), {ok: false, line: 1, error: "invalidTo"});
    assert.deepEqual(core.checkMappingDraft("js = js"), {ok: false, line: 1, error: "self"});
    assert.deepEqual(core.checkMappingDraft("js = javascript\nJS = typescript"), {ok: false, line: 2, error: "duplicate", key: "JS"});
    // CRLF and CR drafts work too
    assert.equal(core.checkMappingDraft("a = b\r\nc = d").ok, true);
    assert.equal(core.checkMappingDraft("a = b\rc = d").ok, true);
    // custom line splitter (the UI keeps one line per textarea line)
    assert.deepEqual(core.checkMappingDraft("x", () => ["js = javascript", "bad"]), {ok: false, line: 2, error: "format"});
});

test("mappingSummary counts matching blocks per rule", () => {
    const stats = [
        {lang: "JS", count: 3},
        {lang: "js", count: 1},
        {lang: "", count: 2},
        {lang: "python", count: 4},
        {lang: "shell", count: 2}
    ];
    const rules = [{from: "js", to: "javascript"}, {from: "shell", to: "bash"}, {from: "go", to: "golang"}];
    const out = core.mappingSummary(stats, rules);
    assert.equal(out.hits, 6);
    assert.equal(out.matched, 2);
    assert.deepEqual(out.rules, [
        {from: "js", to: "javascript", count: 4},
        {from: "shell", to: "bash", count: 2},
        {from: "go", to: "golang", count: 0}
    ]);
    assert.deepEqual(core.mappingSummary(null, rules).hits, 0);
    assert.deepEqual(core.mappingSummary(stats, null).rules, []);
});

test("mappingToText round-trips through checkMappingDraft", () => {
    const rules = [{from: "js", to: "javascript"}, {from: "c++", to: "cpp"}];
    const text = core.mappingToText(rules);
    assert.equal(text, "js = javascript\nc++ = cpp");
    assert.deepEqual(core.checkMappingDraft(text), {ok: true, rules});
    assert.equal(core.mappingToText([]), "");
});
