/*!
 * siyuan-codeblock-lang-normalizer v1.1.0
 * GENERATED FILE — build from src/ with `node scripts/build.mjs`. Do not edit directly.
 */
(function () {
"use strict";
var __cbnModules = {};
var __cbnCache = {};
function __cbnRequire(key) {
    if (key === "siyuan") {
        return require("siyuan");
    }
    if (key.slice(0, 2) === "./") {
        key = "cbn:" + key.slice(2);
    }
    if (__cbnCache[key]) {
        return __cbnCache[key].exports;
    }
    var factory = __cbnModules[key];
    if (!factory) {
        throw new Error("[siyuan-codeblock-lang-normalizer] module not found: " + key);
    }
    var mod = {exports: {}};
    __cbnCache[key] = mod;
    factory(mod, mod.exports, __cbnRequire);
    return mod.exports;
}
function __cbnDefine(name, factory) {
    __cbnModules[name] = factory;
}
/* ---- src/core.js ---- */
__cbnDefine("cbn:core.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — core helpers
 *
 * Pure functions (no DOM, no network) shared by the plugin UI and the Node
 * test-suite. The code block DOM shape handled here is the one produced by
 * Lute's Protyle renderer (`renderCodeBlock` / `renderCodeBlockCode`):
 *
 *   <div data-node-id=… data-type="NodeCodeBlock" class="code-block" …IAL>
 *     <div class="protyle-action"><span class="protyle-action--first protyle-action__language"
 *          contenteditable="false">LANG</span>…</div>
 *     <div class="hljs"><div></div><div contenteditable="true" …>CODE</div></div>
 *     <div class="protyle-attr" contenteditable="false">​</div>
 *   </div>
 *
 * or, for languages Lute renders on the front-end (mermaid, echarts, …):
 *
 *   <div data-node-id=… data-type="NodeCodeBlock" class="render-node" …IAL
 *        data-content="CODE" data-subtype="LANG"><div spin="1"></div>…</div>
 *
 * When `batchUpdateBlock` receives a DOM, the kernel parses it with
 * `BlockDOM2Tree` and re-renders it with Lute, so the DOM we send only has to
 * be *parseable* and must carry every top-level attribute (IAL) of the old
 * block. `updated` is overwritten by the kernel.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.CBNCore = factory();
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    /* ------------------------------------------------------------------ */
    /* Languages                                                           */
    /* ------------------------------------------------------------------ */

    // Lute `languagesNoHighlight` (kernel/lute lute_renderer.go) minus
    // "mindmap": Lute renders "mindmap" code blocks as regular code blocks
    // (`noHighlight = language != "mindmap" && NoHighlight(language)`).
    var RENDER_LANGUAGES = ["mermaid", "echarts", "abc", "graphviz", "flowchart", "plantuml", "infographic"];

    // Order matters for the "common" chips in the picker.
    var COMMON_LANGUAGES = [
        "c", "cpp", "csharp", "java", "python", "javascript", "typescript", "go", "rust",
        "bash", "shell", "powershell", "sql", "json", "yaml", "xml", "html", "css",
        "markdown", "plaintext", "mermaid"
    ];

    // Front-end aliases used by SiYuan's own language menu
    // (app/src/protyle/toolbar/index.ts ALIAS_CODE_LANGUAGES).
    var ALIAS_LANGUAGES = ["js", "ts", "html", "toml", "c#", "bat"];

    // Language names we are willing to write into a fence info string.
    // Must stay a single word for Lute's fenced-code parser and must not
    // contain backticks or whitespace.
    var LANGUAGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_+#.\-]{0,31}$/;

    function isValidLanguage(lang) {
        return typeof lang === "string" && LANGUAGE_PATTERN.test(lang);
    }

    // Replace `${name}` placeholders in an i18n message.
    function formatMessage(template, params) {
        return String(template == null ? "" : template).replace(/\$\{([A-Za-z0-9_]+)\}/g, function (match, key) {
            if (params && Object.prototype.hasOwnProperty.call(params, key)) {
                return String(params[key]);
            }
            return "";
        });
    }

    function isRenderLanguage(lang) {
        // Lute compares the info string exactly (`language == langNoHighlight`).
        return RENDER_LANGUAGES.indexOf(lang) !== -1;
    }

    /* ------------------------------------------------------------------ */
    /* Custom language mapping (mode "mapped")                             */
    /* ------------------------------------------------------------------ */

    // A mapping rule is {from, to} (one source language → one target
    // language). Rules are compared case-insensitively and stored in the
    // exact spelling the user typed.

    function languageKey(lang) {
        return typeof lang === "string" ? lang.toLowerCase() : "";
    }

    // Coerce stored/imported data into [{from, to}]. Entries that are not
    // objects with valid from/to strings, duplicates (first wins) and
    // self-mappings are dropped.
    function normalizeMapping(rules) {
        var out = [];
        if (!Array.isArray(rules)) {
            return out;
        }
        var seen = {};
        for (var i = 0; i < rules.length; i++) {
            var rule = rules[i];
            if (!rule || typeof rule !== "object") {
                continue;
            }
            var from = typeof rule.from === "string" ? rule.from.trim() : "";
            var to = typeof rule.to === "string" ? rule.to.trim() : "";
            if (!from || !to || from.charAt(0) === "=") {
                continue;
            }
            var key = languageKey(from);
            if (seen[key] || key === languageKey(to)) {
                continue;
            }
            seen[key] = true;
            out.push({from: from, to: to});
        }
        return out;
    }

    // The rule that applies to `lang` (case-insensitive), or null.
    function findMappingRule(rules, lang) {
        var key = languageKey(lang);
        if (!key || !Array.isArray(rules)) {
            return null;
        }
        for (var i = 0; i < rules.length; i++) {
            var rule = rules[i];
            if (rule && languageKey(rule.from) === key) {
                return rule;
            }
        }
        return null;
    }

    // Target language for `lang` under a mapping, or null when no rule
    // applies (the block is then left untouched).
    function mapLanguage(rules, lang) {
        var rule = findMappingRule(rules, lang);
        return rule ? rule.to : null;
    }

    function sameMapping(a, b) {
        var na = normalizeMapping(a);
        var nb = normalizeMapping(b);
        if (na.length !== nb.length) {
            return false;
        }
        for (var i = 0; i < na.length; i++) {
            if (na[i].from !== nb[i].from || na[i].to !== nb[i].to) {
                return false;
            }
        }
        return true;
    }

    // Parse one line of the textarea form. Returns
    //   {empty:true} | {ok:true, from, to, self:boolean} | {ok:false, error:"format"|"invalidFrom"|"invalidTo"}
    function parseMappingLine(line) {
        var text = String(line == null ? "" : line).trim();
        if (!text) {
            return {empty: true};
        }
        var idx = text.indexOf("=");
        if (idx === -1) {
            return {ok: false, error: "format"};
        }
        var from = text.slice(0, idx).trim();
        var to = text.slice(idx + 1).trim();
        if (!from || !to) {
            return {ok: false, error: "format"};
        }
        if (!isValidLanguage(from)) {
            return {ok: false, error: "invalidFrom"};
        }
        if (!isValidLanguage(to)) {
            return {ok: false, error: "invalidTo"};
        }
        return {ok: true, from: from, to: to, self: languageKey(from) === languageKey(to)};
    }

    // Validate the textarea form. `linesOf(text)` is optional and only used
    // to report the 1-based line number of the first error.
    // Returns {ok:true, rules} or {ok:false, line, error}.
    function checkMappingDraft(text, linesOf) {
        var lines = typeof linesOf === "function" ? linesOf(text) : String(text == null ? "" : text).split(/\r\n|\r|\n/);
        var rules = [];
        var seen = {};
        for (var i = 0; i < lines.length; i++) {
            var parsed = parseMappingLine(lines[i]);
            if (parsed.empty) {
                continue;
            }
            if (!parsed.ok) {
                return {ok: false, line: i + 1, error: parsed.error};
            }
            if (parsed.self) {
                return {ok: false, line: i + 1, error: "self"};
            }
            var key = languageKey(parsed.from);
            if (seen[key]) {
                return {ok: false, line: i + 1, error: "duplicate", key: parsed.from};
            }
            seen[key] = true;
            rules.push({from: parsed.from, to: parsed.to});
        }
        return {ok: true, rules: rules};
    }

    // Count how many blocks of `stats` ([{lang, count}]) each rule would
    // rewrite. `stats` uses the info string of the fence as-is; unmatched
    // languages (null) are ignored. Returns {hits, matched, rules:
    // [{from, to, count}]} in rule order.
    function mappingSummary(stats, rules) {
        var counts = {};
        var list = Array.isArray(stats) ? stats : [];
        for (var i = 0; i < list.length; i++) {
            var item = list[i];
            if (item && typeof item.lang === "string") {
                var key = languageKey(item.lang);
                counts[key] = (counts[key] || 0) + (item.count || 0);
            }
        }
        var out = [];
        var hits = 0;
        var matched = 0;
        var rulesList = Array.isArray(rules) ? rules : [];
        for (var j = 0; j < rulesList.length; j++) {
            var rule = rulesList[j];
            var n = rule ? (counts[languageKey(rule.from)] || 0) : 0;
            out.push({from: rule ? rule.from : "", to: rule ? rule.to : "", count: n});
            if (n > 0) {
                matched++;
                hits += n;
            }
        }
        return {hits: hits, matched: matched, rules: out};
    }

    // Textarea form of a mapping: one "from = to" line per rule.
    function mappingToText(rules) {
        return normalizeMapping(rules).map(function (rule) {
            return rule.from + " = " + rule.to;
        }).join("\n");
    }

    /* ------------------------------------------------------------------ */
    /* HTML escaping / entities                                            */
    /* ------------------------------------------------------------------ */

    var NAMED_ENTITIES = {amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " "};

    function escapeHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function decodeEntities(text) {
        return String(text == null ? "" : text).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, function (match, body) {
            if (body.charAt(0) === "#") {
                var code = body.charAt(1) === "x" || body.charAt(1) === "X"
                    ? parseInt(body.slice(2), 16)
                    : parseInt(body.slice(1), 10);
                if (!isFinite(code) || code < 1 || code > 0x10ffff) {
                    return match;
                }
                try {
                    return String.fromCodePoint(code);
                } catch (e) {
                    return match;
                }
            }
            var named = NAMED_ENTITIES[body.toLowerCase()];
            return named === undefined ? match : named;
        });
    }

    /* ------------------------------------------------------------------ */
    /* Tag / attribute scanning                                            */
    /* ------------------------------------------------------------------ */

    // Parse the opening tag of `html` (which must start with `<div`).
    // Attribute raw strings are preserved verbatim so untouched IAL values
    // round-trip byte-for-byte.
    function parseOpenTag(html) {
        var text = String(html || "");
        if (text.slice(0, 4).toLowerCase() !== "<div" || !/[\s>]/.test(text.charAt(4))) {
            return null;
        }
        var attrs = [];
        var i = 4;
        var len = text.length;
        while (i < len) {
            // skip whitespace
            while (i < len && /\s/.test(text.charAt(i))) {
                i++;
            }
            var ch = text.charAt(i);
            if (ch === ">") {
                return {attrs: attrs, end: i + 1};
            }
            if (ch === "/") {
                i++;
                continue;
            }
            if (!ch) {
                break;
            }
            // attribute name
            var nameStart = i;
            while (i < len && !/[\s=>\/]/.test(text.charAt(i))) {
                i++;
            }
            if (i === nameStart) {
                return null;
            }
            var name = text.slice(nameStart, i);
            while (i < len && /\s/.test(text.charAt(i))) {
                i++;
            }
            if (text.charAt(i) !== "=") {
                attrs.push({name: name, value: null, raw: null, hasValue: false});
                continue;
            }
            i++; // '='
            while (i < len && /\s/.test(text.charAt(i))) {
                i++;
            }
            var quote = text.charAt(i);
            var rawValue;
            if (quote === "\"" || quote === "'") {
                i++;
                var valueStart = i;
                while (i < len && text.charAt(i) !== quote) {
                    i++;
                }
                if (i >= len) {
                    return null;
                }
                rawValue = text.slice(valueStart, i);
                i++; // closing quote
            } else {
                var bareStart = i;
                while (i < len && !/[\s>]/.test(text.charAt(i))) {
                    i++;
                }
                rawValue = text.slice(bareStart, i);
            }
            attrs.push({name: name, raw: rawValue, value: decodeEntities(rawValue), hasValue: true});
        }
        return null;
    }

    function getAttr(attrs, name) {
        var lower = name.toLowerCase();
        for (var i = 0; i < attrs.length; i++) {
            if (attrs[i].name.toLowerCase() === lower) {
                return attrs[i].hasValue ? attrs[i].value : "";
            }
        }
        return "";
    }

    function hasAttr(attrs, name) {
        var lower = name.toLowerCase();
        for (var i = 0; i < attrs.length; i++) {
            if (attrs[i].name.toLowerCase() === lower) {
                return true;
            }
        }
        return false;
    }

    function setAttr(attrs, name, value) {
        var lower = name.toLowerCase();
        for (var i = 0; i < attrs.length; i++) {
            if (attrs[i].name.toLowerCase() === lower) {
                attrs[i].hasValue = true;
                attrs[i].value = String(value);
                attrs[i].raw = escapeHtml(value);
                return;
            }
        }
        attrs.push({name: name, value: String(value), raw: escapeHtml(value), hasValue: true});
    }

    function removeAttr(attrs, name) {
        var lower = name.toLowerCase();
        for (var i = attrs.length - 1; i >= 0; i--) {
            if (attrs[i].name.toLowerCase() === lower) {
                attrs.splice(i, 1);
            }
        }
    }

    function serializeOpenTag(attrs) {
        var out = "<div";
        for (var i = 0; i < attrs.length; i++) {
            var attr = attrs[i];
            if (!attr.hasValue) {
                out += " " + attr.name;
            } else {
                out += " " + attr.name + "=\"" + (attr.raw == null ? escapeHtml(attr.value) : attr.raw) + "\"";
            }
        }
        return out + ">";
    }

    // Convert the inner HTML of a text-only element (code body, language
    // span) to plain text: real tags (search marks etc.) are dropped, HTML
    // entities decoded.
    function innerHtmlToText(inner) {
        return decodeEntities(String(inner || "").replace(/<[^>]*>/g, ""));
    }

    /* ------------------------------------------------------------------ */
    /* Code block DOM <-> data                                             */
    /* ------------------------------------------------------------------ */

    var DEFAULT_PROLOGUE = "<div class=\"protyle-action\">";
    var DEFAULT_EPILOGUE_HEAD = "<div class=\"hljs\"><div></div><div contenteditable=\"true\" style=\"flex: 1\" spellcheck=\"false\">";
    var DEFAULT_EPILOGUE_TAIL = "</div></div><div class=\"protyle-attr\" contenteditable=\"false\">​</div></div>";

    function findLanguageSpan(inner) {
        // <span ... class="… protyle-action__language …" ...>TEXT</span>
        var re = /<span\b[^>]*\bclass\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/span>/gi;
        var m;
        while ((m = re.exec(inner))) {
            var cls = m[2] !== undefined ? m[2] : m[3];
            if (/(^|\s)protyle-action__language(\s|$)/.test(cls)) {
                return innerHtmlToText(m[4]);
            }
        }
        return null;
    }

    function findCodeText(inner) {
        // Inside <div class="hljs">…<div contenteditable="true" …>CODE</div></div>
        var hljs = /<div\b[^>]*\bclass\s*=\s*("([^"]*)"|'([^']*)')[^>]*>/gi;
        var m;
        while ((m = hljs.exec(inner))) {
            var cls = m[2] !== undefined ? m[2] : m[3];
            if (!/(^|\s)hljs(\s|$)/.test(cls)) {
                continue;
            }
            // Find the matching </div> of the .hljs element with a depth scan.
            var pos = hljs.lastIndex;
            var depth = 1;
            var openRe = /<div\b[^>]*>/gi;
            var closeRe = /<\/div\s*>/gi;
            var hljsEnd = -1;
            while (pos < inner.length) {
                closeRe.lastIndex = pos;
                openRe.lastIndex = pos;
                var nextClose = closeRe.exec(inner);
                var nextOpen = openRe.exec(inner);
                if (!nextClose) {
                    break;
                }
                if (nextOpen && nextOpen.index < nextClose.index) {
                    // a nested <div> (could be the contenteditable one or a search-mark wrapper)
                    depth++;
                    pos = nextOpen.index + nextOpen[0].length;
                    // remember last direct child? handled below via separate scan
                } else {
                    depth--;
                    pos = nextClose.index + nextClose[0].length;
                    if (depth === 0) {
                        hljsEnd = nextClose.index;
                        break;
                    }
                }
            }
            var bodyEnd = hljsEnd === -1 ? inner.length : hljsEnd;
            var body = inner.slice(hljs.lastIndex, bodyEnd);
            // The code editable div is the last direct child <div> of .hljs.
            var direct = lastDirectDiv(body);
            if (direct && /\bcontenteditable\s*=\s*("true"|'true'|true)/i.test(direct.attrs)) {
                return innerHtmlToText(direct.innerHTML);
            }
            return null;
        }
        return null;
    }

    // Return the last direct child <div> of an HTML fragment: {attrs, innerHTML}.
    function lastDirectDiv(html) {
        var re = /<div\b([^>]*)>|<\/div\s*>/gi;
        var depth = 0;
        var m;
        var current = null;
        var lastName = null;
        while ((m = re.exec(html))) {
            if (m[0].charAt(1) === "/") {
                if (depth === 1 && current) {
                    current.innerHTML = html.slice(current.contentStart, m.index);
                    lastName = current;
                    current = null;
                }
                depth = Math.max(0, depth - 1);
            } else {
                if (depth === 0) {
                    current = {attrs: m[1], contentStart: re.lastIndex, innerHTML: ""};
                }
                depth++;
            }
        }
        if (depth > 0 && current) {
            return null;
        }
        return lastName;
    }

    /**
     * Parse a code block DOM string.
     * Returns {ok:true, attrs, inner, lang, code, render} or {ok:false, error}.
     */
    function parseCodeBlockDOM(dom) {
        var text = String(dom == null ? "" : dom);
        var open = parseOpenTag(text);
        if (!open) {
            return {ok: false, error: "unexpected-dom"};
        }
        if (!/<\/div>\s*$/.test(text)) {
            return {ok: false, error: "unexpected-dom"};
        }
        var inner = text.slice(open.end, text.lastIndexOf("</div>"));
        var attrs = open.attrs;
        var cls = getAttr(attrs, "class");
        var isRender = /(^|\s)render-node(\s|$)/.test(cls);
        var lang;
        var code;
        if (isRender) {
            lang = getAttr(attrs, "data-subtype");
            code = hasAttr(attrs, "data-content") ? getAttr(attrs, "data-content") : null;
        } else {
            lang = findLanguageSpan(inner);
            code = findCodeText(inner);
        }
        if (lang === null || code === null) {
            return {ok: false, error: "unexpected-dom"};
        }
        return {ok: true, attrs: attrs, inner: inner, lang: lang, code: code, render: isRender};
    }

    // Build the inner HTML of a regular (highlighted) code block.
    function buildCodeBlockInner(lang, code) {
        return "<div class=\"protyle-action\">" +
            "<span class=\"protyle-action--first protyle-action__language\" contenteditable=\"false\">" + escapeHtml(lang) + "</span>" +
            "<span class=\"fn__flex-1\"></span>" +
            "<span class=\"ariaLabel protyle-icon protyle-icon--first protyle-action__copy\" data-position=\"4north\"><svg><use xlink:href=\"#iconCopy\"></use></svg></span>" +
            "<span class=\"ariaLabel protyle-icon protyle-icon--last protyle-action__menu\" data-position=\"4north\"><svg><use xlink:href=\"#iconMore\"></use></svg></span>" +
            "</div>" +
            "<div class=\"hljs\"><div></div><div contenteditable=\"true\" style=\"flex: 1\" spellcheck=\"false\">" + escapeHtml(code) + "</div></div>" +
            "<div class=\"protyle-attr\" contenteditable=\"false\">​</div>";
    }

    // Build the inner HTML of a render-node (mermaid, echarts, …).
    function buildRenderNodeInner(lang, code) {
        return "<div spin=\"1\"></div><div class=\"protyle-attr\" contenteditable=\"false\">​</div>";
    }

    /**
     * Build a DOM string for a code block with the given root attributes.
     * `attrs` is consumed (a copy is made).
     */
    function buildCodeBlockDOM(attrs, lang, code, render) {
        var next = attrs.map(function (a) {
            return {name: a.name, value: a.value, raw: a.raw, hasValue: a.hasValue};
        });
        if (render) {
            setAttr(next, "class", "render-node");
            setAttr(next, "data-content", String(code == null ? "" : code).replace(/^\s+|\s+$/g, ""));
            setAttr(next, "data-subtype", lang);
            return serializeOpenTag(next) + buildRenderNodeInner(lang, code) + "</div>";
        }
        setAttr(next, "class", "code-block");
        removeAttr(next, "data-content");
        removeAttr(next, "data-subtype");
        return serializeOpenTag(next) + buildCodeBlockInner(lang, code) + "</div>";
    }

    /**
     * Compute the DOM that sets the language of a code block to `newLang`.
     * Returns {ok, dom, oldLang, changed, render} or {ok:false, error}.
     */
    function changeCodeBlockLanguage(dom, newLang) {
        if (!isValidLanguage(newLang)) {
            return {ok: false, error: "invalid-language"};
        }
        var parsed = parseCodeBlockDOM(dom);
        if (!parsed.ok) {
            return parsed;
        }
        if (newLang === parsed.lang) {
            return {ok: true, dom: dom, oldLang: parsed.lang, changed: false, render: parsed.render};
        }
        var render = isRenderLanguage(newLang);
        return {
            ok: true,
            dom: buildCodeBlockDOM(parsed.attrs, newLang, parsed.code, render),
            oldLang: parsed.lang,
            changed: true,
            render: render
        };
    }

    /* ------------------------------------------------------------------ */
    /* Markdown / language helpers                                         */
    /* ------------------------------------------------------------------ */

    // Extract the info string (language) from the Markdown of a fenced code
    // block as stored in the `blocks.markdown` column.
    function languageFromMarkdown(markdown) {
        var text = String(markdown == null ? "" : markdown).replace(/^﻿/, "");
        var nl = text.indexOf("\n");
        var firstLine = (nl === -1 ? text : text.slice(0, nl)).replace(/\r$/, "");
        // Up to three leading spaces are allowed before a fence; the fence
        // char itself must be backtick or tilde (spaces may follow it).
        var m = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*(.*)$/.exec(firstLine);
        if (!m) {
            return null;
        }
        var info = m[2].replace(/^\s+|\s+$/g, "");
        if (!info) {
            return "";
        }
        var sp = info.search(/[ \t]/);
        info = sp === -1 ? info : info.slice(0, sp);
        if (m[1].charAt(0) === "`" && info.indexOf("`") !== -1) {
            // backtick fences may not contain backticks in the info string
            return null;
        }
        return info;
    }

    // Stable display ordering for language statistics.
    function sortLanguageStats(stats) {
        return stats.slice().sort(function (a, b) {
            if (a.count !== b.count) {
                return b.count - a.count;
            }
            var la = a.lang.toLowerCase();
            var lb = b.lang.toLowerCase();
            if (la === "" && lb !== "") return 1;
            if (lb === "" && la !== "") return -1;
            return la < lb ? -1 : la > lb ? 1 : 0;
        });
    }

    /* ------------------------------------------------------------------ */
    /* SQL helpers                                                         */
    /* ------------------------------------------------------------------ */

    var ID_PATTERN = /^\d{14}-[a-z0-9]{7}$/;

    function isValidID(id) {
        return typeof id === "string" && ID_PATTERN.test(id);
    }

    function sqlQuote(value) {
        return "'" + String(value).replace(/'/g, "''") + "'";
    }

    // `/api/block/getBlockDOMs` returns code -1 for the whole request as soon
    // as one id is malformed, so only well-formed ids are ever sent.
    function filterValidIds(ids) {
        var out = [];
        var seen = {};
        for (var i = 0; i < ids.length; i++) {
            var id = ids[i];
            if (isValidID(id) && !seen[id]) {
                seen[id] = true;
                out.push(id);
            }
        }
        return out;
    }

    // Explicit LIMIT defeats the kernel's `search.limit` cap on /api/query/sql
    // (QueryWithLimitInfo only caps statements without an explicit LIMIT).
    var SQL_LIMIT = 500000;

    // Descendants of a document share the document's stored path as a prefix.
    // The stored path is notebook-relative and includes the whole ancestor
    // chain plus the `.sy` suffix ("/parentId/docId.sy"), so the prefix cannot
    // be assumed to be "/<docId>/": it is derived from the document's own row.
    //   "/20220531084703-9fafxj0/20260716134359-tvytw7n.sy" → "/20220531084703-9fafxj0/20260716134359-tvytw7n/%"
    function descendantPathPattern(docId) {
        return "(SELECT CASE WHEN substr(path, -3)='.sy' THEN substr(path, 1, length(path) - 3) || '/%' ELSE path || '/%' END " +
            "FROM blocks WHERE id=" + sqlQuote(docId) + " AND type='d')";
    }

    /**
     * SQL returning code blocks for a set of targets.
     * notebookIds: string[] (all docs of these notebooks)
     * docTargets: [{id, descendants:boolean}]
     */
    function buildCodeBlockQuery(notebookIds, docTargets) {
        var clauses = [];
        for (var i = 0; i < notebookIds.length; i++) {
            if (isValidID(notebookIds[i])) {
                clauses.push("(type='c' AND box=" + sqlQuote(notebookIds[i]) + ")");
            }
        }
        // A recursive target's subquery already contains `id=<docId>`, so it
        // does not need a second clause in `direct`.
        var direct = [];
        var recursive = [];
        for (var j = 0; j < docTargets.length; j++) {
            var t = docTargets[j];
            if (!isValidID(t.id)) {
                continue;
            }
            if (t.descendants) {
                var boxClause = t.box && isValidID(t.box) ? " AND box=" + sqlQuote(t.box) : "";
                recursive.push("(type='d'" + boxClause + " AND (id=" + sqlQuote(t.id) + " OR path LIKE " + descendantPathPattern(t.id) + "))");
            } else {
                direct.push("id=" + sqlQuote(t.id));
            }
        }
        if (direct.length) {
            clauses.push("(type='c' AND root_id IN (SELECT id FROM blocks WHERE type='d' AND (" + direct.join(" OR ") + ")))");
        }
        if (recursive.length) {
            clauses.push("(type='c' AND root_id IN (SELECT id FROM blocks WHERE " + recursive.join(" OR ") + "))");
        }
        if (!clauses.length) {
            return null;
        }
        return "SELECT id, root_id, box, markdown FROM blocks WHERE " + clauses.join(" OR ") + " LIMIT " + SQL_LIMIT;
    }

    /**
     * SQL returning the documents under the given targets (for counts/summary).
     */
    function buildDocQuery(notebookIds, docTargets) {
        var clauses = [];
        for (var i = 0; i < notebookIds.length; i++) {
            if (isValidID(notebookIds[i])) {
                clauses.push("(type='d' AND box=" + sqlQuote(notebookIds[i]) + ")");
            }
        }
        var direct = [];
        var recursive = [];
        for (var j = 0; j < docTargets.length; j++) {
            var t = docTargets[j];
            if (!isValidID(t.id)) {
                continue;
            }
            if (t.descendants) {
                var boxClause = t.box && isValidID(t.box) ? " AND box=" + sqlQuote(t.box) : "";
                recursive.push("(type='d'" + boxClause + " AND (id=" + sqlQuote(t.id) + " OR path LIKE " + descendantPathPattern(t.id) + "))");
            } else {
                direct.push("id=" + sqlQuote(t.id));
            }
        }
        if (direct.length) {
            clauses.push("(type='d' AND (" + direct.join(" OR ") + "))");
        }
        if (recursive.length) {
            clauses.push("(" + recursive.join(" OR ") + ")");
        }
        if (!clauses.length) {
            return null;
        }
        return "SELECT id, box, path, hpath, content FROM blocks WHERE " + clauses.join(" OR ") + " LIMIT " + SQL_LIMIT;
    }

    /**
     * Drop document targets that are already covered by another target:
     * a document inside a selected notebook, or a descendant of a recursive
     * document target. `docTargets`: [{id, path?}] where `path` is the
     * notebook-relative path ("/parentId/…/docId.sy"); `recursiveIds` is the
     * set of doc ids whose descendants are included.
     */
    function pruneDocTargets(notebookIds, docTargets, recursiveIds) {
        var coveredBoxes = {};
        for (var i = 0; i < notebookIds.length; i++) {
            coveredBoxes[notebookIds[i]] = true;
        }
        var recursive = {};
        for (var k = 0; k < (recursiveIds || []).length; k++) {
            recursive[recursiveIds[k]] = true;
        }
        var out = [];
        var seen = {};
        for (var j = 0; j < docTargets.length; j++) {
            var t = docTargets[j];
            if (!t || !isValidID(t.id) || seen[t.id]) {
                continue;
            }
            if (t.box && coveredBoxes[t.box]) {
                continue;
            }
            var path = typeof t.path === "string" ? t.path : "";
            // "/a/b/c.sy" -> ancestors a, b
            var parts = path.split("/").filter(function (s) { return s.length > 0; });
            var hidden = false;
            for (var p = 0; p < parts.length - 1; p++) {
                if (recursive[parts[p]]) {
                    hidden = true;
                    break;
                }
            }
            if (hidden) {
                continue;
            }
            seen[t.id] = true;
            out.push(t);
        }
        return out;
    }

    return {
        RENDER_LANGUAGES: RENDER_LANGUAGES,
        COMMON_LANGUAGES: COMMON_LANGUAGES,
        ALIAS_LANGUAGES: ALIAS_LANGUAGES,
        LANGUAGE_PATTERN: LANGUAGE_PATTERN,
        SQL_LIMIT: SQL_LIMIT,
        isValidLanguage: isValidLanguage,
        formatMessage: formatMessage,
        isRenderLanguage: isRenderLanguage,
        languageKey: languageKey,
        normalizeMapping: normalizeMapping,
        findMappingRule: findMappingRule,
        mapLanguage: mapLanguage,
        sameMapping: sameMapping,
        parseMappingLine: parseMappingLine,
        checkMappingDraft: checkMappingDraft,
        mappingSummary: mappingSummary,
        mappingToText: mappingToText,
        escapeHtml: escapeHtml,
        decodeEntities: decodeEntities,
        parseOpenTag: parseOpenTag,
        getAttr: getAttr,
        hasAttr: hasAttr,
        setAttr: setAttr,
        removeAttr: removeAttr,
        serializeOpenTag: serializeOpenTag,
        parseCodeBlockDOM: parseCodeBlockDOM,
        buildCodeBlockDOM: buildCodeBlockDOM,
        changeCodeBlockLanguage: changeCodeBlockLanguage,
        languageFromMarkdown: languageFromMarkdown,
        sortLanguageStats: sortLanguageStats,
        isValidID: isValidID,
        sqlQuote: sqlQuote,
        filterValidIds: filterValidIds,
        buildCodeBlockQuery: buildCodeBlockQuery,
        buildDocQuery: buildDocQuery,
        pruneDocTargets: pruneDocTargets
    };
});

});
/* ---- src/detect.js ---- */
__cbnDefine("cbn:detect.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — language detection
 *
 * Infers the most likely language of a code block from its text. Pure module:
 * the host's highlight.js instance (`window.hljs` in SiYuan) is injected, so
 * the same code runs in the browser and in Node tests.
 *
 * Strategy:
 *   1. Unmistakable formats are settled by rules (JSON, Mermaid, XML/HTML
 *      prolog, diff, LaTeX, compiler / objdump output, linker scripts, shell,
 *      CMake, Makefile, Dockerfile, ARM / x86 assembly).
 *   2. What is left is scored with highlight.js relevance over a fixed
 *      candidate set. A candidate only takes part when its own guard matches
 *      (Go needs `func`/`package`/`:=`, Rust needs `fn`/`let mut`, …), which
 *      stops C-like languages from stealing each other's blocks. C is the
 *      fallback candidate and receives an evidence bonus for C constructs.
 *   3. Low-confidence blocks are left untouched (`lang: ""`) unless the text
 *      is clearly not source code (→ "plaintext").
 *
 * `detect(code, hljs)` → {lang, reason, score, runnerUp}
 *   lang === ""             the language could not be determined (keep the block)
 *   lang === "plaintext"    the text is plain text / tool output
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./core.js"));
    } else {
        root.CBNDetect = factory(root.CBNCore);
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
    "use strict";

    var MIN_SCORE = 3;      // minimum relevance for a scored language to count
    var MAX_SAMPLE = 8000;  // only the head of very long blocks is scored
    var MAX_YAML_LINES = 60;

    // NBSP & friends: copied snippets are full of them; treat as plain spaces
    function normSpaces(s) {
        return s.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ");
    }

    function trim(s) {
        return s.replace(/^\s+|\s+$/g, "");
    }

    function countOf(text, re) {
        var m = text.match(re);
        return m ? m.length : 0;
    }

    function result(lang, reason, score, runnerUp) {
        return {lang: lang, reason: reason, score: score || 0, runnerUp: runnerUp || ""};
    }

    var HAS_LETTER = /[A-Za-z]/;
    var HAS_WORD4 = /[A-Za-z_]{4,}/;
    var HAS_WORD8 = /[A-Za-z_]{8,}/;

    /* ------------------------------------------------------------------ */
    /* Rule layer                                                          */
    /* ------------------------------------------------------------------ */

    // SiYuan / gcc / ld / objdump diagnostics, size tables, objdump dumps.
    var RE_ERROR = /^(?:[\w./\\-]+:\d+(?::\d+)?:\s*)?(?:fatal\s+)?(?:error|warning|note|info):\s/i;
    var RE_WARNING = /^[\w./\\-]+:\d+(?::\d+)?:\s*warning:/i;
    var RE_OBJDUMP = /^\s*Contents of section\s+\S+:\s*$/m;
    var RE_HEXDUMP = /^\s*[0-9a-f]{8}\s+(?:[0-9a-f]{2,8}\s+){2,}/im;
    var RE_SIZE_TABLE = /^\s*(?:\.(?:text|data|bss|rodata|ramfunc|isr_vector|noinit)\b|\S+\.o\b)\s+(?:0x[0-9a-f]+\s+){2,}(?:\S+)?\s*$/im;
    var RE_LOAD_ADDR = /load address 0x[0-9a-f]+/i;
    var RE_LD_ERROR = /^(?:ld|ld\.lld|ld\.bfd|collect2|ld returned)\b[^\n]*error:/i;
    var RE_ASM_SRC_LINE = /^\s*(?:\S+\.[ch]|startup\.s)\b.*:\d+:\s*/i;
    var RE_NOTE_QUOTE = /:\s*n?:?\s*'#[a-z]+[^']*'\s*$/i;

    // GNU ld linker script.
    var RE_LD_SECTIONS = /\bSECTIONS\s*\{/;
    var RE_LD_MEMORY = /\bMEMORY\s*\{/;
    var RE_LD_CMD = /\b(?:PROVIDE(?:_HIDDEN)?|ASSERT|KEEP|ALIGN|ADDR|SIZEOF|LENGTH|ORIGIN|ABSOLUTE|DEFINED|LOADADDR)\s*\(/;
    var RE_LD_MEMLINE = /^\s*[A-Z][A-Z0-9_]*\s*\((?:rx|rwx|xr|r|w|x|rxi|r!x|!rx)\)\s*:/m;
    var RE_LD_ASSIGN_DOT = /^\s*(?:\.|\w+)\s*=\s*(?:ALIGN|\.\s*\+|\.\s*;|ORIGIN|LENGTH|ABSOLUTE|ADDR|\d|0x\()/m;
    var RE_LD_SECTION_LINE = /^\s*(?:\.[\w.]+(?:\.[\w*]+)*\s*(?:\([^)]*\)\s*)?(?::|\s+0x[0-9a-fA-F]+)|\*\([^)]*\)|}\s*>\s*[A-Z]\w*\s*(?:AT>\s*\w+)?\s*$)/m;

    // ARM assembly.
    var RE_ARM_INSN = /^\s*(?:ldr|str|ldm|stm|ldrex|strex|movs?|adds?|subs?|push|pop|bx|bl|blx|msr|mrs|bic|orr|ands?|eors?|cmp|tst|cpsid|cpsie|isb|dsb|dmb|nop|svc|bkpt|wfi|wfe|sev|ldmia|stmdb|ldmdb|stmia|mul|mla|umull|sdiv|udiv|rev|rbit|clz)\b\s+[^;]*$/i;
    var RE_ARM_COND = /\b(?:movs?|adds?|subs?|ldr|str|bx|bl|orrs?|bics?|ands?|eors?|cmp|ldm|stm|push|pop|adcs?|sbcs?|rsbs?|lsls?|lsrs?|msr|mrs)\s+(?:r\d+|sp|lr|pc|ip|fp|sl)\b/i;
    var RE_ARM_REGS = /\b(?:r[0-9]|r1[0-2]|sp|lr|pc|psp|msp|primask|basepri)\b/;
    var RE_ARM_DIRECTIVE = /^\s*(?:\.syntax|\.thumb|\.thumb_func|\.cpu|\.fpu|\.global|\.globl|\.type|\.size)\b/;
    var RE_ARM_BRACKET = /^\s*(?:push|pop)\s*\{\s*(?:r\d+|lr|pc|r1[0-2])[\w,\s-]*\}/i;
    // pasted ARM snippets sometimes glue the register: "movr3, #10" / "strr3, [r2, #4]"
    var RE_ARM_TYPO = /^\s*(?:mov|add|sub|cmp|ldr|str)(?:r\d+|sp|lr)(?:\s*,|\s*$)/i;
    // AArch64 (stp/ldp x29, x30, [sp, -32]!, ret, adrp, blr, ...).
    var RE_ARM64_INSN = /^\s*(?:stp|ldp|ldur|stur|mov|movz|movk|movn|adds?|subs?|adr|adrp|ret|retq|blr|br|b|bl|b\.(?:eq|ne|gt|lt|ge|le|hi|ls|cs|cc|mi|pl|vs|vc)|cbz|cbnz|tbnz|tbz|ldr|str|ldrb|strb|ldrh|strh|ldrsw|ldar|stlr|ldxr|stxr|cas\w*|ldadd\w*|stadd\w*|mrs|msr|dsb|dmb|isb|svc|nop|wfi|wfe|sev|yield|dmb|stp|ldp|csel|csinc|csinv|csneg|cset|cinc|ubfx|sbfx|bfi|bfxil|lsls?|lsrs?|asrs?|and|orr|eor|bic|orn|mvn|cmp|cmn|tst|mul|madd|msub|sdiv|udiv|sxt[wb]|uxt[wb]|rev|rbit|clz|fmov|fadd|fsub|fmul|fdiv|fcvt|scvtf|fcvtzs|vmov|vldr|vstr|vpush|vpop|ld1|st1|dup|movi|fmla|fmls|sqadd|uqadd)\b\s+[^;{}]*$/i;
    var RE_ARM64_REGS = /\b(?:x(?:[0-9]|[12][0-9]|30)|w(?:[0-9]|[12][0-9]|30)|sp|xzr|wzr|v\d+|q\d+|d\d+|s\d+|h\d+|b\d+|x29|x30)\b/i;
    var RE_ARM64_MEM = /\[\s*(?:sp|x(?:[0-9]|[12][0-9]|30)|w(?:[0-9]|[12][0-9]|30))\s*(?:,\s*[^\]]*)?\][!]?/i;
    // AT&T syntax x86/x86-64 (source, destination; %regs; $imm).
    var RE_AT_T_INSN = /^\s*(?:mov|movz|movs|lea|push|pop|call|callq|ret|retq|jmp|jmpq|je|jne|jz|jnz|jg|jl|jge|jle|ja|jb|cmp|cmpl|cmpq|test|add|addl|addq|sub|subl|subq|xor|xorl|xorq|and|andl|or|orl|not|neg|inc|dec|shl|shr|sar|sal|imul|mul|idiv|div|int|nop|leaveq?|cli|sti|hlt|iretq|syscall|sysret|cpuid|rdtsc|stosb|movsb|cmpsb|scasb|loop|endbr64|nopw|nopl)(?:[bwlq])?\s+[^\n]*%[a-z0-9]+/i;
    var RE_AT_T_HINT = /^\s*(?:mov|movz|movs|lea|add|sub|xor|and|or|cmp|test|push|pop|imul)\w*\s+(?:\$?-?(?:0x[0-9a-f]+|\d+|-?0x[0-9a-f]+)?\(?%[a-z0-9]+|\$0x[0-9a-f]+|-?0x[0-9a-f]+\(%[a-z]+\))/i;
    var RE_AT_T_IMPLICIT = /^\s*(?:leaveq?|retq?|nop|int\s+\$0x80|syscall|sysret|endbr64|hlt|iretq?)\s*$/i;

    // x86 assembly.
    var RE_X86_INSN = /^\s*(?:mov|movzx|movsx|lea|push|pop|call|ret|jmp|je|jne|jz|jnz|jg|jl|jge|jle|ja|jb|cmp|test|add|sub|xor|and|or|not|neg|inc|dec|shl|shr|sar|sal|imul|mul|idiv|div|int|nop|cli|sti|hlt|iret|iretq|syscall|sysret|cpuid|rdtsc|in|out|rep|stosb|movsb|cmpsb|scasb|loop)\b\s+[^;]*$/i;
    var RE_X86_PTR = /\b(?:dword|word|byte|qword)\s+ptr\b/i;
    var RE_X86_EAX = /\beax\b/i;

    // Shell.
    var RE_SHELL_CMD = /^\s*(?:#[^\n]*\n\s*)*[A-Za-z_][\w]*=\S*\s*$|^\s*(?:#[^\n]*\n\s*)*[A-Za-z_][\w]*(?:\[[^\]]+\])?=\(?[^\n]*\)?\s*$/m;
    var RE_SHELL_SUBST = /\$\([^)]+\)|\$\{[^}]+\}|\$\d\b/;
    var RE_SHELL_VAR = /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/;
    var RE_SHELL_CMDS = /\b(?:objcopy|objdump|readelf|nm|size|strip|addr2line|crc32|mklittlefs|mkfs\.\w+|truncate|shuf|dd|xxd|hexdump|chmod|chown|curl|wget|grep|sed|awk|cat|echo|printf|mkdir|rm|cp|mv|touch|head|tail|sort|uniq|cut|tee|make|cmake|ninja|python3?|pip3?|git|arm-none-eabi-\w+|xtensa-\w+-elf-\w+|tar|gzip|zip|unzip|ln|find|xargs|basename|dirname|realpath|sha256sum|md5sum|od|base64|xxd)\b/;
    var RE_SHELL_ASSIGN_PREFIX = /^\s*(?:export\s+|local\s+|readonly\s+)?[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?=[^\s=]|^\s*[A-Za-z_][A-Za-z0-9_]*=\s*$/m;
    // Command words that start a shell line (cross toolchains, flashing / debug
    // tools, package managers, build tools).
    var RE_SHELL_LINE_CMD = /^(?:sudo\s+)?(?:(?:arm-none-eabi-|xtensa-|riscv\d*-|aarch64-[\w-]+-|arm-[\w-]+-|x86_64-[\w-]+-)[\w-]+|gcc|g\+\+|cc|clang|ruby|python3?|openocd|st-flash|JLinkGDBServer|srec_cat(?:\.exe)?|xcode-select|ninja|make|cmake|apt(?:-get)?|yum|dnf|brew|gem|pip3?|npm|yarn|pnpm|go\s+(?:install|build|run|get|mod|test)|imgtool\.py|ceedling|trice|gdb|objcopy|objdump|readelf|addr2line|nm|size|strip|mklittlefs|truncate|shuf|crc32|echo|printf|export|source|chmod|mkdir|rm|cp|mv|touch|cat|ls|cd|dd|xxd|hexdump|grep|sed|awk|git|curl|wget|tar|gzip|zip|unzip|ln|find|xargs|ldd|lspci|lsusb|lsof|ulimit|env\b|ps\b|sh\b|bash\b|strace|dtruss|logger|journalctl|log\s+show|cpptesttrace|armcc|armclang|armlink|fromelf|qemu-[\w-]+|\/usr\/lib\/gcc|\/opt\/[\w.-]+|\.[\\\/][\w.\/-]+)[ \t]+\S|^(?:gcc|g\+\+|cc|cmake|make|ninja|ruby|gdb|openocd|st-flash|lsof|nproc|ls|clear|pwd)\s*$/;

    // CMake.
    var RE_CMAKE_STRONG = /^\s*(?:cmake_minimum_required|project|add_executable|add_library|target_link_libraries|target_include_directories|target_compile_options|target_compile_definitions|target_link_options|target_sources|add_subdirectory|find_package|find_library|find_program|add_custom_command|add_custom_target|add_compile_options|add_definitions|enable_testing|set_target_properties|install)\s*\(/m;
    var RE_CMAKE_WEAK_SAFE = /^\s*(?:set|list|string|message|option|foreach|function|macro|configure_file|set_source_files_properties)\s*\(/m;
    var RE_CMAKE_BLOCK = /^\s*(?:set|list|foreach|endforeach|if|elseif|else|endif|while|endwhile|function|endfunction|macro|endmacro|string|file|message|option|include|configure_file|set_source_files_properties)\s*\([^\n]*\)\s*$/m;
    // inline statement after a closing parenthesis: if(...)message(...)\nendif()
    var RE_CMAKE_INLINE = /^\s*(?:if|elseif|else|foreach|while)\s*\([^\n]*\)\s*(?:message|set|list|string|file|add_\w+|target_\w+|find_\w+|include|option)\s*\([^\n]*\)\s*$/m;
    // Variables CMake itself defines / sets (a shell script would not use these).
    var RE_CMAKE_SYSTEM_VAR = /\b(?:CMAKE_(?:C|CXX)_COMPILER|CMAKE_BUILD_TYPE|CMAKE_SYSTEM_NAME|CMAKE_SYSTEM_PROCESSOR|CMAKE_CURRENT_\w+|CMAKE_C_FLAGS|CMAKE_CXX_FLAGS|CMAKE_SOURCE_DIR|CMAKE_BINARY_DIR|PROJECT_NAME|PROJECT_SOURCE_DIR|PROJECT_BINARY_DIR)\b/;
    // FPGA constraint files (XDC / SDC): set_property ... [get_ports ...], create_clock -period.
    var RE_FPGA_CONSTRAINT = /^\s*(?:set_property|create_clock|set_false_path|set_input_delay|set_output_delay|create_generated_clock|set_max_delay|set_multicycle_path|get_ports|get_nets|get_cells|current_design)\b[^\n]*(?:\[(?:get_ports|get_nets|get_cells|get_pins|current_design|all_inputs|all_outputs)\b|\s-\w)/m;

    // Tcl / FPGA tool scripts: set/get/create/bind/proc with brackets or Tcl flags.
    var RE_TCL_LINE = /^\s*(?:set|gets|puts|expr|foreach|if|while|proc|return|source|list|lappend|incr|switch|catch|global|variable|upvar|uplevel|eval|exec|open|close|read|flush|after|dict)\s+/;
    var RE_TCL_BRACKET = /\[(?:get_ports|get_nets|get_cells|get_pins|get_clocks|get_attributes|get_property|get_objects|get_filesets|get_ips|get_bds|get_boards|get_parts|expr)\b[^\]]*\]/;
    var RE_QPROPERTY = /^\s*(?:set|get|add|remove|list|array|expr|incr|lappend|llength|puts|proc|if|elseif|else|foreach|while|for|switch|return|source|package)\b|\$\w+(?:\([^)]*\))?\s*$/m;

    // Makefile.
    var RE_MAKE_ASSIGN = /^(?:export\s+)?(?:CFLAGS|CXXFLAGS|LDFLAGS|ASFLAGS|CC|CXX|LD|AR|OBJCOPY|OBJDUMP|SIZE|CFILES|SRCS|OBJS|TARGET|all|%.o)\s*(?:[:+?]?=|\+=)/m;

    // Diff.
    var RE_DIFF_HEAD = /^(?:diff --git |--- \S+\n\+\+\+ \S+|@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@|\+\+\+ b\/\S+)/m;

    // LaTeX.
    var RE_LATEX = /\\documentclass\b|\\begin\{(?:document|equation|align|itemize|enumerate|tabular)\}|\\usepackage(?:\[[^\]]*\])?\{[^}]+\}/;

    // Text / tool output that is not source code of any language.
    var RE_TEXT_OUT = RE_ERROR;
    var RE_PKG_ERROR = /^(?:npm (?:ERR!|error|warn)|yarn (?:error|warning)|pnpm ERR_|error\[E\d+\]|Traceback \(most recent call last\):|\s+File "[^"]+", line \d+|panic:|Exception in thread|fatal: (?:not a git repository|Could not resolve host)|\[ERROR\]|\[WARNING\]|\[INFO\]|\$\s+\S)/m;
    var RE_TEXT_CALLED = /^\s*[A-Za-z_][\w.()]*\([^)]*\)\s+调用\s/;
    var RE_TEXT_COMMENT_LINE = /^\s*[;!]\s*[^\x00-\x7F]/;
    var RE_TEXT_HEXLINE = /^\s*(?:0x[0-9a-f]{2,}\s+\S+|\S+\s+0x[0-9a-f]{2,}\s*)/i;
    var RE_TEXT_TABLE_ROW = /^\s*\S+\s+\d+\s+(?:static|global|local|\S+)\s*$/;

    // Chinese explanatory text or ASCII-box diagrams that ended up in a code block.
    // C code with Chinese comments is excluded: comments, strings and char literals are
    // stripped first, and a real code block still has enough statement lines afterwards.
    function looksLikeChineseProse(text) {
        var cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
        var asc = (text.match(/[A-Za-z]/g) || []).length;
        if (cjk < 12 || cjk < asc * 0.7) {
            return false;
        }
        var code = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ").replace(/"(?:\\.|[^"\\\n])*"/g, " ").replace(/'(?:\\.|[^'\\\n])'/g, " ");
        var cjkCode = (code.match(/[\u4e00-\u9fff]/g) || []).length;
        if (cjkCode < 12 || cjkCode < asc * 0.35) {
            return false;
        }
        var lines = text.split("\n").map(function (l) { return l.trim(); }).filter(function (l) { return l !== ""; });
        if (!lines.length) {
            return false;
        }
        var codeLines = 0;
        var cjkLines = 0;
        for (var i = 0; i < lines.length; i++) {
            if (/[;{}]\s*$/.test(lines[i]) || /^#\s*(?:include|define|ifdef|ifndef|endif|pragma|if|else|elif)\b/.test(lines[i])) {
                codeLines++;
            }
            if (/[\u4e00-\u9fff]/.test(lines[i])) {
                cjkLines++;
            }
        }
        if (codeLines > lines.length * 0.25 || cjkLines < lines.length * 0.4) {
            return false;
        }
        // a real code / macro start keeps the block in the scoring layer
        if (/^\s*(?:_Generic\s*\(|__asm_*\b|#\s*(?:include|define)\b)/m.test(text)) {
            return false;
        }
        return true;
    }

    function looksLikeToolText(text) {
        if (looksLikeChineseProse(text)) {
            return true;
        }
        if (RE_ERROR.test(text) || RE_WARNING.test(text) || RE_LD_ERROR.test(text) || RE_NOTE_QUOTE.test(text)) {
            return true;
        }
        if (RE_PKG_ERROR.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (RE_OBJDUMP.test(text) || RE_HEXDUMP.test(text) || RE_LOAD_ADDR.test(text)) {
            return true;
        }
        if (RE_SIZE_TABLE.test(text) && !/[{}]/.test(text)) {
            return true;
        }
        if (RE_TEXT_CALLED.test(text)) {
            return true;
        }
        if (RE_TEXT_TABLE_ROW.test(text) && !/[;{}()=]/.test(text)) {
            return true;
        }
        // comment-only lines in assembly style ("; 中文说明\n; 第二行")
        var nonEmptyLines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
        if (nonEmptyLines.length >= 1 && nonEmptyLines.every(function (l) { return RE_TEXT_COMMENT_LINE.test(l); })) {
            return true;
        }
        // a line with Chinese prose plus hex offset table ("0x00  sync  (1 字节)")
        if (RE_TEXT_HEXLINE.test(text) && /[\u4e00-\u9fff]/.test(text) && countOf(text, RE_TEXT_HEXLINE) >= 2) {
            return true;
        }
        // "偏移 内容\n0x00 sync ..." without any C punctuation
        if (/[\u4e00-\u9fff]/.test(text) && !/[;{}]|\(\)|==|->|:=/.test(text) && countOf(text, /0x[0-9a-f]{2,}/g) >= 3) {
            return true;
        }
        return false;
    }

    // Further tool output / non-source text. Kept separate from looksLikeToolText
    // because byRules only consults it after the source-code rules had a chance.
    function looksLikeListing(text) {
        var noCodeEnd = !/[;{}]\s*$/m.test(text);
        var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l !== ""; });
        var cjkCount = countOf(text, /[\u4e00-\u9fff]/g);
        // Keil fromelf listing: "000002  4909              LDR      r1,|L2.40|"
        if (countOf(text, /^[0-9a-f]{6}[ \t]+[0-9a-f]{4}[ \t]+/gm) >= 1 && /^[0-9a-f]{6}[ \t]+[0-9a-f]{4}[ \t]+[A-Za-z]/m.test(text)) {
            return true;
        }
        // Keil / ARM map listing: "1 08013588  4675      __user_setup_stackheap:   mov     r5,r14"
        if (countOf(text, /^(?:\d+[ \t]+)?(?:0x)?[0-9a-f]{8}[ \t]+[0-9a-f]{4,8}[ \t]+\S+/gm) >= 2) {
            return true;
        }
        // Keil fromelf -c listing, columns separated by 2+ spaces:
        //   "0x08010188  F000F802  __main:        bl  0x8010190   ; __scatterload_rt2"
        //   "1  0x0801019E  45DA   __scatterload_null:   cmp  r10,r11"
        //   "1 0x080101E0  2300   __scatterload_zeroinit:   movs r3,#0x0"
        //   "2 0x080101E2  2400            movs r4,#0x0"
        // At least one "<addr>  <opcode>" row plus a runtime label / bl target and a real ARM
        // mnemonic; C statements, C++ / C constructs and "{" lines keep the block out.
        if (countOf(text, /^(?:\d+[ \t]+)?(?:0x)?[0-9a-fA-F]{4,8}[ \t]{2,}[0-9a-fA-F]{4,8}[ \t]{2,}/gm) >= 1 && /(?:__[a-z]\w*:|\bbl\s+0x|;\s*__\w+)/.test(text) && /\b(?:bl|ldr|str|mov|movs|push|pop|subs|subne|adds|cmp|bne|bx|adr|ldm\w*|stm\w*|dcd|tst|it|it[et]|orr|bic|lsls|lsrs|asrs|mrs|msr)\b/.test(text) && !/(?:\b(?:int|char|void|return|struct|typedef)\b[^\n]*;[ \t]*$)|(?:^\s*\{)/m.test(text)) {
            return true;
        }
        // ARM / x86 disassembly addresses: "0x0000cd0a <+66>: beq.n ..."
        if (countOf(text, /^\s*(?:0x)?[0-9a-f]{6,8}\s+<[^>\n]*>:/gm) >= 2) {
            return true;
        }
        // GDB / Keil memory dump: "0x20000000 <uxCriticalNesting>:\t0x3020100"
        if (/^\s*0x[0-9a-f]{6,8}\s+<[^>\n]+>:\s+0x[0-9a-f]+/m.test(text)) {
            return true;
        }
        // Valgrind: "==9652== Memcheck, a memory error detector"
        if (/^==\d+==\s+\S/m.test(text)) {
            return true;
        }
        // make / linker / compiler fatal lines without "error:"
        if (/^\s*(?:make|makefile|make\[\d+\]|GNUmakefile|\S+\.mk|ld|arm-none-eabi-ld|ld\.lld|collect2|gcc|g\+\+|cc|arm-none-eabi-gcc|clang)(?::\w+)?:\s*(?:No rule to make target|missing separator|\*{2,}|undefined reference|multiple definition|cannot find|fatal error|unrecognized command|Nothing to be done|Entering directory|warning:|ignoring old commands)/im.test(text) && noCodeEnd) {
            return true;
        }
        // make running a command: "makefile:2: USERNAME = Owner" / "make: debug is up to date." / "make: *** [do] Error 1"
        if (/^\s*(?:make|makefile|make\[\d+\])(?::\d+)?:\s*(?:\w[\w.]* = \S|.*\b(?:is up to date|up to date\.|Stop\.|Error \d+|Leaving directory|Nothing to be done)\b)/m.test(text) && noCodeEnd) {
            return true;
        }
        // shell "No such file or directory" lines from /bin/sh or /bin/bash
        if (/^\s*\/bin\/(?:sh|bash):\s*(?:line \d+: )?\S+: No such file or directory/m.test(text)) {
            return true;
        }
        if (/^\s*(?:bash|sh|zsh|cmd|powershell)(?:\.exe)?:\s*[^\n]*command not found/im.test(text)) {
            return true;
        }
        if (/^\s*(?:Undefined symbols for architecture|duplicate symbol\b|ld: \d+ duplicate symbol)/m.test(text) && noCodeEnd) {
            return true;
        }
        if (/^\s*scons:/im.test(text) && noCodeEnd) {
            return true;
        }
        // "readelf -h x\nELF 头： Magic： 7f 45 4c 46 ..." / "变动节 .rela.dyn"
        if (/^\s*readelf\s+-[a-zA-Z]+\b/m.test(text) && /\b(?:ELF|Magic|Entry point|节头|程序头|动态节)\b/.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (/^\s*(?:\S+:\s*)?No such file or directory\s*$/m.test(text) && noCodeEnd) {
            return true;
        }
        // "# GNU Make 3.80\n# Copyright ..." (make -p database header)
        if (/^# GNU Make\b/m.test(text) && noCodeEnd) {
            return true;
        }
        // IAR diagnostics: "Error[Li005]: no definition for ..."
        if (/^\s*(?:Error|Warning|Fatal error|Remark|Info)\[(?:Pe|Pa|Li|Lp|Ta|Be|Co|Ms|Mm|Lo|Lt|Sw|Vl|Ru|Ow|Dm|Ce|Cc|Fo|Cl|Ha|Dr|Mx|Bs|Tr|Vt)\d+\]:/m.test(text)) {
            return true;
        }
        // "***** MPU FAULT *****" banners
        if (/^\s*\*{3,}\s*\S[^*\n]*\*{3,}\s*$/m.test(text) && noCodeEnd) {
            return true;
        }
        if (/^\s*(?:Dump of assembler code for function|Program received signal|Breakpoint \d+ at 0x[0-9a-f]+)/m.test(text)) {
            return true;
        }
        // hex byte strings: "7E FE 27 7D 7D 65"
        if (countOf(text, /(?:^|[\s:])(?:[0-9a-fA-F]{2}[\s]+){4,}[0-9a-fA-F]{2}(?:[\s]|$)/gm) >= 1 && !/0x[0-9a-f]{2,}/i.test(text) && !/[;{}()=<>]/.test(text)) {
            return true;
        }
        // ANSI escape tables: "/033[0m 关闭所有属性" (a lost ESC)
        if (/\/033\[\d+(?:;\d+)*[A-Za-z]/.test(text) && /[\u4e00-\u9fff]/.test(text)) {
            return true;
        }
        // editor settings as JSON fragments, not a full object ("terminal.integrated...": "...")
        if (/^\s*"(?:terminal|cortex-debug|C_Cpp|files|editor|cmake|debug)\.[\w.]+"\s*:\s*"/m.test(text) && !/^\s*\{/m.test(text)) {
            return true;
        }
        // repository links / bare URLs
        if (countOf(text, /^\s*<?https?:\/\/\S+>?\s*$/gm) >= 1 && !/[;{}()]/.test(text)) {
            return true;
        }
        // "\IAR Systems\...\stdio.h" style path listings
        if (/^\s*\\IAR Systems\\\S[^\n]*$/m.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        if (/^\s*\\\S[^\n]*\\[^\n]*\.(?:h|c|cpp|lib|a)\s*$/m.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // directory trees: ├── / └── / "+ Dir:" / "+- File:"
        if (countOf(text, /(?:├──|└──|^\s*\\---|^\s*\|\s+--|^\s*\|\s+\w)/gm) >= 1 && noCodeEnd && !/[;{}()=]/.test(text) && /(?:├|└|\|\s+--|\\---)/.test(text)) {
            return true;
        }
        if (countOf(text, /\b(?:Dir|File|Directory|Folder):\s*\S/g) >= 2 && noCodeEnd) {
            return true;
        }
        // RTOS shell help: "reset     - reset system"
        if (countOf(text, /^\s*[?\w]+(?:\s+-\s+[A-Za-z][^\n]*)$/gm) >= 3 && noCodeEnd) {
            return true;
        }
        // Log-style output: "[TAG] message" lines, "=== Banner ===", "--- step ---"
        if (countOf(text, /^\s*\[(?:[A-Z][A-Z0-9_]{1,15}|[A-Za-z_][A-Za-z0-9_]{1,24})\] /gm) >= 2 && noCodeEnd && !/^\s*(?:function|def|class)\b/m.test(text) && !/^\s*#\s*(?:include|define)/m.test(text)) {
            return true;
        }
        if (countOf(text, /^\s*(?:===+|---+)\s+[^\n]+?\s+(?:===+|---+)\s*$/gm) >= 2 && noCodeEnd && !/^\s*(?:#include|#define|typedef|struct|enum|int\s+main)/m.test(text)) {
            return true;
        }
        // demo / runtime output: several lines that read like "X created", "X closed", "X saved" ...
        // ("LogManager instance created. File: app.log", "Observer 'disk_driver' registered to device 'sda'")
        if (countOf(text, /^[ \t]*(?!\d+\.\s)(?:[\w'()\-.:=/\[\],]+[ \t]+){0,5}(?:[Cc]reated|[Dd]estroyed|[Cc]losed|[Ii]nitialized|[Cc]ompleted|[Ss]tarted|[Ss]topped|[Ff]inished|[Pp]assed|[Ff]ailed|[Ss]aved|[Uu]pdated|[Ll]oaded|[Aa]ttached|[Rr]egistered|[Cc]hanged|[Oo]pened|ready|[Ee]nded|[Ee]xited|[Ss]ent|[Rr]eceived|[Ww]ritten|[Pp]arsed|[Ff]iltered|[Ss]orted|[Rr]emoved|[Aa]dded|[Mm]oved|[Pp]ressed|[Uu]ndone|[Ee]xecuted|[Tt]raversing|[Nn]otifying|[Ee]mitting|[Dd]elegating|[Rr]eturned|[Ff]ound|[Mm]atching|[Cc]hecking|[Pp]rocessing|[Pp]rocessed|[Aa]llocated|[Ff]reed|[Ee]nabled|[Dd]isabled|[Ss]ubscribed|[Jj]oined|[Tt]oggled|[Rr]estored|[Cc]ancelled|[Cc]anceled|[Qq]ueued|[Dd]rawn|[Dd]rew|[Rr]endered|[Pp]lugged|[Dd]eleted|[Dd]isplayed|[Ss]ubmitted|[Tt]riggering|[Hh]andling|[Uu]pdating|[Rr]estoring|[Tt]urning|[Tt]urned|[Dd]enied|destroye|[Rr]esolved|[Cc]onnected|[Ee]stablished|[Dd]isconnected|[Ll]ooked|set|[Dd]rawing|[Mm]aintaining|[Ss]witching|[Ll]ogged|[Ll]ogging|[Ii]nvoked|[Ee]mitted|[Dd]elegated|[Nn]otified|[Ll]ocked|[Uu]nlocked|[Ww]aiting|[Bb]locked|[Rr]eleased|[Aa]cquired|[Ss]ignaled|[Bb]roadcast|[Pp]ublished|[Dd]elivered|[Cc]onsumed|[Pp]roduced|[Aa]nnotated|[Cc]ached|[Ff]lushed|[Cc]ommitted|[Rr]olled|[Rr]ejected|[Aa]ccepted|[Dd]ecoded|[Ee]ncoded|[Cc]ompressed|[Dd]ecompressed|[Ee]ncrypted|[Dd]ecrypted|[Pp]ositioned|[Ff]acing|[Ii]nitializing|[Rr]egistering|[Ss]tarting|[Bb]uilt|[Cc]onverting|[Rr]ead|[Ww]riting|[Dd]eleting|[Dd]rew|[Dd]rawing)\b[^\n;{}]*$/gm) >= 2 && noCodeEnd && !/^\s*#\s*(?:include|define)/m.test(text) && !/\b(?:int|void|char|return)\b/.test(text) && !/[({]\s*$|^\s*(?:if|for|while|switch|else)\b/m.test(text) && !countOf(text, /[\u4e00-\u9fff]/g) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // runtime log with "=== Banner ===" / "--- Banner ---" lines and plain status lines
        // ("Built basic chassis", "Added int param: port=8080", "Process 1 executing...")
        var bannerCount = countOf(text, /^\s*(?:===+|---+|=====)\s+[^\n]+\s+(?:===+|---+|=+)\s*$/gm);
        if (bannerCount >= 2 && noCodeEnd && !/[;{}]/.test(text) && !/^\s*(?:#include|#define|typedef|struct|enum|def |class |function)\b/m.test(text) && !/^(?:\s|\t)*\S+\s*\([^)]*\)\s*\{|=>/.test(text)) {
            return true;
        }
        if (countOf(text, /^\s*(?:Thread\s+#?\d+|Process\s+\d+|PID\s+\d+)\b/gim) >= 2 && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        // arithmetic printout: "1 + 2 * 3 = 7" / "Result of 3 + 4 * 2 = 11"
        if (/^\s*(?:Result of\s+)?[\d\s+\-*/().]+=\s*-?\d+(?:\.\d+)?\s*$/m.test(text) && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        // test-runner summaries: "Running build/sum/sum_tests" + "OK (1 tests, 1 ran, 1 checks, 0 ignored, 0 filtered out, 0 ms)"
        if (/^OK \(\d+ tests?, \d+ ran/m.test(text) || /^Errors \(\d+ failures?, \d+ tests?, \d+ ran/m.test(text) || /^\s*Running\s+\S+\s*$/m.test(text) && /^\s*\.\s*$/m.test(text) && /^OK \(|^Errors \(/m.test(text)) {
            return true;
        }
        // make -d trace: "File all does not exist.", "Must remake target app/player/play_mp3.o.", "Got a SIGCHLD; 1 unreaped children."
        if (/^\s*(?:File\s+\S+\s+does not exist\.|Must remake target\s+\S+|Got a SIGCHLD;|Putting child\s+0x[0-9a-f]+|Successfully remade target file)/m.test(text) && noCodeEnd) {
            return true;
        }
        // cProfile / pstats table: "  8000    0.266    0.000    0.292    0.000 {built-in method io.open}"
        if (countOf(text, /^\s*\d+\s+\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+(?:\{[^}\n]+\}|\S+\.py:\d+\([^)\n]+\)|\S+:\d+\([^)\n]+\))/gm) >= 2 && /^\s*ncalls\s+tottime\s+percall\s+cumtime/m.test(text)) {
            return true;
        }
        // RTOS thread unwind dump: "Unwind Frame(0): CFA:00000040007ffe10, SP:..., RA:..."
        if (/^\s*Unwind Frame\(\d+\):\s*CFA:/m.test(text) && /\bR\d\d:[0-9a-f]{8,}/.test(text)) {
            return true;
        }
        // Kconfig / menuconfig rows: "[*] nr_micro_shell:... --->"  /  "tools packages --->"
        if (/^\s*\[\s*[* ]\s*\]\s+[\w-]+:.*$/m.test(text) && /--->\s*$/m.test(text)) {
            return true;
        }
        // a lone "[LOG] ..." / "[TIMER] ..." log line (not preceded by code on the same line)
        if (/^\s*\[[A-Z][A-Z0-9_]{1,15}\]\s+[A-Za-z][^\n;{}]*$/m.test(text) && !/[;{}]\s*$/m.test(text) && !/^\s*(?:#\s*(?:include|define)|static|const|struct|typedef|int|void)\b/m.test(text)) {
            return true;
        }
        // Chinese flow diagram with arrows: "ISR → 消息队列 → 分发任务 → notify()"
        if (/[\u4e00-\u9fff]/.test(text) && /(?:→|↓|←|↑)/.test(text) && !/[;{}]/.test(text) && !/^\s*(?:_Generic|__asm|#\s*(?:include|define))/m.test(text) && (text.match(/[\u4e00-\u9fff]/g) || []).length >= 3) {
            return true;
        }
        // glibc backtrace: "backtrace: ./backtrace_demo(func_c+0x16) [0x40069a]"
        if (/^\s*backtrace:/m.test(text) && /\(\w+\+0x[0-9a-f]+\)\s*\[0x[0-9a-f]+\]/.test(text)) {
            return true;
        }
        // build progress lines: "Compiling main.c to main.o", "Linking build/x.elf", "Generating ..."
        if (/^\s*(?:Compiling|Linking|Generating|Archiving|Building|Creating)\s+\S+\.(?:c|cpp|cc|o|obj|elf|axf|bin|hex|lib|a)(?:\s+\S+){0,2}\s*$/m.test(text) && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        // file lists printed by make: "MOD_SRC_ALL_FILES: src/dictionary.c src/iniparser.c" / "All files: ... Exclude files: ..."
        if (/^\s*[A-Za-z_][\w ]*:\s+(?:\S+\.(?:c|cpp|cc|h|hpp|o|mk|s|S)\s*)+$/m.test(text) && noCodeEnd && !/[;{}]/.test(text)) {
            return true;
        }
        if (/^(?:All files|Exclude files|Filtered files|Source files|Object files):/m.test(text) && noCodeEnd) {
            return true;
        }
        // bare source-file list: "src/test1.c src/test3.c src/test4.c"
        if (/^[ \t]*(?:\S+\.(?:c|cpp|h|o|s)\s+){2,}\S+\.(?:c|cpp|h|o|s)\s*$/m.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // "key: value" runtime state dumps with several lines and no code punctuation
        if (countOf(text, /^\s*[A-Za-z][\w .'-]*:\s+\S[^\n]*$/gm) >= 4 && noCodeEnd && !/[;{}()=<>\[\]#]/.test(text)) {
            return true;
        }
        // demo output with an inline JSON payload: 'Processed JSON: {"rows": [...]}'
        if (lines.length >= 2 && !/;\s*$/m.test(text) && !/^\s*===/m.test(text)) {
            for (var lj = 0; lj < lines.length; lj++) {
                var ljm = /^[A-Za-z][\w -]*:\s*(\{[\s\S]*\})$/.exec(lines[lj]);
                if (ljm) {
                    try {
                        JSON.parse(ljm[1]);
                        return true;
                    } catch (e) { /* not JSON */ }
                }
            }
        }
        // demo output: a "Parsed config:" heading followed by simple assignments
        if (lines.length >= 2 && /^[A-Z][a-z]+(?: [a-z]+)*:\s*$/.test(lines[0]) && lines.slice(1).every(function (l) { return /^[a-z_]\w*\s*=\s*(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"|'[^']*'|[A-Za-z_]\w*)\s*$/.test(l); }) && !/[;{}()\[\]]/.test(text)) {
            return true;
        }
        // regex demo results: "'aab' → match"
        if (lines.filter(function (l) { return /^'[^'\n]*'\s*→\s*(?:match|no match)\s*$/.test(l); }).length >= 2) {
            return true;
        }
        // boolean algebra printout: "(A AND B) OR NOT C = false"
        if (lines.length >= 1 && lines.every(function (l) { return /^[\w\s()]+(?:\bAND\b|\bOR\b|\bNOT\b)[\w\s()]*=\s*(?:true|false)\s*$/i.test(l); })) {
            return true;
        }
        // numeric status output: "temp:25\nhum:50", "=== First measurement ===\ntemp:25..."
        var kvNum = /^[A-Za-z][\w .'()\-]*:\s*-?\d+(?:[ ,.;:+-]+\d+)*\s*$/;
        var kvBanner = /^(?:===+|---+|=+)\s+[^\n]+?\s*(?:===+|---+|=+)\s*$/;
        if (lines.length >= 2 && lines.filter(function (l) { return kvNum.test(l); }).length >= 2 && lines.every(function (l) { return kvNum.test(l) || kvBanner.test(l); }) && !/[;{}]/.test(text) && cjkCount === 0) {
            return true;
        }
        // bare callback name list: "event1_cb\nevent2_cb\nevent3_cb"
        if (lines.length >= 3 && lines.every(function (l) { return /^[a-z_][a-z0-9_]*$/.test(l) && /_cb$/.test(l); })) {
            return true;
        }
        // empty markdown fence pasted as content: "```\n```"
        if (lines.every(function (l) { return /^`{3,}$/.test(l); })) {
            return true;
        }
        // timing printout: "test on stack 0.191008\ntest on heap 20.0215"
        if (lines.length >= 2 && lines.every(function (l) { return /^[A-Za-z][\w ():.-]*\d+(?:\.\d+)?$/.test(l); }) && lines.some(function (l) { return /\d+\.\d+/.test(l); }) && !/[;{}]/.test(text)) {
            return true;
        }
        // malloc log: "malloc success,p = 0x7fc6fb5ac010"
        if (lines.some(function (l) { return /^malloc success\b/.test(l); }) && !/[;{}]/.test(text)) {
            return true;
        }
        // C++ destructor / reference-count debug print: "in Test", "in ~Test", "in Base::~Base", "controller use_count: 2"
        var dtorLine = /^(?:in\s+(?:(?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)|(?:int\s+)?(?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*::~[A-Za-z_]\w*|[A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*\s+use_count:\s*\d+)$/;
        if (lines.length >= 1 && lines.every(function (l) { return dtorLine.test(l); }) && /(?:~|use_count)/.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // lone absolute path: "/etc/security/limits.conf"
        if (lines.length === 1 && /^\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(lines[0])) {
            return true;
        }
        // compiler option table with Chinese notes: "--diag_warning=error   将warning视为error"
        if (lines.filter(function (l) { return /^--[a-z_]+(?:=\S+)?\s+[\u4e00-\u9fff]/.test(l); }).length >= 2) {
            return true;
        }
        // numbered Chinese documentation with "//" comments ("1. vpath <pattern> ... //为符合...")
        if (/^\d+\.\s+\S/m.test(text) && /\/\/[^\n]*[\u4e00-\u9fff]/.test(text) && cjkCount >= 12 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // Chinese bullet list: "* lenght/Extended lenght: ..."
        if (lines.length >= 2 && lines.every(function (l) { return /^\*\s+\S/.test(l); }) && cjkCount >= 12 && !/[;{}]/.test(text)) {
            return true;
        }
        // Chinese heading line followed by English term definitions
        if (lines.length >= 3 && lines.length <= 8 && cjkCount >= 12 && /^[\u4e00-\u9fff][^，。；]*，/.test(lines[0]) && lines.slice(1).every(function (l) { return /[A-Za-z]{3,}/.test(l) && /[\u4e00-\u9fff]/.test(l); }) && !/[;{}=]|->/.test(text)) {
            return true;
        }
        // math notes in Chinese comments: "// 当 n 是 2 的幂 ...\na % n = a & (n - 1)"
        var mathIsComment = function (x) { return /^\/\/[^\n]*$/.test(x); };
        var mathIsExpr = function (x) {
            var c = x.replace(/\/\/[^\n]*$/, "");
            return /^[\w\s%&|^~+\-*\/()<>=.]+$/.test(c) && /[=<>%&|^~+\-*\/]/.test(c);
        };
        if (lines.length >= 2 && lines.every(function (l) { return mathIsComment(l) || mathIsExpr(l); }) && lines.some(function (l) { return !mathIsComment(l); }) && cjkCount >= 8 && lines.some(function (l) { return /\/\/[^\n]*[\u4e00-\u9fff]/.test(l); }) && !/[;{}]/.test(text)) {
            return true;
        }
        // call-graph / layering diagram with arrows and Chinese notes:
        //   "app -> drv_pedometer_a\n//调用关系全部替换为\napp -> drv_pedometer_b"
        if (/[\u4e00-\u9fff]/.test(text) && !/[;{}]/.test(text) && lines.filter(function (l) { return /^[A-Za-z_]\w*\s*->\s*[A-Za-z_]\w*\s*$/.test(l); }).length >= 2) {
            return true;
        }
        // box-drawing diagrams, directory trees and terminal boxes: "┌──...│ 业务逻辑层 │...└──"
        if (lines.filter(function (l) { return /[│┌┐└┘]/.test(l); }).length >= 2 && !/^\s*@?echo\b/m.test(text) && noCodeEnd) {
            return true;
        }
        // Chinese-only notes ("命令 [参数1] [参数2] ...")
        if (cjkCount >= 4 && !/[A-Za-z]/.test(text) && !/[;{}]/.test(text)) {
            return true;
        }
        // placeholder names with Chinese slots: "u8g2_font_[名称]_[变体]"
        if (lines.every(function (l) { return /^[A-Za-z0-9_\-]+(?:\[[\u4e00-\u9fff][^\]\n]*\][A-Za-z0-9_\-]*)+$/.test(l); })) {
            return true;
        }
        // dot-separated placeholder hierarchy: "<group of groups>. <group of processors>.<processor>.<core>"
        if (lines.length >= 2 && lines.every(function (l) { return /^(?:<[^<>\n]+>\s*\.\s*)+<[^<>\n]+>$/.test(l); })) {
            return true;
        }
        // field layout notes with full-width parentheses: "bmRequestType(1)+bRequest（1）+wvalue（2）..."
        if (/（\d+）/.test(text) && !/[;{}]/.test(text) && lines.length <= 2) {
            return true;
        }
        // pseudo-code with C-style trailing comments and Chinese explanation:
        //   "CFA0 = sp + offset0;  //最后一级..."
        var pseudoAssign = /^[A-Za-z_]\w*\s*=\s*[A-Za-z_]\w*(?:\s*[+\-*\/]\s*[A-Za-z_0-9]\w*)*\s*;\s*(?:\/\/[^\n]*)?$/;
        if (lines.length >= 2 && lines.every(function (l) { return /^\/\/[^\n]*$/.test(l) || pseudoAssign.test(l) || /^\.{3,}$/.test(l); }) && lines.some(function (l) { return pseudoAssign.test(l); }) && lines.some(function (l) { return /\/\/[^\n]*[\u4e00-\u9fff]/.test(l); }) && cjkCount >= 12 && !/[{}]/.test(text)) {
            return true;
        }
        // hex byte | table: "0x03|0x08|0x0b|'t'|'e'|'s'|'t'|..."
        if (countOf(text, /0x[0-9a-fA-F]{2}\s*\|/g) >= 3 && noCodeEnd) {
            return true;
        }
        // Chinese-only "//" comment notes: "// GDB调试时的输出差异\n// p names -> ..."
        if (lines.length >= 3 && lines.every(function (l) { return /^\/\/[^\n]*$/.test(l); }) && cjkCount >= 12 && !/[;{}]/.test(text)) {
            return true;
        }
        // function documentation with a "说明:" block after the signature
        if (/^\s*说明\s*[:：]\s*$/m.test(text) && /^\s*\d+\.\s+/m.test(text) && !RE_CMAKE_STRONG.test(text)) {
            return true;
        }
        return false;
    }

    function isAsm(text, lines) {
        // C source with an inline-asm snippet or a compiler listing attached is C, not asm
        if (/#\s*include\b|\b(?:int|void)\s+\w+\s*\([^)]*\)\s*\{/.test(text)) {
            return "";
        }
        var nonEmpty = lines.filter(function (l) { return l.trim() !== "" && !/^\s*[;@]/.test(l) && !/^\s*\/\*.*\*\/\s*$/.test(l) && !/^\s*(?:\/\/|#)\s/.test(l); });
        if (!nonEmpty.length) {
            return "";
        }
        var armHits = 0;
        var x86Hits = 0;
        var arm64Hits = 0;
        var attHits = 0;
        var attTotal = 0;
        var attImplicit = 0;
        var asmWords = 0;
        for (var i = 0; i < nonEmpty.length; i++) {
            var l0 = nonEmpty[i].replace(/\s*;.*$/, "").replace(/\s+(?:#|\/\/|\/\*).*$/, "").replace(/\s*\/\*.*\*\/\s*$/, "");
            // strip a leading label ("Reset_Handler:", "addr1:") before matching
            var l = l0.replace(/^\s*[A-Za-z_.$][\w.$]*:\s*/, "");
            if (RE_ARM_INSN.test(l) && RE_ARM_COND.test(l)) {
                armHits++;
            } else if (RE_ARM_BRACKET.test(l) || RE_ARM_DIRECTIVE.test(l) || RE_ARM_TYPO.test(l0)) {
                armHits++;
            }
            if (RE_X86_INSN.test(l) && /(?:^|[^%\w])(?:e[a-d]x|e[sd]i|e[bs]p|\b(?:dword|word|byte|qword)\s+ptr|eax|ebx|ecx|edx|rax|rdi|rsi|rsp)(?:\b|\s)|\[[a-z]+\s*[+-]/i.test(l)) {
                x86Hits++;
            }
            // AArch64: an instruction mnemonic plus an x/w/sp/vector register or [sp, ...];
            // "B b2 = 1" style C++ declarations are not instructions ("= value").
            if (RE_ARM64_INSN.test(l) && !/=\s+\S/.test(l) && (RE_ARM64_REGS.test(l) || RE_ARM64_MEM.test(l) || /^\s*(?:ret|nop|wfi|wfe|sev|yield)\s*$/i.test(l))) {
                arm64Hits++;
            }
            // AT&T x86: mnemonic with %reg operands, $imm or -0x..(%rbp)
            if (RE_AT_T_INSN.test(l) || RE_AT_T_HINT.test(l)) {
                attHits++;
                attTotal++;
                asmWords++;
            } else if (RE_AT_T_IMPLICIT.test(l)) {
                attImplicit++;
                attTotal++;
            }
        }
        // a section/global/label prologue alone is not evidence enough
        if (/^\s*(?:section|\.text|\.data)\b/mi.test(text) && x86Hits < 2) {
            x86Hits = 0;
        }
        var directives = countOf(text, /^\s*\.(?:weak|set|word|thumb_func|syntax|section|align|global|globl|type|size|text|data|equ)\b/gim);
        if (nonEmpty.length >= 2 && nonEmpty.length <= 3 && armHits === nonEmpty.length) {
            return "armasm";
        }
        if (nonEmpty.length >= 2 && nonEmpty.every(function (l) { return /^\s*nop\s*$/i.test(l); })) {
            return "armasm";
        }
        if (armHits >= 2 && armHits >= x86Hits) {
            return "armasm";
        }
        if (x86Hits >= 2) {
            return "x86asm";
        }
        if (arm64Hits >= 2 && arm64Hits >= armHits) {
            return "armasm";
        }
        // AT&T syntax: two or more operand-bearing instructions, or an
        // instruction pair joined by implicit leave/ret
        if (attHits >= 2 && attHits >= armHits && x86Hits === 0) {
            return "x86asm";
        }
        if (attHits >= 1 && attImplicit >= 1 && !/[;{}]\s*$/m.test(text)) {
            return "x86asm";
        }
        // a single AT&T instruction with an explicit operand: "mov $0x0,%eax", "sub $0x40,%rsp",
        // "mov %eax,-0x4(%rbp)", "callq 46 <main+0x2c>" — only when it is the whole block
        if ((attHits >= 1 || /^\s*(?:mov|movl|movq|movz\w*|xor\w*|add\w*|sub\w*|cmp\w*|lea\w*|callq?|push\w*|pop\w*)\s+(?:\$?[-0-9a-fx]+\s*,\s*)?(?:%[a-z0-9]+|[0-9a-f]+\s+<[^>\n]+>)/i.test(trim(text))) && nonEmpty.length === 1 && !/[;{}]\s*$/m.test(text) && !/\b(?:int|void|char|struct|typedef|return|printf)\b/.test(text)) {
            return "x86asm";
        }
        if (directives >= 1 && /\b(?:NMI_Handler|Reset_Handler|Default_Handler|__stack_top__|__init_array_start)\b/.test(text) && !/[;{}]/.test(text.replace(/;.*$/gm, ""))) {
            return "armasm";
        }
        if (directives >= 1 && /^\s*Reset_Handler\s*:/m.test(text) === false && /^\s*\.set\s+\w+\s*,\s*\w+/m.test(text)) {
            return "armasm";
        }
        // label + ARM instructions, or a single ldr/msr line inside comments
        if (/^\s*[A-Za-z_]\w*:\s*$/m.test(text) && armHits >= 2) {
            return "armasm";
        }
        if (armHits >= 1 && nonEmpty.length === 1 && /^\s*ldr\s+\w+\s*,\s*=/.test(nonEmpty[0])) {
            return "armasm";
        }
        // a single AArch64 instruction or a labelled AArch64 block
        var codeLines = nonEmpty.filter(function (x) { return !/^\s*\./.test(x); });
        if (arm64Hits >= 1 && codeLines.length <= 12 && arm64Hits * 2 >= codeLines.length && !/[;{}]\s*$/m.test(text) && !/\b(?:int|struct|typedef|return)\b/.test(text)) {
            return "armasm";
        }
        // "Reset_Handler:\n ldr sp, =stack_top\n bl my_entry"
        if (/^\s*[A-Za-z_.]\w*:\s*$/m.test(text) && armHits >= 1 && /\b(?:ldr|adr)\s+\w+\s*,\s*=\w+/.test(text)) {
            return "armasm";
        }
        // a lone "ret" / "leave" is too weak; skip (needs attImplicit branch above)
        return "";
    }

    function isLinkerScript(text) {
        if (RE_LD_SECTIONS.test(text) || RE_LD_MEMORY.test(text)) {
            return true;
        }
        if (/\b(?:typedef|#include|#define|switch\s*\()\b/.test(text)) {
            return false;
        }
        var bare = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
        var strong = countOf(bare, /^\s*(?:PROVIDE(?:_HIDDEN)?|KEEP|ALIGN)\s*\(/gm);
        strong += countOf(bare, /\b(?:SIZEOF|ADDR|ORIGIN|LENGTH|ABSOLUTE|DEFINED)\s*\([^)\n]*\)/g);
        // "PROVIDE(__app_entry__ = 0x08020000);" is a linker-script assignment on its own
        if (/^\s*PROVIDE(?:_HIDDEN)?\s*\(\s*\w+\s*=\s*(?:0x[0-9a-f]+|\d+)\s*\)\s*;?\s*$/m.test(bare)) {
            strong += 2;
        }
        if (/^\s*ASSERT\s*\([\s\S]*\)\s*(?:;\s*)?(?:\/\*[\s\S]*?\*\/)?\s*$/m.test(text) && !/[{}]/.test(text)) {
            strong += 2;
        }
        if (RE_LD_MEMLINE.test(text)) {
            strong += 2;
        }
        if (RE_LD_SECTION_LINE.test(text)) {
            strong += 1;
        }
        if (RE_LD_ASSIGN_DOT.test(text)) {
            strong += 1;
        }
        if (strong >= 2 && !/\b(?:return|typedef)\b/.test(text) && !/^\s*(?:int|void|static|struct|enum)\b[\s\S]*;\s*$/m.test(text)) {
            return true;
        }
        return false;
    }

    function isShell(text) {
        if (/^\s*@echo\s+off\b/im.test(text) || (/^\s*setlocal\b/im.test(text) && /%[A-Za-z_]\w*%/.test(text))) {
            return false;
        }
        var lines = text.split(/\r?\n/);
        var nonComment = lines.filter(function (l) {
            var t = l.trim();
            return t !== "" && t.charAt(0) !== "#";
        });
        if (!nonComment.length) {
            return false;
        }
        // assignment-only snippets without shell syntax are ambiguous
        var assignments = 0;
        var commands = 0;
        for (var i = 0; i < nonComment.length; i++) {
            var l = nonComment[i];
            if (/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s"'`]*)\s*$/.test(l)) {
                assignments++;
            }
            if (/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=\$\(/.test(l) || /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*="[^"]*\$[({]/.test(l)) {
                commands++;
            }
        }
        // prompt lines ("user@host:~$ cmd", "(gdb) cmd") and the commands typed after them
        var promptLines = 0;
        var promptCmds = 0;
        for (var p = 0; p < nonComment.length; p++) {
            var pl = nonComment[p].trim();
            if (/^\(gdb\)\s*\S/.test(pl)) {
                promptLines++;
                promptCmds++;
            } else if (/^[\w.-]+@[\w.-]+(?::[^\s$#]*)?\s?[$#]\s*\S/.test(pl)) {
                promptLines++;
                if (!/^[\w.-]+@[\w.-]+(?::[^\s$#]*)?\s?[$#]\s*$/.test(pl)) {
                    promptCmds++;
                }
            }
        }
        // a "$ cmd" transcript is a shell session when several commands are typed,
        // or when a single "$ make/gcc/ld/..." line is followed by build output
        // ("$ make ...\nmake: *** ..."); a lone "$ ls -la" + directory listing stays tool text
        var dollarPrompts = 0;
        var dollarBuild = 0;
        for (var q = 0; q < nonComment.length; q++) {
            var dl = nonComment[q].trim();
            if (/^\$\s+\S/.test(dl)) {
                dollarPrompts++;
                if (/^\$\s+(?:[A-Za-z_]\w*=\S*\s+)*(?:make|gcc|g\+\+|cc|clang|ld|cmake|ninja|arm-none-eabi-\S+|qemu-\S+|openocd|st-flash|(?:sh|bash)\b|\.\/)\S*/.test(dl)) {
                    dollarBuild++;
                }
            }
        }
        if (dollarPrompts >= 2 || dollarBuild >= 1 || ((promptCmds >= 1 || promptLines >= 2) && (promptCmds >= 2 || !/\b(?:int|void|char|static|struct|return|printf)\b/.test(text)))) {
            return true;
        }
        // gdb command scripts: "set remote hardware-breakpoint-limit 6" / "target remote localhost:3333" / "pi current_arch.xxx = ..."
        if (countOf(text, /^\s*(?:set\s+[a-z][\w-]+\s+\S|target\s+(?:remote|extended-remote)\s+\S|pi\s+[a-z_]\w*\.\w+|continue\b|monitor\s+\w+)/gm) >= 2 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (/^\s*target\s+remote\s+\S+\s*$/.test(text) && nonComment.length === 1) {
            return true;
        }
        var cmdLines = 0;
        for (var j = 0; j < nonComment.length; j++) {
            // "<placeholder>" arguments are normalised so the command word is still seen
            var t = nonComment[j].trim().replace(/<[^<>\s]+>/g, "X");
            if (RE_SHELL_LINE_CMD.test(t) && !/[;{}]\s*$/m.test(t)) {
                cmdLines++;
            }
        }
        var shellOps = countOf(text, /\|\s*(?:cut|grep|sed|awk|tee|sort|uniq|xargs|head|tail|tr|xxd|wc)\b|\$\([^)]+\)|\$\{[^}]+\}|\b(?:then|fi|done|esac)\b|&&|\|\|/g);
        var pipeRedirect = /\|\s*\S|>\s*[\w./-]+|>>\s*[\w./-]+/.test(text);
        var foreignSyntax = /[;{}]\s*$/m.test(text) && /\b(?:int|void|typedef|struct|return)\b/.test(text);
        if (foreignSyntax) {
            return false;
        }
        if (/^\s*#\s*(?:include|define|ifdef|ifndef|pragma)\b/m.test(text)) {
            return false;
        }
        // well-known single commands: "<tool> <args>" or "<tool> arg1 && arg2"
        var firstLine = nonComment[0].trim();
        if (/^\$\s+\S/.test(firstLine) || /^npm (?:ERR!|error\b|warn\b)/.test(firstLine) || /^yarn (?:error\b|warning\b)/.test(firstLine) || /^pnpm ERR_/.test(firstLine)) {
            return false;
        }
        if (/^(?:sudo\s+)?(?:apt(?:-get)?|yum|dnf|brew|gem|pip3?|npm|yarn|pnpm|go\s+(?:install|build|run|get)|ruby|gcc|g\+\+|cc|clang|arm-none-eabi-\w+|aarch64-[\w-]+|arm-[\w-]+|openocd|st-flash|xcode-select|ninja|make|cmake|ceedling|git\s+(?:clone|pull|push|fetch|checkout|commit|status|log|diff)|mkdir|cd|ls|cp|mv|rm|chmod|touch|tar|gzip|zip|unzip|curl|wget|python3?|pip3?|JLinkGDBServer|srec_cat(?:\.exe)?|imgtool\.py|trice)\s+\S/.test(firstLine) && nonComment.length === 1 && !/[;{}]\s*$/.test(firstLine) && !/^\S+ (?:ERR!|error|warn)\b/i.test(firstLine)) {
            return true;
        }
        // a one-line command introduced by a short build banner ("Building target\ngcc -o target target.c")
        if (cmdLines >= 1 && nonComment.length === 2 && /^[A-Z][\w ]{3,40}$/.test(firstLine)) {
            return true;
        }
        if (commands >= 1 && (pipeRedirect || shellOps >= 1 || cmdLines >= 1)) {
            return true;
        }
        if (nonComment.length <= 2 && /^\s*(?:arm-none-eabi-|xtensa-[\w-]+-elf-|riscv\d*-[\w-]+-elf-|aarch64-[\w-]+-|arm-[\w-]+-|gcc|g\+\+|cc|clang|ruby|openocd|st-flash|JLinkGDBServer|srec_cat\.exe|cp|xcopy|copy)\s/.test(text.replace(/<[^<>\s]+>/g, "X"))) {
            return true;
        }
        if (cmdLines >= 2) {
            return true;
        }
        // a short transcript of two or three command lines
        if (cmdLines >= 1 && nonComment.length >= 2 && nonComment.length <= 3 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // one command line with a pipeline ("env | grep VAR", "ps aux | grep X")
        if (cmdLines >= 1 && nonComment.length === 1 && pipeRedirect) {
            return true;
        }
        if (cmdLines >= 1 && assignments >= 1) {
            return true;
        }
        if (cmdLines >= 1 && /^\s*#/.test(lines[0]) && !/[;{}]/.test(text)) {
            return true;
        }
        if (assignments >= 2 && /\$\{?[A-Za-z_]/.test(text)) {
            return true;
        }
        if (cmdLines >= 1 && /\$\(|\$\{|\$\d/.test(text)) {
            return true;
        }
        // multi-line command with backslash continuations:
        //   "cpptesttrace \\\n--cpptesttraceProjectName=project \\\n./build.sh"
        if (nonComment.length >= 2) {
            var cont = nonComment.map(function (l) { return l.trim(); });
            if (/^[A-Za-z_][\w.-]*\s*\\$/.test(cont[0])) {
                var contRest = cont.slice(1);
                if (contRest.every(function (x) { return x === "\\" || /^-/.test(x) || /^[A-Za-z_][\w.-]*\s*=/.test(x) || /^\S+\s*\\?$/.test(x); }) && contRest.filter(function (x) { return /^-{1,2}[A-Za-z]/.test(x); }).length >= 1) {
                    return true;
                }
            }
        }
        // a single command given by absolute path: "/sbin/sysctl -p"
        if (nonComment.length === 1 && /^(?:sudo\s+)?\/(?:usr\/)?(?:s?bin|lib|lib64|opt)\/[\w.\/-]+\s+\S/.test(firstLine) && !/[;{}]\s*$/.test(firstLine)) {
            return true;
        }
        // radare2 one-liner: "r2 -n -a arm -b 16 -m 0x08000000 startup.bin"
        if (nonComment.length === 1 && /^(?:sudo\s+)?(?:r2|radare2)\s+-/.test(firstLine)) {
            return true;
        }
        // shell test expression: "test -a 1"
        if (nonComment.length === 1 && /^test\s+-[a-z]+\s+\S/.test(firstLine)) {
            return true;
        }
        // a single well-known one-line command without flags-specific path noise
        if (nonComment.length === 1 && /^\s*(?:sudo\s+)?(?:apt(?:-get)?\s+(?:install|update|upgrade|remove|purge)|yum\s+install|pip3?\s+install|npm\s+(?:install|run|i)\b|gem\s+install|go\s+install|make(?:\s+[\w.=-]+)*|ninja(?:\s+-j\d+)?|cmake\s+(?:-G\s+"[^"]+"|--build\s+\S|--version|-D\S+\s+\S+|\.\.)\S*|xcode-select\s+--install|lsof\s+-p\s+\S+|st-flash\s+\S+|openocd\s+[–-]\w+|nproc|ulimit\s+-s(?:\s+\d+)?|gdb(?:\s+\S+)?|(?:sudo\s+)?(?:sh|bash)\s+\S+\.sh|(?:\.\/|\.\\)[\w.\/-]+)\s*$/.test(text)) {
            return true;
        }
        return false;
    }

    function isYaml(text) {
        var lines = text.split(/\r?\n/);
        if (lines.length < 2 || lines.length > MAX_YAML_LINES) {
            return false;
        }
        var keys = 0;
        var seq = 0;
        var other = 0;
        for (var i = 0; i < lines.length; i++) {
            var l = lines[i];
            var t = l.trim();
            if (t === "" || t.charAt(0) === "#") {
                continue;
            }
            if (/^[A-Za-z_][\w.-]*:(?:\s|$)/.test(t)) {
                keys++;
            } else if (/^-\s+\S/.test(t) || t === "-") {
                seq++;
            } else if (/^\s+[\w.-]+:\s/.test(l)) {
                keys++;
            } else if (/^\s*-\s+[\w.-]+:\s/.test(l) || /^\s*-\s+/.test(l)) {
                seq++;
            } else {
                other++;
            }
        }
        if (other > 0 || keys < 1) {
            return false;
        }
        if (keys + seq < 2) {
            return false;
        }
        // "C:/path" or "key: value;" style is not YAML
        if (/:\/|;\s*$/.test(text)) {
            return false;
        }
        return true;
    }

    // Makefile: rules with recipes that are NOT tab-indented (space or
    // single-char indented recipes are common in pasted snippets), "$(...)"
    // variables and functions, and GNU make conditionals / directives.
    var RE_MAKE_TARGET = /^([A-Za-z0-9_.%/$()-]+(?:\s+[A-Za-z0-9_.%/$()-]+)*)\s*:(?![:=])\s*([^\n#]*)$/;
    var RE_MAKE_ASSIGN_LINE = /^(?:export\s+|override\s+)?([A-Za-z_][\w.-]*)\s*(\+=|::=|:=|\?=|!=|=)\s*(\S.*)?$/;
    var RE_MAKE_VAR_NAME = /^(?:CFLAGS|CXXFLAGS|LDFLAGS|ASFLAGS|CPPFLAGS|CC|CXX|LD|AR|AS|OBJCOPY|OBJDUMP|SIZE|RM|MAKE|SHELL|SRCS?|OBJS?|HDRS?|DEPS|TARGET|OUT|BIN|PREFIX|BUILD_DIR|MCU|LDSCRIPT|LIBS|LIBDIR|CFILES|PROJECT_SRC_DIR|EXCLUDE_\w+|UNITTEST_\w+|APP_\w+|\w+_(?:FILES|DIR|FLAGS|CFLAGS|LDFLAGS|SRCS?|OBJS?|HDRS?))$/;
    var RE_MAKE_RECIPE = /^(?:@|-|\+)?(?:\$\(|\$\{|\$[@<^?*]|rm|del|echo|cp|mv|mkdir|rmdir|gcc|cc|clang|ar|ranlib|ld|as|objcopy|objdump|strip|make|cmake|ninja|touch|cat|cd|install|sh|bash|python3?|perl|sed|awk|grep|find|tar|gzip|ln|true|printf|test|\[)\b/;
    var RE_MAKE_STRONG_DIRECTIVE = /^\s*(?:\.PHONY|\.SUFFIXES|\.DEFAULT|vpath|ifeq|ifneq|ifdef|ifndef)\b/m;
    var RE_MAKE_FUNCS = /\$\((?:foreach|filter-out|filter|wildcard|patsubst|subst|addprefix|addsuffix|dir|notdir|basename|suffix|firstword|lastword|word|words|shell|call|eval|info|warning|error|origin|findstring|if|or|and|strip|realpath|abspath|sort|value|join|wordlist|guile|file)\b/g;

    function isMakefileVars(text, lines) {
        // Windows batch (setlocal / %VAR%) is not make
        if (/^\s*@?echo\s+off\b/im.test(text) || /^\s*setlocal\b/im.test(text)) {
            return false;
        }
        // a recipe-looking line must not be C / JS / shell control flow
        function recipeOk(line) {
            var r = trim(line);
            return r !== "" && !/^#/.test(r) && !/^(?:\{|\}|if\b|else\b|for\b|while\b|return\b|switch\b|case\b|break\b|continue\b)/.test(r) && !/[;{}]\s*$/.test(r);
        }
        if (countOf(text, RE_MAKE_FUNCS) >= 1) {
            return true;
        }
        if (RE_MAKE_STRONG_DIRECTIVE.test(text)) {
            return true;
        }
        // (the following one-line forms only apply to short, purely make-shaped blocks:
        // no shell prompts/heredocs, no "=== Banner ===" logs, no commands with shell operators)
        var plainBlock = !/^\s*(?:===+|---+)\s|^\s*\[\w+\]\s|@[\w.-]+:\S+\$|\|\s*(?:awk|sed|grep|sort|uniq|cut|tr|head|tail|wc|tee|xargs)\b|&&|;;|\b(?:then|fi|done|esac)\b/m.test(text);
        // variable-target rule with a make assignment:
        //   "jar_file = parser.jar\n$(jar_file): $(class_files)"
        if (plainBlock && /^\$\([A-Za-z_][\w.-]*\)\s*:\s*\S/m.test(text) && /^[A-Za-z_][\w.-]*\s*[:?+]?=\s*\S/m.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // "objects = fun1.o fun2.o main.o"  /  "OBJS := a.o b.o"  (whole line is the assignment)
        if (plainBlock && /^\s*(?:export\s+)?[A-Za-z_]\w*\s*(?::=|\+=|\?=|=)\s*(?:[\w./%-]+\.(?:o|obj|a|so)[ \t]*)+$/m.test(text) && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // "fun1 : fun1.o fun2.o main.o"  (whole line is target + .o dependencies; single-space "a: b" prose is excluded by the .o requirement)
        if (plainBlock && countOf(text, /^[A-Za-z_][\w./%-]*[ \t]*:[ \t]*(?:[\w./%-]+\.(?:o|obj|a|so)[ \t]*)+$/gm) >= 1 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        // one-line rule with the recipe on the same line: "clean: rm edit $(objects)"  /  "target : dependency <TAB>command"
        if (plainBlock && /^[A-Za-z_][\w./%-]*\s*:\s*(?:rm|rmdir|del|echo|cp|mv|mkdir|cc|gcc|clang|make|cd|touch|cat|install|true|@\S|\$\(|\$\{)[^\n;{}]*$/m.test(text)) {
            return true;
        }
        if (plainBlock && /^[A-Za-z_][\w./%-]*\s*:\s*\S[\w./%-]*(?:\s+\S+)*\s+<TAB>\S/m.test(text)) {
            return true;
        }
        // "target: deps" followed by indented recipes (tab, spaces or one space)
        var plainRecipe = false;
        var dollarRecipe = false;
        for (var i = 0; i < lines.length; i++) {
            if (/^\s/.test(lines[i])) {
                continue;
            }
            var m = RE_MAKE_TARGET.exec(lines[i]);
            if (!m) {
                continue;
            }
            var target = m[1];
            var deps = trim(m[2]);
            var depLike = /\.(?:o|c|h|cpp|s|S)\b|%/.test(deps) || /%|\.o$/.test(target);
            for (var j = i + 1; j < lines.length; j++) {
                if (/^\s*$/.test(lines[j]) || /^\s*#/.test(lines[j])) {
                    continue; // blank lines and comments may sit between target and recipe
                }
                if (!/^\s+\S/.test(lines[j])) {
                    break; // next top-level line ends the rule's recipe block
                }
                if (!recipeOk(lines[j])) {
                    continue;
                }
                var recipe = trim(lines[j]);
                if (/\$[@<^?*]/.test(recipe) || /\$[({][A-Za-z_][\w.-]*[)}]/.test(recipe)) {
                    dollarRecipe = true;
                } else if (RE_MAKE_RECIPE.test(recipe) && (depLike || /^(?:clean|all|install|test|distclean|run|debug|release)$/.test(target))) {
                    plainRecipe = true;
                }
            }
        }
        if (dollarRecipe || plainRecipe) {
            return true;
        }
        // assignments: += := ?= are make syntax; a block of "name = value"
        // lines that reference other $(vars) or mix known make variable names
        // (CFLAGS, LDFLAGS, SRCS ...) is make as well
        var simpleRefs = countOf(text, /\$[({][A-Za-z_][\w.-]*[)}]/g);
        var makeOps = 0;
        var knownVar = 0;
        var assignLines = 0;
        for (var k = 0; k < lines.length; k++) {
            var am = RE_MAKE_ASSIGN_LINE.exec(lines[k]);
            if (!am) {
                continue;
            }
            // "d_ptr += tocopy;" / "w_ptr = btw;" are C statements, not make assignments
            if (/;[ \t]*(?:\/\/.*|\/\*.*)?$/.test(trim(am[3] || "")) || /->/.test(lines[k])) {
                continue;
            }
            assignLines++;
            if (am[2] !== "=") {
                makeOps++;
            }
            if (RE_MAKE_VAR_NAME.test(am[1]) && am[2] !== "=") {
                knownVar++;
            }
        }
        if (makeOps >= 1 && assignLines >= 2) {
            return true;
        }
        if (knownVar >= 1 && varRefsTotal(text) >= 1 && !/[;{}]\s*$/m.test(text)) {
            return true;
        }
        if (simpleRefs >= 1 && assignLines >= 2 && !/[;{}]\s*$/m.test(text) && !/^\s*(?:export\s+)?\w+=\$\([a-z]+\s/m.test(text)) {
            return true;
        }
        return false;
    }

    function varRefsTotal(text) {
        return countOf(text, /\$[({][A-Za-z_][\w.-]*[)}]|\$[@<^?*+]/g);
    }

    /* ------------------------------------------------------------------ */
    /* Rule layer                                                          */
    /* ------------------------------------------------------------------ */

    function byRules(text, hljs) {
        var trimmed = trim(text);
        if (!trimmed) {
            // nothing to infer from: leave the block untouched
            return result("", "empty");
        }
        var lines = trimmed.split(/\r?\n/);
        var first = lines[0].trim();

        // JSON document (valid and looks like structured data)
        if ((trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") && trimmed.length <= 400000) {
            if (/"[\w@$#.-]+"\s*:/.test(trimmed) || /^\s*\[\s*(?:\{|\[|"|-?\d)/.test(trimmed)) {
                try {
                    JSON.parse(trimmed);
                    return result("json", "json");
                } catch (e) {
                    // not JSON
                }
            }
        }

        // Mermaid
        if (/^(?:graph|flowchart)\s+(?:TD|TB|LR|RL|BT)\b|^sequenceDiagram\b|^classDiagram\b|^stateDiagram(?:-v2)?\b|^erDiagram\b|^gantt\b|^journey\b|^mindmap\b|^pie\b|^gitGraph\b|^C4Context\b/.test(first)) {
            return result("mermaid", "mermaid");
        }

        // Diff
        if (RE_DIFF_HEAD.test(trimmed) && /^\+\+\+ |^@@ /m.test(trimmed)) {
            return result("diff", "diff");
        }

        // Tool output first: gcc/ld diagnostics can contain C fragments
        if (RE_OBJDUMP.test(trimmed)) {
            return result("plaintext", "objdump");
        }
        if ((RE_ERROR.test(first) || RE_LD_ERROR.test(first) || RE_NOTE_QUOTE.test(first) || RE_WARNING.test(first)) && !/[;{}]\s*$/m.test(trimmed)) {
            return result("plaintext", "diagnostic");
        }
        if (RE_ASM_SRC_LINE.test(first) && !/[;{}]/.test(trimmed)) {
            return result("plaintext", "diagnostic");
        }
        // gcc transcript: "main.c: In function ‘main’:\nmain.c:11:9: warning: ...\n   p = testFun();\n   ^"
        if (/^\S+:\s+In (?:function|member function|constructor|destructor|lambda function)\b/.test(first) && /^\S+:\d+(?::\d+)?:\s*(?:warning|error|note):/m.test(trimmed)) {
            return result("plaintext", "diagnostic");
        }

        // XML / HTML
        if (/^<\?xml\b/i.test(trimmed)) {
            return result("xml", "xml");
        }
        if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
            return result("html", "html");
        }

        // LaTeX
        if (RE_LATEX.test(trimmed)) {
            return result("latex", "latex");
        }

        // ARM / x86 assembly
        var asm = isAsm(trimmed, lines);
        if (asm) {
            return result(asm, "asm");
        }

        // Linker script
        if (isLinkerScript(trimmed)) {
            return result("plaintext", "linker-script");
        }
        // IAR ILINK configuration fragments: "place at address mem: 0x29000 { readonly section .x };"
        if (/^\s*place\s+at\s+address\s+(?:mem|rom)\s*:/mi.test(trimmed) || /^\s*define\s+(?:symbol|block|region|memory)\b[^\n]*\{/m.test(trimmed) && /\b(?:readonly|readwrite|zeroinit)\s+section\b/.test(trimmed)) {
            return result("plaintext", "linker-script");
        }
        // one-line linker command or bare "ASSERT(...)" with Chinese placeholder
        if (/^\s*(?:PROVIDE(?:_HIDDEN)?|ASSERT|KEEP)\s*\(/.test(first) && !/[;{}]/m.test(trimmed)) {
            return result("plaintext", "linker-script");
        }
        if (/^\.\w+\s*:\s*\{|\}\s*>\s*[A-Z]\w*(?:\s+AT>\s*[A-Z]\w*)?\s*$|^\s*\.\w+\s+0x[0-9a-f]+\s+0x[0-9a-f]+/mi.test(trimmed) && !/[;]\s*$/m.test(trimmed)) {
            return result("plaintext", "linker-script");
        }

        // CMake
        if (RE_CMAKE_STRONG.test(trimmed) || (RE_CMAKE_WEAK_SAFE.test(trimmed) && RE_CMAKE_BLOCK.test(trimmed))) {
            return result("cmake", "cmake");
        }
        // inline CMake statements: if(NOT X)message(FATAL_ERROR "...") \n endif()
        if (RE_CMAKE_INLINE.test(trimmed) && /^\s*endif\s*\(\s*\)\s*$/m.test(trimmed)) {
            return result("cmake", "cmake");
        }
        if (RE_CMAKE_SYSTEM_VAR.test(trimmed) && /^\s*(?:if|elseif|foreach|set|message|list|string)\s*\(/m.test(trimmed) && /^\s*endif\s*\(/m.test(trimmed)) {
            return result("cmake", "cmake");
        }

        // XDC / SDC timing & pin constraints and Tcl scripts → tcl
        if (RE_FPGA_CONSTRAINT.test(trimmed) || (RE_TCL_BRACKET.test(trimmed) && countOf(trimmed, RE_QPROPERTY) >= 2) || (countOf(trimmed, RE_TCL_LINE) >= 3 && RE_TCL_BRACKET.test(trimmed))) {
            return result("tcl", "tcl");
        }

        // ARM scatter-loading description (armlink): "LR_IROM1 0x08000000 0x00010000 { ... }"
        if (/^\s*LR_[A-Z]\w*\s+0x[0-9a-fA-F]+\s+0x[0-9a-fA-F]+\s*(?:;[^\n]*)?\s*\{/m.test(trimmed) || (/^\s*(?:LR|ER)_[A-Z]\w*\s+0x[0-9a-fA-F]+\s+0x[0-9a-fA-F]+/m.test(trimmed) && /\b(?:RESET|ANY|RW_IRAM|RO|RW|ZI)\b/i.test(trimmed) && !/;[ \t]*$/m.test(trimmed))) {
            return result("plaintext", "scatter");
        }

        // Dockerfile
        if (/^FROM\s+\S+/m.test(trimmed) && /^(?:RUN|COPY|CMD|ENTRYPOINT|WORKDIR|ENV|ADD|EXPOSE|ARG|VOLUME)\s+/m.test(trimmed)) {
            return result("dockerfile", "dockerfile");
        }

        // Makefile
        if (RE_MAKE_ASSIGN.test(trimmed) && /^[\w./%-]+\s*:\s*[^\n]*$/m.test(trimmed) && /^\t\S/m.test(trimmed)) {
            return result("makefile", "makefile");
        }
        if (/^(?:[A-Z][A-Z0-9_]*FLAGS|CC|CXX|LD|AR)\s*\+=\s*\S/m.test(trimmed) && lines.length <= 2 && !/\$[({]/.test(trimmed)) {
            return result("makefile", "makefile");
        }
        if (isMakefileVars(trimmed, lines)) {
            return result("makefile", "makefile");
        }

        // Shell
        if (isShell(trimmed)) {
            return result("bash", "shell");
        }

        // TOML: a [table] header plus = assignments whose values are TOML
        // shaped (quoted, boolean, number, array or inline table) — plain
        // "key = value" config files stay INI.
        if (/^\s*\[+\s*[\w.-]+\s*\]+\s*$/m.test(trimmed) && !/;\s*$/m.test(trimmed)) {
            var tomlStrong = 0;
            var tomlPlain = 0;
            var otherValues = 0;
            for (var li = 0; li < lines.length; li++) {
                var kv = /^\s*([\w-]+)\s*=\s*(.*)$/.exec(lines[li]);
                if (!kv) {
                    continue;
                }
                var v = trim(kv[2]);
                if (v === "") {
                    continue;
                }
                if (/^(?:"[^"]*"|'[^']*'|true|false|\[[^\]]*\]|\{[^}]*\})$/.test(v)) {
                    tomlStrong++;
                } else if (/^\d+(?:\.\d+)?$/.test(v)) {
                    tomlPlain++;
                } else {
                    otherValues++;
                }
            }
            // INI files mostly hold bare strings or numbers; TOML shows quoted
            // values, booleans, arrays or inline tables (or [[array-of-tables]]).
            if (tomlStrong >= 1 && otherValues === 0) {
                return result("toml", "toml");
            }
            if (tomlPlain >= 1 && otherValues === 0 && /^\s*\[\[\s*[\w.-]+\s*\]\]\s*$/m.test(trimmed)) {
                return result("toml", "toml");
            }
        }

        // YAML
        if (isYaml(trimmed)) {
            return result("yaml", "yaml");
        }

        // INI / properties: dotted or slashed keys and "=" values, optionally with "#" comments.
        //   "net.ipv4.ip_forward = 1"  /  "Network/address=dhcp"  /  "# 指定端口号\ndtp.port=8443"
        var iniKv = /^[A-Za-z_][\w-]*(?:[.\/][\w-]+)+\s*=(?!=|>)\s*\S[^\n]*$/;
        var iniCode = lines.map(function (l) { return l.trim(); }).filter(function (l) { return l !== "" && l.charAt(0) !== "#"; });
        if (iniCode.length >= 1 && iniCode.every(function (l) { return iniKv.test(l); }) && !/[;{}()]/.test(iniCode.join("\n"))) {
            if (!/[\u4e00-\u9fff]/.test(trimmed) || /^#.*[\u4e00-\u9fff]/m.test(trimmed)) {
                return result("ini", "ini");
            }
        }

        // Ruby: CMock configuration and hash-rocket / symbol fragments
        if (/^[a-z_]\w*\s*=\s*C[Mm]ock\.new\s*\([^\n]*\)\s*$/.test(trimmed)) {
            return result("ruby", "ruby");
        }
        // hash-rocket option hash: "{ :attributes => [...], :when_ptr: :compare }"
        if (/^\{\s*:[a-z_]\w*\s*=>[^\n]*:[a-z_]\w*\s*(?:=>|:)\s*[^\n]*\}$/.test(trimmed)) {
            return result("ruby", "ruby");
        }
        if (!/[;{}]/.test(trimmed)) {
            var rubyLines = lines.filter(function (l) { return l.trim() !== ""; });
            var rubySym = /^\s*:[a-z_]\w*:(?:\s+\S.*)?$/;
            var rubyItem = /^\s*-\s+\S+\s*$/;
            if (rubyLines.length >= 2 && rubyLines.filter(function (l) { return rubySym.test(l); }).length >= 2 && rubyLines.every(function (l) { return rubySym.test(l) || rubyItem.test(l); })) {
                return result("ruby", "ruby");
            }
            if (rubyLines.every(function (l) { return /^\s*[a-z_]\w*\[\s*:[a-z_]\w*\s*\]\s*=\s*(?:'[^'\n]*'|"[^"\n]*"|\[[^\]\n]*\]|-?\d+|true|false|nil)\s*$/.test(l); })) {
                return result("ruby", "ruby");
            }
        }

        // Lua calls annotated with "--" comments: m_init("DETPULSE")  --进入D1测量脉冲模式
        var luaLines = lines.filter(function (l) { return l.trim() !== ""; });
        if (luaLines.length >= 2 && luaLines.every(function (l) { return /^\s*(?:[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*=\s*)?[A-Za-z_]\w*\s*\([^)\n]*\)\s+--(?!>)[^\n]*$/.test(l); }) && !/[;{}]/.test(trimmed)) {
            return result("lua", "lua");
        }

        // Clearly not source code at all
        if (looksLikeToolText(trimmed)) {
            return result("plaintext", "text");
        }
        if (looksLikeListing(trimmed)) {
            return result("plaintext", "listing");
        }

        return null;
    }

    /* ------------------------------------------------------------------ */
    /* Scoring layer                                                       */
    /* ------------------------------------------------------------------ */

    // Each candidate is only eligible when at least one of its distinctive
    // constructs is present, so look-alike languages cannot steal a block.
    var GUARDS = [
        {lang: "cpp", patterns: [
            /std::/, /#include\s*<\s*(?:iostream|vector|string|map|set|unordered_map|unordered_set|memory|algorithm|thread|mutex|functional|array|optional|variant|utility|cstdio|cstdint|cstring|sstream|fstream|iomanip|bitset|tuple|chrono|atomic|future|regex|queue|stack|deque|list|numeric|iterator|type_traits|cmath|cstdlib|cassert|limits|new)\s*>/,
            /\btemplate\s*</, /\bnamespace\s+\w+\s*\{/, /\bc(?:out|in|err)\b\s*<<|\bc(?:out|in|err)\b\s*;/, /\b(?:public|private|protected)\s*:/,
            /\bclass\s+\w+[^;{}]*\{/, /\bvirtual\s+[\w:*&<>\s]+\s*\(/, /\bnullptr\b/, /\bconstexpr\b/, /\bnoexcept\b/, /\busing\s+namespace\b/, /\bstd\s*;/, /^\s*(?:[\w:*&<>]+\s+)*~?(?:[A-Za-z_]\w*::)*~[A-Za-z_]\w*\s*\(\s*\)\s*(?:\{|;)/m, /\boperator\s*(?:new|delete|==|!=|\(\)|\[\]|->|<<|>>)/,
            /^\s*new\s*\(\s*[A-Za-z_]\w*\s*\)\s*[A-Za-z_]/m
        ]},
        {lang: "csharp", patterns: [
            /^\s*using\s+System\b/m, /\bConsole\.Write/, /\bnamespace\s+[\w.]+\s*\{/, /\bstatic\s+void\s+Main\s*\(/, /\bstring\s*\[\s*\]\s+args\b/,
            /\{\s*get;\s*(?:set|init);\s*\}/, /\bforeach\s*\(\s*(?:var|string|int)\b/, /\bpublic\s+(?:sealed\s+)?class\s+\w+\s*:/
        ]},
        {lang: "java", patterns: [
            /\bpublic\s+(?:final\s+)?class\s+\w+/, /\bSystem\.out\.print/, /^\s*import\s+java\./m, /^\s*package\s+[\w.]+\s*;/m,
            /@Override\b/, /\bpublic\s+static\s+void\s+main\s*\(/, /\bString\s*\[\s*\]/, /\bnew\s+(?:ArrayList|HashMap|StringBuilder|String)\s*\(/, /\bthrows\s+\w+/
        ]},
        {lang: "kotlin", patterns: [
            /^\s*fun\s+\w+\s*\(/m, /^\s*(?:val|var)\s+\w+\s*(?::\s*[\w<>?]+)?\s*=/m, /\bdata\s+class\b/, /\bcompanion\s+object\b/, /\blateinit\b/, /\bwhen\s*\([^)]*\)\s*\{/
        ]},
        {lang: "scala", patterns: [
            /^\s*object\s+\w+\s*(?:extends[^{]*)?\{/m, /^\s*trait\s+\w+/m, /\bcase\s+class\b/, /\bdef\s+\w+\s*(?:\[[^\]]*\])?\s*\([^)]*\)\s*:\s*[\w\[\]]+\s*=/, /\bimplicit\b/
        ]},
        {lang: "go", patterns: [
            /^\s*package\s+\w+\s*$/m, /^\s*func\s+(?:\([^)]*\)\s*)?\w+\s*\(/m, /\bimport\s+(?:"|\()/,
            /^\s*(?:if\s+|for\s+|switch\s+)?[a-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*:=\s*(?!\$)/m,
            /\bfmt\.\w+/, /\bdefer\s/, /\bgo\s+func\b/, /\bchan\s+\w+/, /`json:"/
        ]},
        {lang: "rust", patterns: [
            /^\s*(?:pub\s+)?(?:async\s+)?fn\s+\w+\s*[<(]/m, /\blet\s+mut\s+\w+/, /\bprintln!\s*\(/, /^\s*use\s+std::/m, /\bimpl\s+\w+/, /#\[derive\b/,
            /\bVec</, /\b&str\b/, /\bString::/, /\bResult</, /\bOption</, /\.unwrap\(\)/, /\bmatch\s+[\w.]+\s*\{[\s\S]*=>/
        ]},
        {lang: "python", patterns: [
            /^\s*(?:async\s+)?def\s+\w+\s*\([^)]*\)\s*(?:->\s*[^:]+)?:\s*$/m, /^\s*(?:import\s+[\w.]+(?:\s+as\s+\w+)?\s*$|from\s+[\w.]+\s+import\s+)/m,
            /^\s*elif\b[^;{}]*:\s*$/m, /^\s*(?:if|for|while|with|try|except|class)\b[^;{}]*:\s*$/m, /\bif\s+__name__\s*==/, /\bself\.\w+/, /\bprint\s*\(/, /\blambda\s/
        ]},
        {lang: "typescript", patterns: [
            /:\s*(?:string|number|boolean|any|void|unknown|never|object|bigint|symbol)\b[;\s,)\]}|=]/, /\binterface\s+\w+\s*(?:<[^>]*>)?\s*(?:extends[^{]*)?\{/,
            /^\s*(?:export\s+)?type\s+\w+(?:<[^>]*>)?\s*=/m, /\bimplements\s+\w+/, /\breadonly\s+\w+/, /\benum\s+\w+\s*\{/, /\bas\s+(?:const|string|number|any|unknown)\b/
        ]},
        {lang: "javascript", patterns: [
            /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=[^=>]/, /\bfunction\s+\w*\s*\(/, /(?:^|[^=!<>])=>(?!>)/m, /\bconsole\.\w+/, /\brequire\s*\(/, /\bmodule\.exports\b/,
            /^\s*(?:export\s+(?:default|const|function)|import\s+.+\s+from\s+["'])/m, /(?:^|[^=!])===|!==(?:[^=]|$)/m, /\bdocument\.\w+/, /\bwindow\.\w+/, /\.then\s*\(/, /\bnew\s+Promise\s*\(/, /\bJSON\.\w+/
        ]},
        {lang: "php", patterns: [/<\?php/, /\$\w+\s*->\s*\w+/, /\becho\s+["']/]},
        {lang: "ruby", patterns: [
            /^\s*def\s+[\w.?!]+(?:\s*\([^)]*\))?\s*$/m, /^\s*end\s*$/m, /\bputs\s+/, /\brequire\s+['"]/, /\bdo\s*\|[^|]+\|/, /\battr_(?:accessor|reader|writer)\b/, /^\s*require_relative\b/m
        ]},
        {lang: "swift", patterns: [
            /^\s*import\s+(?:UIKit|Foundation|SwiftUI|Combine)\b/m, /\bguard\s+let\b/, /\bif\s+let\b/, /^\s*(?:@objc\s+)?func\s+\w+\s*\([^)]*\)\s*(?:->\s*\w+\s*)?\{/m,
            /\bstruct\s+\w+\s*:\s*\w+/, /\bextension\s+\w+/, /\bprotocol\s+\w+\s*\{/
        ]},
        {lang: "dart", patterns: [
            /^\s*import\s+['"]package:/m, /\bvoid\s+main\s*\(\s*\)/, /\bStatelessWidget\b/, /\bStatefulWidget\b/, /\bWidget\s+build\s*\(/, /\bFuture</, /@override\b/, /\bBuildContext\b/
        ]},
        {lang: "lua", patterns: [
            /^\s*local\s+\w+\s*=/m, /^\s*function\s+[\w.:]*\s*\(/m, /\bthen\s*$/m, /\bnil\b/, /^\s*end\s*$/m, /--\[\[/
        ]},
        {lang: "perl", patterns: [
            /\bmy\s+[$@%]\w+/, /=~\s*(?:\/|s\/|tr\/)/, /^\s*use\s+(?:strict|warnings)\s*;/m, /^\s*sub\s+\w+\s*\{/m, /\bprint\s+["']/
        ]},
        {lang: "r", patterns: [/<-/, /^\s*library\s*\(/m, /\bdata\.frame\s*\(/, /\bfunction\s*\(\s*\w*[^)]*\)\s*\{/]},
        {lang: "bash", patterns: [
            /^\s*(?:export\s+)?[A-Za-z_]\w*=\S+\s*$/m, /\$\{?\w+\}?/, /\b(?:if|while)\s+\[\[?/, /^\s*(?:fi|done|esac)\s*$/m, /\becho\s+["'$-]/, /\|\s*[a-z]+/
        ]},
        {lang: "powershell", patterns: [
            /\b(?:Get|Set|New|Remove|Write|Invoke|Start|Stop|Test|Import|Export)-[A-Z]\w+/, /\$env:/, /\[Parameter\b/, /^\s*param\s*\(/m, /\$_\b/, /\bWrite-Host\b/
        ]},
        {lang: "dos", patterns: [/^\s*@echo\s+off\b/im, /^\s*@?rem\s+/im, /%[A-Za-z_]\w*%/, /^\s*setlocal\b/im, /\bif\s+exist\b/i]},
        {lang: "sql", patterns: [
            /^\s*(?:SELECT\b[\s\S]*\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:TABLE|INDEX|VIEW|DATABASE)\b|ALTER\s+TABLE\b|DROP\s+TABLE\b|PRAGMA\s+\w+)/im
        ]},
        {lang: "html", patterns: [/<\/?(?:html|head|body|div|span|p|a|script|style|meta|link|ul|ol|li|table|tr|td|th|h[1-6]|img|input|form|button|section|article|header|footer|nav|pre|code|label|select|option|textarea)\b[^>]*>/i]},
        {lang: "xml", patterns: [/<([A-Za-z_][\w:.-]*)\b[^>]*>[\s\S]*<\/\1\s*>/, /^\s*<\?xml\b/i]},
        {lang: "css", patterns: [/@media\b|@keyframes\b|@import\b|@font-face\b/, /\b(?:color|background(?:-color)?|margin|padding|display|font-size|font-family|font-weight|width|height|border|position|top|left|right|bottom|flex|justify-content|align-items|gap|grid|opacity|z-index|overflow|cursor|line-height|text-align|transition|transform|box-shadow|border-radius)\s*:\s*[^;{}]+;/]},
        {lang: "markdown", patterns: [/^#{1,6}\s+[A-Za-z\u4e00-\u9fff]/m, /^\s*[-*+]\s+\S.*$/m, /\[[^\]]+\]\([^)]+\)/, /!\[[^\]]*\]\([^)]+\)/, /\*\*[^*\n]+\*\*/]},
        {lang: "ini", patterns: [/^\s*\[[\w ."-]+\]\s*$/m]},
        {lang: "verilog", patterns: [/\bmodule\s+\w+\s*(?:#\s*\(|\([^)]*\)\s*;)/, /\bendmodule\b/, /\balways\s*@/]},
        {lang: "vhdl", patterns: [/\bentity\s+\w+\s+is\b/, /\barchitecture\s+\w+\s+of\b/, /\bend\s+(?:architecture|process|entity)\b/]},
        {lang: "matlab", patterns: [/^\s*function\s+(?:\[[^\]]*\]\s*=\s*|\w+\s*=\s*)?\w+\s*\(/m, /\bdisp\s*\(/, /^\s*%/m]},
        {lang: "lisp", patterns: [/^\s*\(\s*(?:defun|defvar|defparameter|defmacro|lambda|let|let\*|cond|car|cdr|cons|set!|setq)\b/m]},
        {lang: "scheme", patterns: [/^\s*\(\s*(?:define|lambda|let|let\*|cond|car|cdr|cons|set!|begin|display)\b/m]},
        {lang: "haskell", patterns: [/^\s*main\s*=\s*do\b/m, /^\s*\w+\s*::\s*[\w\[\]() ->]+\s*$/m]},
        {lang: "ocaml", patterns: [/^\s*let\s+rec\s+\w+/m, /\bmatch\s+[\s\S]*?\bwith\b/]},
        {lang: "fortran", patterns: [/^\s*(?:program|subroutine|function|module)\s+\w+/im, /\bimplicit\s+none\b/i]},
        {lang: "elixir", patterns: [/^\s*defmodule\s+[\w.]+\s+do\b/m, /\|>/, /^\s*defp?\s+\w+/m]},
        {lang: "erlang", patterns: [/^-module\(\w+\)\./m, /^-export\(/m]}
    ];

    // Constructs that exist in C++ but not in C.
    var CPP_ONLY = /\bstd::|\btemplate\s*<|\bnamespace\s+\w+\s*\{|\b(?:cout|cin|cerr)\b|\bclass\s+\w+[^;{}]*\{|\bnullptr\b|\bconstexpr\b|\busing\s+namespace\b|\bpublic\s*:|\bprivate\s*:|\bprotected\s*:|\bvirtual\b|\bnew\s+\w+|\bdelete\s*(?:\[\s*\])?\s+\w+|\btry\s*\{|\bcatch\s*\(|\bdelete\s*(?:\[\s*\])?\s+\w+\s*;|\bnew\s*\(\s*\w+\s*\)/;

    // Type-level constructs that distinguish TypeScript from JavaScript.
    var TS_TYPE_PATTERNS = [
        /(?:^|[,(\[{])\s*(?:const|let|var|readonly|public|private|protected)\s+[A-Za-z_$]\w*\??\s*:\s*(?:string|number|boolean|any|void|unknown|never|object|bigint|symbol)\b\s*[;,)\]}|=]/m,
        /(?:^|[,(\[{])\s*[A-Za-z_$]\w*\??\s*:\s*(?:string|number|boolean|any|void|unknown|never|object|bigint|symbol)\b\s*[;,)\]}|=]/m,
        /^\s*(?:export\s+)?(?:interface|type)\s+[A-Z]\w+/m,
        /\bimplements\s+\w+/, /\breadonly\s+\w+/, /\benum\s+\w+\s*\{/, /\bas\s+(?:const|string|number|any|unknown)\b/
    ];
    var MD_PATTERNS = [/^#{1,6}\s+[A-Za-z\u4e00-\u9fff].*$/m, /^\s*[-*+]\s+\S.*$/m, /\[[^\]]+\]\([^)]+\)/, /!\[[^\]]*\]\([^)]+\)/, /\*\*[^*\n]+\*\*/];
    var RE_INI_SECTION = /^\s*\[[\w ."-]+\]\s*$/m;
    var RE_KV_LINE = /^\s*[\w.-]+\s*=\s*.+$/m;
    // Languages that need at least one hit but score only through highlight.js.
    // (The list is kept separate from GUARDS: these never add a flat bonus.)

    // C is the fallback for C-like code; it needs real evidence so fragments
    // such as "x = 1" are not forced to a language.
    var C_STRONG = [
        /#include\s*[<"]/, /#define\b/, /^\s*#\s*(?:if|ifdef|ifndef|elif|else|endif|pragma|error|warning|undef|line)\b/m, /\btypedef\b/, /\bstruct\b/, /\bunion\b/, /\benum\b/,
        /\b(?:u?int(?:8|16|32|64)_t|size_t|ssize_t|ptrdiff_t|uint|uchar|ulong)\b/, /__attribute__/, /__asm/, /\b(?:__DSB|__ISB|__DMB|__NOP|__WFI|__WFE|__SEV|__disable_irq|__enable_irq|__get_\w+|__set_\w+|__IO|__I|__O|__weak|__packed|__INLINE)\b/,
        /\b(?:static_assert|_Static_assert)\b/, /\bvolatile\b/, /\bstatic\s+(?:inline|void|const|struct|volatile|uint|int)\b/, /\bextern\b/,
        /\b[A-Z][A-Z0-9_]{2,}\s*->\s*[A-Z_]/, /^\s*#\s*pragma\b/m, /\b_Generic\b/,
        /^\s*(?:static\s+|extern\s+|const\s+|volatile\s+|unsigned\s+|signed\s+|inline\s+|long\s+)*(?:int|char|void|float|double|long|short|bool|unsigned|signed)\s+\*?\s*[A-Za-z_]\w*\s*(?:[=;,\[(])/m,
        // uppercase macro call on __UPPER_CASE symbols: DEQUEUE(__QUEUE, __ADDR,...)
        /^\s*[A-Z][A-Z0-9_]{3,}\s*\(\s*__[A-Z][A-Z0-9_]+/m
    ];
    var C_MEDIUM = [
        /\b[A-Za-z_]\w*\s*->\s*\w+/, /\bsizeof\b/, /\(void\)/, /\bNULL\b/, /"%[-+ #0-9.*]*(?:l|ll|h|z)?[diuoxXfFeEgGcspn%]"/,
        /\b0x[0-9a-fA-F]+[uUlL]+\b/, /\b[A-Z]\w*(?:_[A-Z]\w*)+\s*\(/, /\b[a-z_]\w*_t\b/, /\b[A-Z]\w*(?:_[A-Z]\w*)+\b/, /\b(?:const\s+)?[A-Za-z_]\w*\s*\*\s*(?:const\s+|volatile\s+)?[A-Za-z_]\w*\s*(?:[;=,\[)]|$)/m,
        /\b(?:printf|fprintf|sprintf|snprintf|malloc|free|memset|memcpy|strlen|strcpy|strcmp|fopen)\s*\(/,
        /\b[a-z_]\w*\s*\(\s*"[^"]*%[^"]*"\s*,/, /\b0x[0-9a-fA-F]+[uUlL]*\b/, /\{\s*\.[a-zA-Z_]\w*\s*=/, /\b\w+\s*(?:&=|\|=|\^=|<<=|>>=)/, /\b\d+\.\d+[fFlL]\b/,
        // adjacent string literals with a format specifier: printf("a" " = %d\n", x)
        /"[^"\n]*"\s+"[^"\n]*%[-+ #0-9.*]*(?:l|ll|h|z)?[diuoxXfFeEgGcspn]/,
        // X-macro table entries: X(ERR_NONE, 0, "No error") / X(EVENT_UART_RX, 2)
        /^\s*[A-Z]\w*\(\s*[A-Z][A-Z0-9_]+(?:\s*,\s*(?:-?\d+|"[^"]*"|[A-Z][A-Z0-9_]*)){1,3}\s*\)\s*$/m,
        // uppercase macro call with a string argument: TODO("...")
        /^\s*[A-Z][A-Z0-9_]{2,}\s*\(\s*"[^"]*"\s*\)\s*;?\s*$/m,
        // C declaration with a project type: Packet pkt;  HostInfo* phinfo;  UINT32 BPB_Sector_No;
        /^\s*(?:const\s+|static\s+|volatile\s+|extern\s+)*[A-Z]\w*(?:_t)?\s*\*?\s*[a-z_]\w*(?:\s*\[[^\]]*\])?\s*;\s*(?:\/\/[^\n]*|\/\*.*\*\/)?\s*$/m,
        // typedef-named declaration: pFunction Jump_To_Application;  QUEUE_HandleTypeDef qUartTx;
        /^\s*[a-z]\w*_t\s+[a-z_]\w*\s*;\s*(?:\/\/[^\n]*)?\s*$/m,
        /^\s*[a-z][A-Za-z0-9]*[A-Z]\w*\s+[a-z_]\w*\s*;\s*(?:\/\/[^\n]*)?\s*$/m,
        // member calls: plc_curr_rte->init_dio();  lcd->Clear();  u8g2.drawPixel(x, y);
        /^\s*[A-Za-z_]\w*(?:\s*(?:->|\.)\s*[A-Za-z_]\w*)+\s*\([^;\n]*\)\s*;\s*(?:\/\/[^\n]*)?\s*$/m,
        /^\s*[A-Za-z_]\w*\s*->\s*[A-Za-z_]\w*\s*\(/,
        // C++ reference parameters: ~Object() {  int f(A& a, const B& b);
        /\(\s*(?:const\s+)?[A-Za-z_]\w*\s*[&*]\s*[a-z_]\w*\s*[,)]/,
        // UPPER_CASE_ macro calls: QUEUE_INIT(__QUEUE, ...);  CEVENT_EXPORT(...);
        /^\s*[A-Z][A-Z0-9_]{3,}\s*\(\s*&?[A-Za-z_][\w.\[\]()]*\s*(?:,[^;\n]*)?\)\s*;\s*$/m,
        // C cast expression: p = (void*)testFun();  buf = (uint8_t *)ptr;  ((struct dev *)priv)->ops
        /(?:\(\s*(?:const\s+|volatile\s+)?(?:void|unsigned\s+char|char|short|int|long|float|double|size_t|u?int(?:8|16|32|64)_t|struct\s+\w+|[A-Z]\w*_t)\s*\*+\s*\)|\b(?:uint8_t|uint16_t|uint32_t|int32_t|u8|u16|u32)\s*\*+\s*\))/,
        // char class / relational test inside a condition: ch >= '0' || ch <= '9'  /  ch[1] >= 'a'
        /(?:>=|<=|==|!=)\s*'(?:\\.|[^'\\\n])'/,
        // C loop header with braces and semicolons: for ( i=0; i<120; i++){ ... }  /  for (p=pHead; p; p=p->next){ .. }
        /^\s*for\s*\([^)]*;[^)]*;[^)]*\)\s*(?:\n\s*)?\{[^}]*\}/m,
        // assignment followed by a C statement on the same line: "half = MAXNUM/2;if ( num < MAXNUM )"
        /^\s*[A-Za-z_]\w*\s*=\s*[^;\n]+;\s*(?:if|for|while|return|switch)\s*\(/m,
        // assignment whose value has a C call / cast / sizeof / pointer reset: "offset = len/64 + !!(len%64);"
        /^\s*[A-Za-z_]\w*\s*=\s*[^=;\n]*(?:!!|sizeof\s*\(|\w+\s*\([^)\n]*\))[^;\n]*;[ \t]*$/m,
        // assignment with an arithmetic expression and a terminator: "PackNum = (total + (singleNum - 1))/singleNum ;"
        /^\s*[A-Za-z_]\w*\s*=\s*[^=;\n]*[+*\/%-][^;\n]*;[ \t]*$/m,
        // increment / decrement statement: "(*run_Cnt_CPU0_DSPR)++;"
        /^\s*(?:\(\s*\*?[A-Za-z_][\w\[\].>-]*\s*\)|[A-Za-z_]\w*(?:->\w+|\[\w+\])*)\s*(?:\+\+|--)\s*;[ \t]*$/m,
        // pointer member assignment: "pxNewTCB->uxSizeOfStack = ulStackDepth;"
        /^\s*[A-Za-z_]\w*\s*->\s*\w+\s*=\s*[^;\n]+;[ \t]*(?:\/\*[^\n]*\*\/|\/\/[^\n]*)?[ \t]*$/m,
        // macro initialised with a hex byte list: "DBR_MARK {0XEB,0X58,0X90}"
        /^\s*[A-Z][A-Z0-9_]{2,}\s*\{\s*0[xX][0-9a-fA-F]{2}(?:\s*,\s*0[xX][0-9a-fA-F]{2})+\s*\}/m,
        // C call statement: critical_operation(); / ASSERT(open_valve() == 0);
        /^\s*[A-Za-z_]\w*\s*\([^;\n]*\)\s*;\s*(?:\/\/[^\n]*|\/\*.*\*\/)?\s*$/m,
        // C control flow with a braced statement body: if (x) { a = 1; b = 2; }
        /^\s*(?:if|else\s+if|for|while|switch)\s*\([^)\n]*\)\s*(?:\n\s*)?\{[^}]*;[^}]*\}/m,
        // assignment of a numeric / hex constant with a terminating ';' (not "x = 1")
        /^\s*[a-z_]\w*\s*=\s*(?:0x[0-9a-fA-F]+|\d+[uUlL]*)\s*;\s*(?:\/\*.*\*\/|\/\/.*)?\s*$/m,
        // snake_case identifiers are typical of C firmware code
        /\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b[\s\S]*\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b[\s\S]*\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b/,
        // snake_case assignment with arithmetic and parentheses:
        //   bit_word_addr = bit_band_alias_base + (byte_offset * 32) + (bit_number * 4)
        /^\s*[a-z][a-z0-9]*_[a-z0-9_]+\s*=\s*[^=;\n]*[+*\/-]\s*\(/m,
        // snake_case assignment that references another snake_case identifier
        /^\s*[a-z][a-z0-9]*_[a-z0-9_]+\s*=\s*[^=;\n]*\b[a-z]+_[a-z0-9_]+\b/m,
        // printf over the argument vector: printf(argv[argv[1]])
        /^\s*printf\s*\(\s*argv\s*\[/m,
        // uppercase macro call with __UPPER_CASE arguments: DEQUEUE(__QUEUE, __ADDR,...)
        /^\s*[A-Z][A-Z0-9_]{3,}\s*\(\s*__[A-Z][A-Z0-9_]+\s*,\s*[^;\n]*\)\s*$/m
    ];
    var C_WEAK = /\b(?:if|else|for|while|do|switch|case|default|break|continue|return|goto|void|int|char|float|double|long|short|unsigned|signed|const|sizeof|static|extern|typedef|struct|union|enum|inline|register|restrict|bool)\b/g;

    function cEvidence(text) {
        var strong = 0;
        var i;
        for (i = 0; i < C_STRONG.length; i++) {
            if (C_STRONG[i].test(text)) {
                strong++;
            }
        }
        var medium = 0;
        for (i = 0; i < C_MEDIUM.length; i++) {
            if (C_MEDIUM[i].test(text)) {
                medium++;
            }
        }
        var weakSeen = {};
        var weak = 0;
        var m;
        C_WEAK.lastIndex = 0;
        while ((m = C_WEAK.exec(text))) {
            if (!weakSeen[m[0]]) {
                weakSeen[m[0]] = true;
                weak++;
            }
        }
        // A C statement ends with ';', a block with '{' — JS/TS statements never end with ';
        // before a newline-ending '}' alone, and C has no '=>' or ': type' annotations.
        var punctuation = /;[ \t]*(?:\/\/[^\n]*)?$/m.test(text) || /\{\s*\.[A-Za-z_]/.test(text) || /^\s*(?:typedef[^\n]*|(?:static\s+|inline\s+|const\s+|volatile\s+|extern\s+)*[\w*]+\s+\w+\s*\([^)]*\)\s*)\{\s*$/m.test(text) || /\]\([^)]*\)\s*\{/.test(text) || /\}\s*;\s*$/m.test(text) || /^\s*(?:if|while|switch)\s*\([\s\S]*?\)\s*$/m.test(text) || /^\s*for\s*\([\s\S]*?\)\s*(?:\n\s*)?\{/.test(text) || /;\s*(?:if|for|while|return|switch)\s*\(/.test(text);
        var jsLike = /(?:^|[^=!<>])=>(?!>)|^\s*(?:const|let)\s+\w+\s*=\s*(?:\{|\[|null|true|false|undefined|async|await|new\s+\w+|function)|\b(?:console|window|document|process|module|exports|require)\.|\b(?:async|await)\b|(?:^|[^=!])===|!==(?:[^=]|$)/m.test(text);
        if (jsLike) {
            return strong * 2 + Math.min(medium, 3) - 4;
        }
        var evidence = strong * 2 + Math.min(medium, 3);
        // A single distinctive C-only shape is enough when the block also has C punctuation:
        //   "critical_operation();" / "Packet pkt;" (statement + ';')
        //   "for ( i=0; i<120; i++){ .... }" (loop header + '{')
        //   "half = MAXNUM/2;if ( num < MAXNUM )" (statement + ';')
        //   "if ( ch[0] >= '0' && ... )" (char comparison + if(...))
        if (medium >= 1 && punctuation) {
            evidence += 2;
        }
        // two or more distinct C-only shapes (macros, casts, declarations, 0x hex, _t types …)
        if (medium >= 2) {
            evidence += 2;
        }
        // a single non-statement shape that still needs a threshold nudge
        if (medium === 1 && !punctuation && /\b(?:void|char|short|int|long|float|double|unsigned|signed|const|static|volatile)\b/.test(text)) {
            evidence += 1;
        }
        if (weak >= 1 && punctuation) {
            evidence += 1;
        }
        if (weak >= 3 && punctuation) {
            evidence += 1;
        }
        return evidence;
    }

    function countHits(text, patterns) {
        var n = 0;
        for (var i = 0; i < patterns.length; i++) {
            if (patterns[i].test(text)) {
                n++;
            }
        }
        return n;
    }

    function relevance(hljs, text, lang) {
        if (!hljs || typeof hljs.highlight !== "function" || typeof hljs.getLanguage !== "function") {
            return 0;
        }
        try {
            if (!hljs.getLanguage(lang)) {
                return 0;
            }
            var r = hljs.highlight(text, {language: lang, ignoreIllegals: true});
            return r && typeof r.relevance === "number" ? r.relevance : 0;
        } catch (e) {
            return 0;
        }
    }

    function detect(code, hljs) {
        var raw = normSpaces(String(code == null ? "" : code).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
        var trimmed = trim(raw);
        if (!trimmed) {
            return result("", "empty");
        }
        var rule = byRules(trimmed, hljs);
        if (rule) {
            return rule;
        }

        var sample = trimmed.length > MAX_SAMPLE ? trimmed.slice(0, MAX_SAMPLE) : trimmed;
        var scored = [];
        var eligible = {};
        var i;
        for (i = 0; i < GUARDS.length; i++) {
            var g = GUARDS[i];
            var hits = countHits(sample, g.patterns);
            if (hits >= 1) {
                eligible[g.lang] = hits;
                scored.push({lang: g.lang, score: relevance(hljs, sample, g.lang) + Math.min(6, 2 + (hits - 1) * 2), hits: hits});
            }
        }
        // TypeScript subsumes the JavaScript guard: when both match, TS only
        // stays when it has type-level evidence beyond plain JS syntax.
        if (eligible.typescript && eligible.javascript) {
            var tsTypeHits = countHits(sample, TS_TYPE_PATTERNS);
            if (tsTypeHits === 0) {
                delete eligible.typescript;
                scored = scored.filter(function (s) { return s.lang !== "typescript"; });
            } else {
                delete eligible.javascript;
                scored = scored.filter(function (s) { return s.lang !== "javascript"; });
            }
        }
        // "ini" needs a [section] plus key=value lines.
        if (eligible.ini && !(RE_INI_SECTION.test(sample) && RE_KV_LINE.test(sample))) {
            delete eligible.ini;
            scored = scored.filter(function (s) { return s.lang !== "ini"; });
        }
        // "markdown" needs at least two markdown constructs.
        if (eligible.bash && !/^\s*#!\s*\/|\b(?:fi|done|esac)\b|\$\{\w+\}|\$\(/.test(sample) && !/\|s*(?:cut|grep|sed|awk|tee|sort|uniq|xargs|head|tail|tr|xxd|wc|base64)\b/.test(sample)) {
            delete eligible.bash;
            scored = scored.filter(function (s) { return s.lang !== "bash"; });
        }
        // "markdown" needs at least two markdown constructs (a leading '#' in a
        // shell script is a comment, not a heading); C comments with '* @file'
        // lines and '#include' are not markdown either.
        if (eligible.markdown && (countHits(sample, MD_PATTERNS) < 2 || /^\s*#\s*(?:include|define|ifndef|ifdef|endif|pragma)\b/m.test(sample))) {
            delete eligible.markdown;
            scored = scored.filter(function (s) { return s.lang !== "markdown"; });
        }
        // CSS needs a selector block, not just "name: value;"
        if (eligible.css && !/\{\s*(?:[^{}]*[a-z-]+\s*:[^{}]*){2,}[^{}]*\}/.test(sample) && !/@(?:media|keyframes|font-face|import)\b/.test(sample)) {
            delete eligible.css;
            scored = scored.filter(function (s) { return s.lang !== "css"; });
        }

        var cEv = cEvidence(sample);
        var cEligible = cEv >= 2;
        if (eligible.cpp && CPP_ONLY.test(sample)) {
            // a real C++ construct supersedes the C fallback
            cEligible = false;
        }
        if (cEligible) {
            scored.push({lang: "c", score: relevance(hljs, sample, "c") + Math.min(6, cEv), hits: cEv});
        }
        scored.sort(function (a, b) {
            return b.score - a.score || (a.lang === "c" ? -1 : b.lang === "c" ? 1 : 0);
        });
        var top = scored[0] || null;
        var second = scored[1] || null;
        var topOk = top && top.score >= MIN_SCORE;
        if (topOk) {
            // A non-C winner must clearly beat C when C has strong evidence.
            if (top.lang === "cpp" && cEligible && !CPP_ONLY.test(sample)) {
                // highlight.js gives C the same built-ins (vector, string, cout…),
                // so without a C++-only construct pure relevance decides.
                var cRel = relevance(hljs, sample, "c");
                var cppRel = relevance(hljs, sample, "cpp");
                if (cRel >= cppRel) {
                    return result("c", "evidence", cRel, top.lang);
                }
            }
            return result(top.lang, "score", top.score, second ? second.lang : "");
        }
        // Low confidence: prose becomes plaintext, real code fragments stay as they are.
        if (looksLikeProse(trimmed)) {
            return result("plaintext", "prose");
        }
        return result("", "uncertain", top ? top.score : 0, top ? top.lang : "");
    }

    function looksLikeProse(text) {
        if (/[;{}]/.test(text) || text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|\/\*[^\n]*$/g, "").trim() === "") {
            return false;
        }
        var cjk = (text.match(/[一-鿿]/g) || []).length;
        var codePunct = (text.match(/[;{}()=<>\[\]]/g) || []).length;
        if (cjk >= 2 && codePunct < 2) {
            return true;
        }
        if (/^\d+$/.test(trim(text))) {
            return true;
        }
        // Two or more lines of natural-language sentences are plain text.
        var sentences = 0;
        var words = 0;
        var lns = text.split("\n");
        for (var i = 0; i < lns.length; i++) {
            var l = lns[i].trim();
            if (!l) {
                continue;
            }
            var ws = l.split(/\s+/).filter(function (w) { return /[A-Za-z]{2,}/.test(w); });
            words += ws.length;
            if (/[.!?]$/.test(l) && ws.length >= 6) {
                sentences++;
            }
        }
        if (sentences >= 1 && words >= 12 && codePunct < 3) {
            return true;
        }
        if (/^[A-Z][a-z]+(?: [a-z]+)+[.!?]?$/.test(trim(text))) {
            return true;
        }
        if (/^(?:The|A|An|It|This|That|There|We|You|They)\b.*[a-z]{3,}/.test(trim(text)) && codePunct === 0 && !/\w+\(/.test(text)) {
            return true;
        }
        // a few lines of plain capitalized words ("Hello\nWorld")
        if (codePunct === 0 && cjk === 0 && lns.length <= 4 && lns.every(function (l) { return /^\s*(?:[A-Z][a-z]{1,}[.!?]?\s*)+$/.test(l) || l.trim() === ""; })) {
            return true;
        }
        return false;
    }

    /**
     * Language for one code block DOM string in auto mode.
     * Returns "" when the block must be left untouched:
     *   - the DOM is not a parseable code block (the engine reports it as a failure)
     *   - the block is saved as a render node, or already uses a render language
     *     (mermaid, echarts, …): that is a rendering choice, not a syntax guess
     *   - the detector could not tell (low confidence)
     * Otherwise the detected language ("plaintext" included).
     */
    function targetForDOM(dom, hljs) {
        var parsed = core.parseCodeBlockDOM(dom);
        if (!parsed.ok) {
            return "";
        }
        if (parsed.render || core.isRenderLanguage(parsed.lang)) {
            // keeping the current language makes the engine skip the block
            return core.isValidLanguage(parsed.lang) ? parsed.lang : "";
        }
        var guess = detect(parsed.code, hljs);
        if (!guess || !guess.lang || !core.isValidLanguage(guess.lang)) {
            return "";
        }
        return guess.lang;
    }

    return {
        MIN_SCORE: MIN_SCORE,
        MAX_SAMPLE: MAX_SAMPLE,
        detect: detect,
        targetForDOM: targetForDOM,
        cEvidence: cEvidence,
        byRules: byRules
    };
});


});
/* ---- src/engine.js ---- */
__cbnDefine("cbn:engine.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — engine
 *
 * Async orchestration on top of the public kernel HTTP APIs (through the
 * host's `fetchSyncPost`). No DOM access here, so the whole read/compute/
 * write pipeline can be tested in Node against a real test workspace or a
 * mocked API object.
 *
 * Write path:
 *   1. /api/query/sql            → code block ids + language stats (read)
 *   2. /api/block/getBlockDOMs   → current DOM of each code block (read)
 *   3. core.changeCodeBlockLanguage() → new DOM with the target language
 *   4. /api/block/batchUpdateBlock → kernel re-renders and saves the block
 *
 * Failed requests are bisected until the offending block is isolated so that
 * one bad block never blocks the rest of a batch.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./core.js"));
    } else {
        root.CBNEngine = factory(root.CBNCore);
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
    "use strict";

    var DEFAULT_BATCH_SIZE = 30;
    var MAX_FAILURE_DETAILS = 50;

    function safeStr(value) {
        return typeof value === "string" ? value : "";
    }

    function messageOf(error) {
        if (error && typeof error.message === "string") {
            return error.message;
        }
        return "";
    }

    // POST one kernel API. Never throws: network failures and non-zero codes
    // are reported as `{ok:false, network, msg, code}`.
    function post(api, url, body) {
        var pending;
        try {
            pending = api.fetchSyncPost(url, body);
        } catch (e) {
            return Promise.resolve({ok: false, data: null, msg: messageOf(e), code: -1, network: true});
        }
        return Promise.resolve(pending).then(function (res) {
            if (!res || typeof res !== "object") {
                return {ok: false, data: null, msg: "", code: -1, network: false};
            }
            if (res.code === 0) {
                return {ok: true, data: res.data, msg: safeStr(res.msg), code: 0, network: false};
            }
            return {
                ok: false,
                data: res.data === undefined ? null : res.data,
                msg: safeStr(res.msg),
                code: typeof res.code === "number" ? res.code : -1,
                network: false
            };
        }, function (e) {
            return {ok: false, data: null, msg: messageOf(e), code: -1, network: true};
        });
    }

    // /api/query/sql returns `{code, msg, data: rows, limit, truncated}`;
    // `truncated` only exists on the envelope, so it gets its own handling.
    function sql(api, stmt) {
        var pending;
        try {
            pending = api.fetchSyncPost("/api/query/sql", {stmt: stmt});
        } catch (e) {
            return Promise.resolve({ok: false, rows: [], error: {network: true, msg: messageOf(e), code: -1}});
        }
        return Promise.resolve(pending).then(function (res) {
            if (!res || typeof res !== "object") {
                return {ok: false, rows: [], error: {network: false, msg: "", code: -1}};
            }
            if (res.code !== 0) {
                return {ok: false, rows: [], error: {network: false, msg: safeStr(res.msg), code: typeof res.code === "number" ? res.code : -1}};
            }
            if (res.truncated === true) {
                return {ok: false, rows: [], error: {network: false, msg: safeStr(res.msg), code: 0, truncated: true}};
            }
            if (!Array.isArray(res.data)) {
                return {ok: false, rows: [], error: {network: false, msg: safeStr(res.msg), code: -1}};
            }
            return {ok: true, rows: res.data, error: null};
        }, function (e) {
            return {ok: false, rows: [], error: {network: true, msg: messageOf(e), code: -1}};
        });
    }

    // /api/notebook/lsNotebooks → [{id, name, closed, encrypted}]
    function fetchNotebooks(api) {
        return post(api, "/api/notebook/lsNotebooks", {}).then(function (r) {
            if (!r.ok) {
                return {ok: false, error: {network: r.network, msg: r.msg, code: r.code}};
            }
            var list = r.data && Array.isArray(r.data.notebooks) ? r.data.notebooks : null;
            if (!list) {
                return {ok: false, error: {network: false, msg: r.msg, code: -1}};
            }
            return {
                ok: true,
                notebooks: list.map(function (n) {
                    return {
                        id: safeStr(n && n.id),
                        name: safeStr(n && n.name),
                        closed: !!(n && n.closed),
                        encrypted: !!(n && n.encrypted)
                    };
                })
            };
        });
    }

    // Language distribution of code block rows (from `blocks.markdown`).
    function computeStats(rows) {
        var counts = {};
        var total = 0;
        for (var i = 0; i < (rows || []).length; i++) {
            var row = rows[i];
            if (!row || !core.isValidID(row.id)) {
                continue;
            }
            var lang = core.languageFromMarkdown(row.markdown);
            if (lang === null) {
                lang = "";
            }
            counts[lang] = (counts[lang] || 0) + 1;
            total++;
        }
        var stats = [];
        Object.keys(counts).forEach(function (key) {
            stats.push({lang: key, count: counts[key]});
        });
        return {total: total, stats: core.sortLanguageStats(stats)};
    }

    /**
     * Run the read queries of a plan.
     * Resolves to {ok:true, docs, blocks, stats, total} or {ok:false, error}.
     * `error`: {network, msg, code, truncated?, empty?}
     */
    function loadTargetData(api, plan) {
        if (!plan) {
            return Promise.resolve({ok: false, error: {network: false, msg: "", code: -1, empty: true}});
        }
        var docStmt = core.buildDocQuery(plan.notebookIds, plan.docTargets);
        var blockStmt = core.buildCodeBlockQuery(plan.notebookIds, plan.docTargets);
        if (!docStmt || !blockStmt) {
            return Promise.resolve({ok: false, error: {network: false, msg: "", code: -1, empty: true}});
        }
        return sql(api, docStmt).then(function (docRes) {
            if (!docRes.ok) {
                return {ok: false, error: docRes.error};
            }
            return sql(api, blockStmt).then(function (blockRes) {
                if (!blockRes.ok) {
                    return {ok: false, error: blockRes.error};
                }
                var docs = docRes.rows.filter(function (row) {
                    return row && core.isValidID(row.id);
                });
                var blocks = blockRes.rows.filter(function (row) {
                    return row && core.isValidID(row.id);
                });
                var computed = computeStats(blocks);
                return {ok: true, docs: docs, blocks: blocks, stats: computed.stats, total: computed.total};
            });
        });
    }

    /**
     * Read the DOM of `ids` with /api/block/getBlockDOMs.
     * A single bad id makes the whole request fail, so failures are bisected.
     * Result: {doms: {id: dom}, errors: {id: "message"|"missing"}, network: bool, aborted: bool}
     */
    function fetchDOMs(api, ids, isAlive) {
        var out = {doms: {}, errors: {}, network: false, aborted: false};
        var MAX_DEPTH = 8;

        function rec(list, depth) {
            if (!list.length || out.network || out.aborted) {
                return Promise.resolve();
            }
            if (typeof isAlive === "function" && !isAlive()) {
                out.aborted = true;
                return Promise.resolve();
            }
            return post(api, "/api/block/getBlockDOMs", {ids: list}).then(function (res) {
                if (res.network) {
                    out.network = true;
                    return;
                }
                if (res.ok) {
                    var data = res.data && typeof res.data === "object" ? res.data : {};
                    list.forEach(function (id) {
                        var dom = data[id];
                        if (typeof dom === "string" && dom) {
                            out.doms[id] = dom;
                        } else {
                            out.errors[id] = "missing";
                        }
                    });
                    return;
                }
                if (list.length === 1 || depth >= MAX_DEPTH) {
                    var msg = res.msg || "";
                    list.forEach(function (id) {
                        out.errors[id] = msg || "failed";
                    });
                    return;
                }
                var mid = Math.ceil(list.length / 2);
                return rec(list.slice(0, mid), depth + 1).then(function () {
                    return rec(list.slice(mid), depth + 1);
                });
            });
        }

        return rec(ids.slice(), 0).then(function () {
            return out;
        });
    }

    /**
     * Submit DOM updates with /api/block/batchUpdateBlock.
     * The kernel validates the whole batch; on error (or network failure) the
     * batch is bisected to isolate the failing block(s).
     * Resolves to {network: bool} and updates `summary` + `entries` status.
     */
    function submitUpdates(api, updates, summary, markFailure, isAlive, settled, langCounts) {
        var MAX_DEPTH = 8;

        function rec(list, depth) {
            if (!list.length) {
                return Promise.resolve({network: false});
            }
            if (typeof isAlive === "function" && !isAlive()) {
                return Promise.resolve({network: false, aborted: true});
            }
            var blocks = list.map(function (item) {
                return {id: item.id, data: item.data, dataType: "dom"};
            });
            return post(api, "/api/block/batchUpdateBlock", {blocks: blocks}).then(function (res) {
                if (res.network) {
                    // Outcome unknown: leave these blocks uncounted ("pending").
                    return {network: true};
                }
                if (res.ok) {
                    summary.updated += list.length;
                    list.forEach(function (item) {
                        settled[item.entry.id] = true;
                        if (langCounts && item.lang) {
                            langCounts[item.lang] = (langCounts[item.lang] || 0) + 1;
                        }
                    });
                    return {network: false};
                }
                if (list.length === 1 || depth >= MAX_DEPTH) {
                    var msg = res.msg || "";
                    list.forEach(function (item) {
                        markFailure(item.entry, msg, "update");
                    });
                    return {network: false};
                }
                var mid = Math.ceil(list.length / 2);
                return rec(list.slice(0, mid), depth + 1).then(function (r) {
                    if (r.network || r.aborted) {
                        return r;
                    }
                    return rec(list.slice(mid), depth + 1);
                });
            });
        }

        return rec(updates.slice(), 0);
    }

    function countLanguages(counts) {
        var out = [];
        Object.keys(counts).forEach(function (key) {
            out.push({lang: key, count: counts[key]});
        });
        return core.sortLanguageStats(out);
    }

    /**
     * Set code block languages. Three modes:
     *   - fixed:  `lang` is a language string; every block becomes `lang`.
     *   - auto:   `lang` is a function `(dom, row) → language`, called after the
     *             DOM is read; each block gets its own language, and blocks the
     *             function maps to "" are left untouched and counted as
     *             "undetermined".
     *   - mapped: `hooks.mode === "mapped"` with a function
     *             `(dom, row) → language | null`; `null` (or "") means "no
     *             mapping rule applies": the block is left untouched and
     *             counted as "skipped". A DOM that cannot be parsed is a
     *             "parse" failure, and a mapped language equal to the current
     *             one is an ordinary skip (changeCodeBlockLanguage decides).
     * `blocks`: rows from the blocks table ({id, root_id, ...}), order preserved.
     * `hooks`: {isAlive(): boolean, mode?: "mapped"|"auto"|"fixed", onProgress({stage,mode,total,processed,updated,skipped,failed,undetermined}), batchSize}
     * Resolves to a summary:
     *   {mode, lang, total, updated, skipped, undetermined, failed, pending,
     *    updatedByLanguage: [{lang,count}], failures, failuresTotal, failedIds,
     *    pendingIds, networkFailed}
     * `failures`: [{id, rootId, index, kind: "read"|"parse"|"update"|"missing", msg}] (capped)
     */
    function applyLanguage(api, blocks, lang, hooks) {
        hooks = hooks || {};
        var batchSize = hooks.batchSize > 0 ? hooks.batchSize : DEFAULT_BATCH_SIZE;
        var alive = function () {
            return typeof hooks.isAlive !== "function" || !!hooks.isAlive();
        };
        var fn = typeof lang === "function";
        var mapped = fn && hooks.mode === "mapped";
        var auto = fn && !mapped;
        var fixedLang = fn ? "" : lang;
        if (hooks.mode === "mapped" && !fn) {
            return Promise.resolve(null);
        }
        if (!fn && !core.isValidLanguage(fixedLang)) {
            return Promise.resolve(null);
        }

        var entries = [];
        var seen = {};
        var rootCounters = {};
        (blocks || []).forEach(function (row) {
            if (!row || !core.isValidID(row.id) || seen[row.id]) {
                return;
            }
            seen[row.id] = true;
            var rootId = safeStr(row.root_id);
            rootCounters[rootId] = (rootCounters[rootId] || 0) + 1;
            entries.push({id: row.id, rootId: rootId, index: rootCounters[rootId], row: row});
        });

        var summary = {
            mode: mapped ? "mapped" : (auto ? "auto" : "fixed"),
            lang: fn ? "" : fixedLang,
            total: entries.length,
            updated: 0,
            skipped: 0,
            undetermined: 0,
            failed: 0,
            pending: 0,
            updatedByLanguage: [],
            failures: [],
            failuresTotal: 0,
            failedIds: [],
            pendingIds: [],
            networkFailed: false
        };
        var settled = {};
        var langCounts = {};

        function processed() {
            return summary.updated + summary.skipped + summary.undetermined + summary.failed;
        }

        function markFailure(entry, msg, kind) {
            summary.failed++;
            summary.failuresTotal++;
            summary.failedIds.push(entry.id);
            settled[entry.id] = true;
            if (summary.failures.length < MAX_FAILURE_DETAILS) {
                summary.failures.push({id: entry.id, rootId: entry.rootId, index: entry.index, kind: kind, msg: safeStr(msg)});
            }
        }

        function emit(stage) {
            if (typeof hooks.onProgress === "function") {
                try {
                    hooks.onProgress({
                        stage: stage,
                        mode: summary.mode,
                        total: summary.total,
                        processed: processed(),
                        updated: summary.updated,
                        skipped: summary.skipped,
                        // only auto mode shows an "undetermined" counter
                        undetermined: auto ? summary.undetermined : undefined,
                        failed: summary.failed
                    });
                } catch (e) {
                    // A rendering error in the caller must not break the run.
                }
            }
        }

        function finish() {
            summary.pending = 0;
            for (var i = 0; i < entries.length; i++) {
                if (!settled[entries[i].id]) {
                    summary.pending++;
                    summary.pendingIds.push(entries[i].id);
                }
            }
            summary.updatedByLanguage = countLanguages(langCounts);
            return summary;
        }

        function step(start) {
            if (start >= entries.length) {
                return Promise.resolve(finish());
            }
            if (!alive()) {
                return Promise.resolve(finish());
            }
            var batch = entries.slice(start, start + batchSize);
            emit("reading");
            return fetchDOMs(api, batch.map(function (e) { return e.id; }), alive).then(function (fetched) {
                if (fetched.network) {
                    summary.networkFailed = true;
                    return finish();
                }
                if (fetched.aborted || !alive()) {
                    return finish();
                }
                emit("writing");
                var updates = [];
                for (var i = 0; i < batch.length; i++) {
                    var entry = batch[i];
                    var failedWith = fetched.errors[entry.id];
                    if (failedWith !== undefined) {
                        if (failedWith === "missing") {
                            markFailure(entry, "", "missing");
                        } else {
                            markFailure(entry, failedWith, "read");
                        }
                        continue;
                    }
                    var dom = fetched.doms[entry.id];
                    var target = fixedLang;
                    if (mapped) {
                        // A DOM we cannot parse is a failure; a well-formed
                        // block no rule applies to is simply left alone.
                        var parsedDom = core.parseCodeBlockDOM(dom);
                        if (!parsedDom.ok) {
                            markFailure(entry, "", "parse");
                            continue;
                        }
                        try {
                            target = lang(dom, entry.row, parsedDom.lang);
                        } catch (e) {
                            target = null;
                        }
                        if (target === null || target === undefined || target === "") {
                            summary.skipped++;
                            settled[entry.id] = true;
                            continue;
                        }
                        if (typeof target !== "string" || !core.isValidLanguage(target)) {
                            // a broken mapping never produces a bogus write
                            markFailure(entry, "", "parse");
                            continue;
                        }
                    } else if (auto) {
                        // A DOM we cannot parse is a failure; only a well-formed
                        // block the detector leaves alone is "undetermined".
                        if (!core.parseCodeBlockDOM(dom).ok) {
                            markFailure(entry, "", "parse");
                            continue;
                        }
                        try {
                            target = lang(dom, entry.row) || "";
                        } catch (e) {
                            target = "";
                        }
                        if (typeof target !== "string" || !core.isValidLanguage(target)) {
                            // a broken guess never produces a bogus write
                            target = "";
                        }
                        if (target === "") {
                            // the detector could not tell: leave the block as it is
                            summary.undetermined++;
                            settled[entry.id] = true;
                            continue;
                        }
                    }
                    var result = core.changeCodeBlockLanguage(dom, target);
                    if (!result.ok) {
                        markFailure(entry, "", "parse");
                        continue;
                    }
                    if (!result.changed) {
                        summary.skipped++;
                        settled[entry.id] = true;
                        continue;
                    }
                    updates.push({entry: entry, id: entry.id, data: result.dom, lang: target});
                }
                if (!updates.length) {
                    emit("writing");
                    return step(start + batchSize);
                }
                return submitUpdates(api, updates, summary, markFailure, alive, settled, langCounts).then(function (submitted) {
                    if (submitted.network) {
                        summary.networkFailed = true;
                        return finish();
                    }
                    if (submitted.aborted) {
                        return finish();
                    }
                    emit("writing");
                    return step(start + batchSize);
                });
            });
        }

        return step(0);
    }

    return {
        DEFAULT_BATCH_SIZE: DEFAULT_BATCH_SIZE,
        MAX_FAILURE_DETAILS: MAX_FAILURE_DETAILS,
        post: post,
        sql: sql,
        fetchNotebooks: fetchNotebooks,
        computeStats: computeStats,
        loadTargetData: loadTargetData,
        fetchDOMs: fetchDOMs,
        applyLanguage: applyLanguage,
        countLanguages: countLanguages
    };
});

});
/* ---- src/targets.js ---- */
__cbnDefine("cbn:targets.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — target resolution
 *
 * Turns the payload of SiYuan's `open-menu-doctree` event (whose shape
 * differs between 3.5.x, 3.8.x and 3.9.x) or the active editor into a
 * normalized target list, and builds the query plan used by the engine.
 * Pure functions: elements are only read through `getAttribute` / `closest`
 * / `classList`, so plain objects with those methods can be used in tests.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./core.js"));
    } else {
        root.CBNTargets = factory(root.CBNCore);
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
    "use strict";

    function str(value) {
        return typeof value === "string" ? value : "";
    }

    function toArray(list) {
        if (!list) {
            return [];
        }
        if (Array.isArray(list)) {
            return list;
        }
        var out = [];
        try {
            for (var i = 0; i < list.length; i++) {
                out.push(list[i]);
            }
        } catch (e) {
            return out;
        }
        return out;
    }

    function attr(el, name) {
        try {
            if (el && typeof el.getAttribute === "function") {
                return el.getAttribute(name) || "";
            }
        } catch (e) {
            // ignore
        }
        return "";
    }

    function closest(el, selector) {
        try {
            if (el && typeof el.closest === "function") {
                return el.closest(selector);
            }
        } catch (e) {
            // ignore
        }
        return null;
    }

    function parentElement(el) {
        try {
            return el && el.parentElement ? el.parentElement : null;
        } catch (e) {
            return null;
        }
    }

    // Notebook id of a document tree row, across the 3.5 / 3.8 / 3.9 DOMs:
    //  3.9: data-tree-key="notebook:<nb>" or "notebook:<nb>/<docId>/…"
    //  3.5/3.8: nearest <ul data-url="<nb>"> ancestor
    function notebookIdFromElement(el) {
        if (!el) {
            return "";
        }
        var key = attr(el, "data-tree-key");
        if (key.indexOf("notebook:") === 0) {
            var rest = key.slice("notebook:".length);
            var slash = rest.indexOf("/");
            var keyId = slash === -1 ? rest : rest.slice(0, slash);
            if (core.isValidID(keyId)) {
                return keyId;
            }
        }
        var ul = closest(el, "ul[data-url]");
        if (ul) {
            var url = attr(ul, "data-url");
            if (core.isValidID(url)) {
                return url;
            }
        }
        var own = attr(el, "data-url");
        if (core.isValidID(own)) {
            return own;
        }
        var parent = parentElement(el);
        if (parent) {
            var parentUrl = attr(parent, "data-url");
            if (core.isValidID(parentUrl)) {
                return parentUrl;
            }
        }
        return "";
    }

    // Element that represents `item.id` among the selected rows.
    function findElementForItem(item, elements) {
        var id = str(item && item.id);
        for (var i = 0; i < elements.length; i++) {
            var el = elements[i];
            if (!el) {
                continue;
            }
            if (attr(el, "data-node-id") === id) {
                return el;
            }
            var key = attr(el, "data-tree-key");
            if (key && (key === "notebook:" + id || key.slice(-(id.length + 1)) === "/" + id)) {
                return el;
            }
            var url = attr(el, "data-url");
            if (url === id && key === "" && attr(el, "data-type") === "") {
                return el;
            }
        }
        return null;
    }

    /**
     * Normalize an `open-menu-doctree` detail (either the v3.9 event detail
     * or the v3.5 detail object) into:
     *   {notebookIds: string[], docs: [{id, notebookId, path}], skipped: number}
     * Ids are deduplicated; order of first appearance is kept.
     */
    function targetsFromMenu(detail) {
        var result = {notebookIds: [], docs: [], skipped: 0};
        if (!detail || typeof detail !== "object") {
            return result;
        }
        var seenNotebooks = {};
        var seenDocs = {};

        function addNotebook(id) {
            if (core.isValidID(id)) {
                if (!seenNotebooks[id]) {
                    seenNotebooks[id] = true;
                    result.notebookIds.push(id);
                }
            } else {
                result.skipped++;
            }
        }

        function addDoc(id, notebookId, path) {
            if (core.isValidID(id)) {
                if (!seenDocs[id]) {
                    seenDocs[id] = true;
                    result.docs.push({
                        id: id,
                        notebookId: core.isValidID(notebookId) ? notebookId : "",
                        path: str(path)
                    });
                }
            } else {
                result.skipped++;
            }
        }

        var items = Array.isArray(detail.items) ? detail.items : null;
        var elements = toArray(detail.elements);

        if (items && items.length) {
            for (var i = 0; i < items.length; i++) {
                var item = items[i];
                if (!item || typeof item !== "object") {
                    result.skipped++;
                    continue;
                }
                var id = str(item.id);
                var nb = str(item.notebookId);
                var path = str(item.path);
                var isNotebook = item.kind === "notebook" || path === "/" || (nb !== "" && id === nb);
                if (isNotebook) {
                    addNotebook(nb || id);
                    continue;
                }
                if (!core.isValidID(nb)) {
                    var el = findElementForItem(item, elements);
                    nb = el ? notebookIdFromElement(el) : "";
                }
                addDoc(id, nb, path);
            }
            return result;
        }

        // v3.5.x (and any host that only passes `elements`)
        for (var j = 0; j < elements.length; j++) {
            var row = elements[j];
            if (!row) {
                result.skipped++;
                continue;
            }
            var type = attr(row, "data-type");
            if (type === "navigation-root" || type === "navigation-closed") {
                addNotebook(notebookIdFromElement(row));
                continue;
            }
            if (type === "navigation-file") {
                addDoc(attr(row, "data-node-id"), notebookIdFromElement(row), attr(row, "data-path"));
                continue;
            }
            // 3.5.x closed notebook row: <li data-url="<notebookId>"> without data-type
            var dataUrl = attr(row, "data-url");
            if (core.isValidID(dataUrl)) {
                addNotebook(dataUrl);
                continue;
            }
            var nodeId = attr(row, "data-node-id");
            if (core.isValidID(nodeId)) {
                addDoc(nodeId, notebookIdFromElement(row), attr(row, "data-path"));
                continue;
            }
            result.skipped++;
        }
        return result;
    }

    /**
     * Turn an active editor (Protyle) into targets; `null` when no document
     * is open.
     */
    function targetsFromEditor(editor) {
        var protyle = editor && editor.protyle ? editor.protyle : editor;
        if (!protyle) {
            return null;
        }
        var block = protyle.block || {};
        var rootId = str(block.rootID);
        if (!core.isValidID(rootId)) {
            return null;
        }
        var notebookId = str(protyle.notebookId);
        return {
            notebookIds: [],
            docs: [{id: rootId, notebookId: core.isValidID(notebookId) ? notebookId : "", path: ""}],
            skipped: 0
        };
    }

    /**
     * Build the query plan from normalized targets.
     * notebooks: [{id, name, closed, encrypted}] from /api/notebook/lsNotebooks
     * Returns {notebookIds, docTargets, closed:[{id,name}], encrypted:[{id,name}], empty}
     */
    function buildPlan(targets, includeSubdocs, notebooks) {
        var infos = {};
        (notebooks || []).forEach(function (nb) {
            infos[nb.id] = nb;
        });
        var notebookIds = [];
        var docTargets = [];
        var closed = [];
        var encrypted = [];

        (targets && targets.notebookIds || []).forEach(function (id) {
            var info = infos[id];
            if (info && info.closed) {
                closed.push({id: id, name: info.name || id});
                return;
            }
            if (notebookIds.indexOf(id) === -1) {
                notebookIds.push(id);
            }
            if (info && info.encrypted) {
                encrypted.push({id: id, name: info.name || id});
            }
        });
        (targets && targets.docs || []).forEach(function (doc) {
            if (!core.isValidID(doc.id)) {
                return;
            }
            // a document inside a selected notebook is already covered
            if (doc.notebookId && notebookIds.indexOf(doc.notebookId) !== -1) {
                return;
            }
            docTargets.push({
                id: doc.id,
                box: core.isValidID(doc.notebookId) ? doc.notebookId : "",
                path: doc.path || "",
                descendants: !!includeSubdocs
            });
            var docInfo = infos[doc.notebookId];
            if (docInfo && docInfo.encrypted && !encrypted.some(function (n) { return n.id === docInfo.id; })) {
                encrypted.push({id: docInfo.id, name: docInfo.name || docInfo.id});
            }
        });

        var recursiveIds = [];
        docTargets.forEach(function (t) {
            if (t.descendants) {
                recursiveIds.push(t.id);
            }
        });
        var pruned = core.pruneDocTargets(notebookIds, docTargets, recursiveIds);
        var finalTargets = pruned.map(function (t) {
            return {id: t.id, box: t.box || "", descendants: !!t.descendants};
        });
        return {
            notebookIds: notebookIds,
            docTargets: finalTargets,
            closed: closed,
            encrypted: encrypted,
            empty: notebookIds.length === 0 && finalTargets.length === 0
        };
    }

    /* ------------------------------------------------------------------ */
    /* Language picker data                                                */
    /* ------------------------------------------------------------------ */

    function lower(value) {
        return String(value).toLowerCase();
    }

    /**
     * Build the picker lists from the host highlighter's languages.
     * Returns {common: string[], extra: string[]} (both deduplicated).
     */
    function buildLanguageList(hljsLanguages) {
        var seen = {};
        var common = [];
        core.COMMON_LANGUAGES.forEach(function (lang) {
            var key = lower(lang);
            if (!seen[key] && core.isValidLanguage(lang)) {
                seen[key] = true;
                common.push(lang);
            }
        });
        var pool = [];
        toArray(hljsLanguages).forEach(function (lang) {
            if (typeof lang === "string" && core.isValidLanguage(lang)) {
                pool.push(lang);
            }
        });
        core.ALIAS_LANGUAGES.forEach(function (lang) { pool.push(lang); });
        core.RENDER_LANGUAGES.forEach(function (lang) { pool.push(lang); });
        var extra = [];
        pool.forEach(function (lang) {
            var key = lower(lang);
            if (!seen[key] && core.isValidLanguage(lang)) {
                seen[key] = true;
                extra.push(lang);
            }
        });
        extra.sort(function (a, b) {
            var la = lower(a);
            var lb = lower(b);
            return la < lb ? -1 : la > lb ? 1 : 0;
        });
        return {common: common, extra: extra};
    }

    /**
     * Filter the picker lists by a search query.
     * Empty query → lists unchanged, `matched: null`. Otherwise `matched`
     * holds matches from both lists (exact first, then prefix, then
     * substring) and the grouped lists are empty.
     */
    function filterLanguages(query, lists) {
        var q = lower(str(query).trim());
        if (!q) {
            return {common: lists.common, extra: lists.extra, matched: null};
        }
        var scored = [];
        var all = lists.common.concat(lists.extra);
        for (var i = 0; i < all.length; i++) {
            var lang = all[i];
            var l = lower(lang);
            var idx = l.indexOf(q);
            if (idx === -1) {
                continue;
            }
            scored.push({lang: lang, score: idx === 0 ? (l === q ? 0 : 1) : 2, order: i});
        }
        scored.sort(function (a, b) {
            return a.score !== b.score ? a.score - b.score : a.order - b.order;
        });
        return {common: [], extra: [], matched: scored.map(function (s) { return s.lang; })};
    }

    // The picker lists include alias names like "js"; the host can apply
    // them as fence info strings directly.
    function isKnownLanguage(lang, lists) {
        var l = lower(lang);
        var all = lists.common.concat(lists.extra);
        for (var i = 0; i < all.length; i++) {
            if (lower(all[i]) === l) {
                return true;
            }
        }
        return false;
    }

    return {
        targetsFromMenu: targetsFromMenu,
        targetsFromEditor: targetsFromEditor,
        buildPlan: buildPlan,
        buildLanguageList: buildLanguageList,
        filterLanguages: filterLanguages,
        isKnownLanguage: isKnownLanguage,
        notebookIdFromElement: notebookIdFromElement
    };
});

});
/* ---- src/icons.js ---- */
__cbnDefine("cbn:icons.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — SVG icon sprite
 *
 * Hand-drawn line icons on a 24×24 grid (stroke = currentColor, so they
 * follow the active SiYuan theme in light and dark mode). No emoji anywhere.
 * They are registered once through `plugin.addIcons(SPRITE)`; menu items,
 * the top bar button and the dialog all reference them by `#icon…` id.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.CBNIcons = factory();
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    function symbol(id, body) {
        return "<symbol id=\"" + id + "\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\">" + body + "</symbol>";
    }

    var SPRITE = [
        // Code block window + code brackets + slash: the plugin's sign.
        symbol("iconCbLang",
            "<rect x=\"3\" y=\"3.5\" width=\"18\" height=\"17\" rx=\"3.5\"/>" +
            "<path d=\"M3 8h18\"/>" +
            "<path d=\"M6.6 5.75h.01M9.1 5.75h.01\" stroke-width=\"2\"/>" +
            "<path d=\"M9.4 11.6 7.3 13.7l2.1 2.1\"/>" +
            "<path d=\"M14.6 11.6l2.1 2.1-2.1 2.1\"/>" +
            "<path d=\"M13.05 10.9l-2.1 5.6\"/>"),
        // Notebook with spine and text lines.
        symbol("iconCbnNotebook",
            "<path d=\"M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z\"/>" +
            "<path d=\"M5 19.5A1.5 1.5 0 0 0 6.5 21H19\"/>" +
            "<path d=\"M9 7.5h6\"/>" +
            "<path d=\"M9 11.25h4\"/>"),
        // Single document.
        symbol("iconCbnDoc",
            "<path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"/>" +
            "<path d=\"M14 3v5h5\"/>" +
            "<path d=\"M9 13h6\"/>" +
            "<path d=\"M9 17h4\"/>"),
        // Several documents (multi-selection).
        symbol("iconCbnDocs",
            "<path d=\"M8.5 3.5H16a2 2 0 0 1 2 2V17\"/>" +
            "<rect x=\"4.5\" y=\"7\" width=\"11.5\" height=\"13.5\" rx=\"2\"/>" +
            "<path d=\"M7.75 11.5h5\"/>" +
            "<path d=\"M7.75 15h3.5\"/>"),
        // Folder.
        symbol("iconCbnFolder",
            "<path d=\"M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.5.7L12 7.2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>"),
        // Magnifier.
        symbol("iconCbnSearch",
            "<circle cx=\"11\" cy=\"11\" r=\"6.5\"/>" +
            "<path d=\"m20 20-4.2-4.2\"/>"),
        // Check mark.
        symbol("iconCbnCheck",
            "<path d=\"m5 12.6 4.5 4.5L19 7.6\"/>"),
        // Cross.
        symbol("iconCbnClose",
            "<path d=\"M6.2 6.2l11.6 11.6\"/>" +
            "<path d=\"M17.8 6.2 6.2 17.8\"/>"),
        // Chevrons.
        symbol("iconCbnChevronRight",
            "<path d=\"m9.5 6 6 6-6 6\"/>"),
        symbol("iconCbnChevronDown",
            "<path d=\"m6 9.5 6 6 6-6\"/>"),
        // Alert triangle.
        symbol("iconCbnAlert",
            "<path d=\"M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z\"/>" +
            "<path d=\"M12 9.2v4.3\"/>" +
            "<path d=\"M12 16.8h.01\" stroke-width=\"2\"/>"),
        // Information circle.
        symbol("iconCbnInfo",
            "<circle cx=\"12\" cy=\"12\" r=\"9\"/>" +
            "<path d=\"M12 11.2v5\"/>" +
            "<path d=\"M12 7.9h.01\" stroke-width=\"2\"/>"),
        // Four-point sparkle with an accent spark: "normalize / polish".
        symbol("iconCbnSparkle",
            "<path d=\"M11 4.2 12.6 8.9 17.3 10.5 12.6 12.1 11 16.8 9.4 12.1 4.7 10.5 9.4 8.9z\"/>" +
            "<path d=\"M18.6 14.6v4\"/>" +
            "<path d=\"M16.6 16.6h4\"/>"),
        // Tree: a document with a sub-document (include sub-documents).
        symbol("iconCbnTree",
            "<rect x=\"3.5\" y=\"3.5\" width=\"7\" height=\"5\" rx=\"1.5\"/>" +
            "<rect x=\"13.5\" y=\"14.5\" width=\"7\" height=\"5\" rx=\"1.5\"/>" +
            "<path d=\"M7 8.5v7a2 2 0 0 0 2 2h4.5\"/>"),
        // Clock (elapsed time).
        symbol("iconCbnClock",
            "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/>" +
            "<path d=\"M12 7.5V12l3 1.8\"/>"),
        // Arrow right.
        symbol("iconCbnArrowRight",
            "<path d=\"M4.5 12h15\"/>" +
            "<path d=\"m13.5 6 6 6-6 6\"/>"),
        // Lock (encrypted notebook).
        symbol("iconCbnLock",
            "<rect x=\"5\" y=\"10.5\" width=\"14\" height=\"10\" rx=\"2.2\"/>" +
            "<path d=\"M8 10.5V7.8a4 4 0 0 1 8 0v2.7\"/>"),
        // Broom / brush: "apply".
        symbol("iconCbnWand",
            "<path d=\"m4.5 19.5 10-10\"/>" +
            "<path d=\"m12.4 7.6 1.6-1.6a1.6 1.6 0 0 1 2.3 0l1.7 1.7a1.6 1.6 0 0 1 0 2.3l-1.6 1.6z\"/>" +
            "<path d=\"M17.5 3.5v2M20.5 6.5h-2M20 12.5v1.6M13 3.5v1.6\"/>"),
        // Two linked nodes: "language mapping".
        symbol("iconCbnMap",
            "<circle cx=\"5.5\" cy=\"6.5\" r=\"2.2\"/>" +
            "<circle cx=\"18.5\" cy=\"17.5\" r=\"2.2\"/>" +
            "<path d=\"M7.7 8.2c3.2 2.6 6.6 1.6 8.6 4.2\"/>" +
            "<path d=\"m13.6 11.2 3 .9-.5-3.1\"/>"),
        // Plus.
        symbol("iconCbnPlus",
            "<path d=\"M12 5v14\"/>" +
            "<path d=\"M5 12h14\"/>")
    ].join("");

    return {
        SPRITE: SPRITE,
        // sprite ids the dialog/templates may reference
        IDS: [
            "iconCbLang", "iconCbnNotebook", "iconCbnDoc", "iconCbnDocs", "iconCbnFolder", "iconCbnSearch",
            "iconCbnCheck", "iconCbnClose", "iconCbnChevronRight", "iconCbnChevronDown", "iconCbnAlert",
            "iconCbnInfo", "iconCbnSparkle", "iconCbnTree", "iconCbnClock", "iconCbnArrowRight", "iconCbnLock",
            "iconCbnWand", "iconCbnMap", "iconCbnPlus"
        ]
    };
});

});
/* ---- src/dialog-html.js ---- */
__cbnDefine("cbn:dialog-html.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — dialog HTML templates (pure)
 *
 * Every piece of markup rendered inside the dialog is produced here from
 * plain data so it can be unit-tested without a DOM. All dynamic text goes
 * through core.escapeHtml; icons are <use> references to the plugin sprite.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./core.js"), require("./targets.js"));
    } else {
        root.CBNHtml = factory(root.CBNCore, root.CBNTargets);
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (core, targets) {
    "use strict";

    function esc(value) {
        return core.escapeHtml(value);
    }

    function svg(id, cls) {
        return "<svg class=\"cbn-svg" + (cls ? " " + cls : "") + "\" aria-hidden=\"true\" focusable=\"false\"><use xlink:href=\"#" + id + "\"></use></svg>";
    }

    function langLabel(lang, t) {
        return lang === "" ? t("noLanguage") : lang;
    }

    /* ---------------- targets summary ---------------- */

    function targetChips(model, t) {
        var html = "";
        model.notebooks.forEach(function (nb) {
            html += "<span class=\"cbn-chip cbn-chip--target" + (nb.closed ? " cbn-chip--muted" : "") + "\" title=\"" + esc(nb.name) + "\">" +
                svg("iconCbnNotebook") +
                "<span class=\"cbn-chip__text\">" + esc(nb.name) + "</span>" +
                "<span class=\"cbn-chip__meta\">" + esc(t("notebookLabel")) + "</span>" +
                "</span>";
        });
        model.docs.forEach(function (doc) {
            html += "<span class=\"cbn-chip cbn-chip--target\" title=\"" + esc(doc.title) + "\">" +
                svg("iconCbnDoc") +
                "<span class=\"cbn-chip__text\">" + esc(doc.title) + "</span>" +
                "</span>";
        });
        if (model.moreCount > 0) {
            html += "<span class=\"cbn-chip cbn-chip--more\">" + esc(core.formatMessage(t("moreTargets"), {count: model.moreCount})) + "</span>";
        }
        return html;
    }

    /* ---------------- stats ---------------- */

    function statChips(stats, selected, t, allowPick) {
        var html = "";
        stats.forEach(function (item) {
            var active = selected !== "" && item.lang === selected;
            var pick = allowPick !== false && item.lang !== "" && core.isValidLanguage(item.lang) ? " data-lang-pick=\"" + esc(item.lang) + "\"" : "";
            html += "<span class=\"cbn-chip cbn-chip--stat" + (active ? " cbn-chip--active" : "") + (item.lang === "" ? " cbn-chip--none" : "") + "\"" + pick + (pick ? " title=\"" + esc(t("pickStatHint")) + "\"" : "") + ">" +
                "<span class=\"cbn-chip__text\">" + esc(langLabel(item.lang, t)) + "</span>" +
                "<span class=\"cbn-chip__count\">" + item.count + "</span>" +
                "</span>";
        });
        return html;
    }

    /* ---------------- language picker ---------------- */

    function langButton(lang, selected, t) {
        var active = selected !== "" && lang === selected;
        var cls = "cbn-lang" + (active ? " cbn-lang--active" : "") + (core.isRenderLanguage(lang) ? " cbn-lang--render" : "");
        return "<button type=\"button\" class=\"" + cls + "\" data-lang=\"" + esc(lang) + "\" role=\"option\" aria-selected=\"" + (active ? "true" : "false") + "\" title=\"" + esc(lang) + "\">" +
            "<span class=\"cbn-lang__name\">" + esc(langLabel(lang, t)) + "</span>" +
            (active ? svg("iconCbnCheck", "cbn-lang__check") : "") + (core.isRenderLanguage(lang) ? svg("iconCbnWand", "cbn-lang__render") : "") +
            "</button>";
    }

    function langGroup(title, langs, selected, t) {
        if (!langs.length) {
            return "";
        }
        var html = "<div class=\"cbn-group\"><div class=\"cbn-group__title\">" + esc(title) + "</div><div class=\"cbn-langs\">";
        langs.forEach(function (lang) {
            html += langButton(lang, selected, t);
        });
        return html + "</div></div>";
    }

    // `view` comes from targets.filterLanguages(); `lists` is the full list.
    function pickerBody(view, lists, query, selected, t) {
        var html = "";
        if (view.matched) {
            if (view.matched.length) {
                html += langGroup(t("searchResults"), view.matched, selected, t);
            }
        } else {
            html += langGroup(t("commonLanguages"), view.common, selected, t);
            html += langGroup(t("moreLanguages"), view.extra, selected, t);
        }
        var q = String(query || "").trim();
        var lowerMatches = view.matched
            ? view.matched.some(function (l) { return l.toLowerCase() === q.toLowerCase(); })
            : targets.isKnownLanguage(q, lists);
        if (q && !lowerMatches) {
            if (core.isValidLanguage(q)) {
                html += "<button type=\"button\" class=\"cbn-custom\" data-custom=\"" + esc(q) + "\">" +
                    svg("iconCbnSparkle") + "<span>" + esc(core.formatMessage(t("useCustom"), {lang: q})) + "</span></button>";
            } else {
                html += "<div class=\"cbn-custom cbn-custom--invalid\">" + svg("iconCbnInfo") + "<span>" + esc(t("customInvalid")) + "</span></div>";
            }
        }
        if (!html) {
            html = "<div class=\"cbn-empty cbn-empty--small\">" + svg("iconCbnSearch") + "<span>" + esc(t("noMatches")) + "</span></div>";
        }
        return html;
    }

    function renderNoteHtml(lang, t) {
        return core.isRenderLanguage(lang) ? svg("iconCbnInfo", "cbn-render-note__icon") + "<span>" + esc(t("renderNote")) + "</span>" : "";
    }

    function selectionHtml(lang, t) {
        if (!lang) {
            return "<span class=\"cbn-selection__none\">" + esc(t("notChosen")) + "</span>";
        }
        return "<span class=\"cbn-selection__tag\">" + svg("iconCbLang") + "<span>" + esc(lang) + "</span></span>" +
            (core.isRenderLanguage(lang) ? "<span class=\"cbn-selection__note\">" + esc(t("renderNote")) + "</span>" : "");
    }

    function autoSelectionHtml(t) {
        return "<span class=\"cbn-selection__tag cbn-selection__tag--auto\">" + svg("iconCbnWand") + "<span>" + esc(t("modeAuto")) + "</span></span>";
    }

    function mapSelectionHtml(t, ruleCount) {
        var text = ruleCount > 0 ? core.formatMessage(t("mapRuleCount"), {count: ruleCount}) : t("mapNoRules");
        return "<span class=\"cbn-selection__tag cbn-selection__tag--auto\">" + svg("iconCbnMap") + "<span>" + esc(text) + "</span></span>";
    }

    /* ---------------- mode switch (fixed language / auto-detect / language map) ---------------- */

    function modeSwitchHtml(mode, autoAvailable, t) {
        var m = mode === "auto" ? "auto" : (mode === "mapped" ? "mapped" : "fixed");
        var fixedBtn = "<button type=\"button\" class=\"cbn-mode__btn" + (m === "fixed" ? " cbn-mode__btn--active" : "") + "\" data-mode=\"fixed\" role=\"tab\" aria-selected=\"" + (m === "fixed" ? "true" : "false") + "\">" +
            svg("iconCbLang") + "<span>" + esc(t("modeFixed")) + "</span></button>";
        var autoBtn = "<button type=\"button\" class=\"cbn-mode__btn" + (m === "auto" ? " cbn-mode__btn--active" : "") + "\" data-mode=\"auto\" role=\"tab\" aria-selected=\"" + (m === "auto" ? "true" : "false") + "\"" +
            (autoAvailable ? "" : " disabled title=\"" + esc(t("autoUnavailable")) + "\"") + ">" +
            svg("iconCbnWand") + "<span>" + esc(t("modeAuto")) + "</span></button>";
        var mapBtn = "<button type=\"button\" class=\"cbn-mode__btn" + (m === "mapped" ? " cbn-mode__btn--active" : "") + "\" data-mode=\"mapped\" role=\"tab\" aria-selected=\"" + (m === "mapped" ? "true" : "false") + "\">" +
            svg("iconCbnMap") + "<span>" + esc(t("modeMapped")) + "</span></button>";
        return "<div class=\"cbn-mode cbn-mode--3\" data-role=\"modes\" role=\"tablist\" aria-label=\"" + esc(t("targetLanguage")) + "\">" + fixedBtn + autoBtn + mapBtn + "</div>";
    }

    function autoPanelHtml(autoAvailable, t) {
        if (!autoAvailable) {
            return "<div class=\"cbn-auto__unavailable\">" + svg("iconCbnAlert") + "<span>" + esc(t("autoUnavailable")) + "</span></div>";
        }
        var points = ["autoPoint1", "autoPoint2", "autoPoint3", "autoPoint4"].map(function (key) {
            return "<li>" + svg("iconCbnCheck") + "<span>" + esc(t(key)) + "</span></li>";
        }).join("");
        return "<div class=\"cbn-auto__head\">" + svg("iconCbnSparkle", "cbn-auto__icon") +
            "<div class=\"cbn-auto__body\"><div class=\"cbn-auto__title\">" + esc(t("autoTitle")) + "</div>" +
            "<div class=\"cbn-auto__text\">" + esc(t("autoText")) + "</div></div></div>" +
            "<ul class=\"cbn-auto__points\">" + points + "</ul>";
    }

    /* ---------------- language map panel ---------------- */

    // Dynamic part of the map panel (everything below the textarea), so the
    // textarea itself is never re-created while the user types.
    // `model`: {errorText (already localized, "" when valid), savedDirty, savedFailed,
    //           hits, rules: [{from, to, count}]}
    function mapDynHtml(model, t) {
        var rules = model.rules || [];
        var errText = typeof model.errorText === "string" ? model.errorText : "";
        var html = "<div class=\"cbn-map__status\">";
        if (errText) {
            html += "<span class=\"cbn-map__error\" data-role=\"maperr\">" + svg("iconCbnAlert") + "<span>" + esc(errText) + "</span></span>";
        } else if (model.savedFailed) {
            html += "<span class=\"cbn-map__error\" data-role=\"maperr\">" + svg("iconCbnAlert") + "<span>" + esc(t("mapSaveFailed")) + "</span></span>";
        } else if (model.savedDirty) {
            html += "<span class=\"cbn-map__dirty\" data-role=\"mapdirty\">" + esc(t("mapUnsaved")) + "</span>";
        } else if (rules.length) {
            html += "<span class=\"cbn-map__saved\" data-role=\"mapsaved\">" + svg("iconCbnCheck") + "<span>" + esc(t("mapSaved")) + "</span></span>";
        }
        html += "</div>";
        var hasMatch = (model.hits || 0) > 0;
        if (!errText && rules.length) {
            html += "<div class=\"cbn-map__summary\" data-role=\"mapsummary\">" + esc(core.formatMessage(hasMatch ? t("mapSummary") : t("mapSummaryNone"), {hits: model.hits || 0, count: rules.length})) + "</div>";
            html += "<div class=\"cbn-chips cbn-map__rules\" data-role=\"maprules\">";
            rules.forEach(function (r) {
                html += "<span class=\"cbn-chip cbn-chip--stat cbn-chip--map" + (r.count > 0 ? "" : " cbn-chip--none") + "\">" +
                    "<span class=\"cbn-chip__text\">" + esc(r.from) + "</span>" + svg("iconCbnArrowRight", "cbn-map__arrow") +
                    "<span class=\"cbn-chip__text\">" + esc(r.to) + "</span><span class=\"cbn-chip__count\">" + r.count + "</span></span>";
            });
            html += "</div>";
        } else if (!errText) {
            html += "<div class=\"cbn-map__empty\" data-role=\"mapsummary\">" + svg("iconCbnInfo") + "<span>" + esc(t("mapEmptyHint")) + "</span></div>";
        }
        return html;
    }

    // Full map panel. `model`: mapDynHtml model + {draft, disabled}
    function mapPanelHtml(model, t) {
        var draft = typeof model.draft === "string" ? model.draft : "";
        return "<div class=\"cbn-map__head\">" + svg("iconCbnMap", "cbn-map__icon") +
            "<div class=\"cbn-map__body\"><div class=\"cbn-map__title\">" + esc(t("mapTitle")) + "</div>" +
            "<div class=\"cbn-map__text\">" + esc(t("mapText")) + "</div></div></div>" +
            "<textarea class=\"cbn-map__input\" data-role=\"mapinput\" rows=\"5\" spellcheck=\"false\" autocomplete=\"off\" wrap=\"off\"" +
            (model.disabled ? " disabled" : "") +
            " aria-label=\"" + esc(t("mapTitle")) + "\" placeholder=\"" + esc(t("mapPlaceholder")) + "\">" + esc(draft) + "</textarea>" +
            "<div class=\"cbn-map__dyn\" data-role=\"mapdyn\">" + mapDynHtml(model, t) + "</div>";
    }

    /* ---------------- body states ---------------- */

    function bodyHtml(state, model, t) {
        var html = "";
        if (state === "loading") {
            html += "<div class=\"cbn-skeleton\" aria-busy=\"true\">" +
                "<div class=\"cbn-skeleton__line cbn-skeleton__line--w60\"></div>" +
                "<div class=\"cbn-skeleton__line cbn-skeleton__line--w85\"></div>" +
                "<div class=\"cbn-skeleton__line cbn-skeleton__line--w40\"></div>" +
                "</div><div class=\"cbn-loading-text\">" + svg("iconCbnClock", "cbn-spin") + "<span>" + esc(t("loading")) + "</span></div>";
            return html;
        }
        if (state === "error") {
            html += "<div class=\"cbn-message cbn-message--error\">" + svg("iconCbnAlert") +
                "<div class=\"cbn-message__body\"><div class=\"cbn-message__title\">" + esc(model.title) + "</div>" +
                "<div class=\"cbn-message__text\">" + esc(model.text) + "</div></div></div>";
            return html;
        }
        if (state === "empty") {
            html += "<div class=\"cbn-empty\">" + svg("iconCbnInfo") +
                "<div class=\"cbn-empty__title\">" + esc(t("noneBlocks")) + "</div>" +
                "<div class=\"cbn-empty__text\">" + esc(model.hint || t("noneBlocksHint")) + "</div></div>";
            return html;
        }
        // ready: stats + picker
        var mode = model.mode === "auto" ? "auto" : (model.mode === "mapped" ? "mapped" : "fixed");
        var autoAvailable = model.autoAvailable !== false;
        var selection = mode === "auto" ? autoSelectionHtml(t) : (mode === "mapped" ? mapSelectionHtml(t, model.ruleCount || 0) : selectionHtml(model.selected, t));
        html += "<div class=\"cbn-section\">" +
            "<div class=\"cbn-section__head\"><span class=\"cbn-section__title\">" + esc(t("statsTitle")) + "</span>" +
            "<span class=\"cbn-section__meta\">" + esc(core.formatMessage(t("blocksCount"), {count: model.total})) + "</span></div>" +
            "<div class=\"cbn-chips cbn-chips--stats\" data-role=\"stats\">" + statChips(model.stats, mode === "fixed" ? model.selected : "", t, mode === "fixed") + "</div>" +
            "<div class=\"cbn-render-note\" data-role=\"rendernote\"" + (mode === "fixed" && core.isRenderLanguage(model.selected) ? "" : " hidden") + ">" + (mode === "fixed" ? renderNoteHtml(model.selected, t) : "") + "</div>" +
            "</div>";
        html += "<div class=\"cbn-section\">" +
            "<div class=\"cbn-section__head\"><span class=\"cbn-section__title\">" + esc(t("targetLanguage")) + "</span>" +
            "<span class=\"cbn-selection\" data-role=\"selection\">" + selection + "</span></div>" +
            modeSwitchHtml(mode, autoAvailable, t) +
            "<div class=\"cbn-fixed-panel\" data-role=\"fixedpanel\"" + (mode === "fixed" ? "" : " hidden") + ">" +
            "<div class=\"cbn-search\">" + svg("iconCbnSearch", "cbn-search__icon") +
            "<input type=\"text\" class=\"cbn-search__input\" data-role=\"search\" spellcheck=\"false\" autocomplete=\"off\" " +
            "placeholder=\"" + esc(t("searchPlaceholder")) + "\" aria-label=\"" + esc(t("searchPlaceholder")) + "\">" +
            "</div>" +
            "<div class=\"cbn-picker\" data-role=\"picker\" role=\"listbox\">" + model.pickerHtml + "</div>" +
            "</div>" +
            "<div class=\"cbn-auto-panel\" data-role=\"autopanel\"" + (mode === "auto" ? "" : " hidden") + ">" + autoPanelHtml(autoAvailable, t) + "</div>" +
            "<div class=\"cbn-map-panel\" data-role=\"mappanel\"" + (mode === "mapped" ? "" : " hidden") + ">" + mapPanelHtml(model.mapModel || {}, t) + "</div>" +
            "</div>";
        return html;
    }

    /* ---------------- results ---------------- */

    function failureItem(item, docTitle, t) {
        var detail = item.msg;
        if (item.kind === "read") {
            detail = t("failRead");
        } else if (item.kind === "missing") {
            detail = t("failMissing");
        } else if (item.kind === "parse") {
            detail = t("failParse");
        } else if (item.kind === "update") {
            detail = detail ? core.formatMessage(t("failUpdateDetail"), {msg: detail}) : t("failUpdate");
        }
        var name = core.formatMessage(t("failureItem"), {doc: docTitle, index: item.index});
        return "<li class=\"cbn-failure\"><span class=\"cbn-failure__name\">" + esc(name) + "</span>" +
            "<span class=\"cbn-failure__msg\">" + esc(detail) + "</span></li>";
    }

    function resultHtml(summary, titleOf, elapsedMs, t) {
        var auto = summary.mode === "auto";
        var mapped = summary.mode === "mapped";
        var ok = summary.failed === 0 && summary.pending === 0 && !summary.networkFailed;
        var undetermined = summary.undetermined || 0;
        var allSame = summary.updated === 0 && summary.skipped > 0 && undetermined === 0 && ok;
        var head = summary.networkFailed ? t("resultFailed") : (ok ? t("resultTitle") : t("resultPartial"));
        var tone = summary.networkFailed ? "error" : (ok ? "success" : "warn");
        var html = "<div class=\"cbn-result cbn-result--" + tone + "\">" +
            "<div class=\"cbn-result__head\">" + svg(summary.networkFailed ? "iconCbnAlert" : (ok ? "iconCbnCheck" : "iconCbnAlert")) +
            "<span class=\"cbn-result__title\">" + esc(head) + "</span>" +
            "<span class=\"cbn-result__elapsed\">" + svg("iconCbnClock") + esc(core.formatMessage(t("resultElapsed"), {seconds: (Math.max(0, elapsedMs) / 1000).toFixed(1)})) + "</span>" +
            "</div>";
        if (summary.networkFailed) {
            html += "<div class=\"cbn-message cbn-message--error\">" + svg("iconCbnAlert") + "<div class=\"cbn-message__body\">" +
                "<div class=\"cbn-message__text\">" + esc(t("errorNetwork")) + "</div></div></div>";
        }
        if (allSame) {
            var sameNote = auto ? t("autoNothingToChange") : (mapped ? t("mapNothingToChange") : core.formatMessage(t("alreadyTarget"), {lang: summary.lang}));
            html += "<div class=\"cbn-result__note\">" + esc(sameNote) + "</div>";
        }
        if (mapped) {
            html += "<div class=\"cbn-metrics\">" +
                "<div class=\"cbn-metric cbn-metric--ok\">" + svg("iconCbnCheck") + "<div class=\"cbn-metric__value\">" + summary.updated + "</div><div class=\"cbn-metric__label\">" + esc(t("resultUpdated")) + "</div></div>" +
                "<div class=\"cbn-metric cbn-metric--muted\">" + svg("iconCbnArrowRight") + "<div class=\"cbn-metric__value\">" + summary.skipped + "</div><div class=\"cbn-metric__label\">" + esc(t("resultSkippedMap")) + "</div></div>" +
                "<div class=\"cbn-metric" + (summary.failed ? " cbn-metric--bad" : " cbn-metric--muted") + "\">" + svg("iconCbnAlert") + "<div class=\"cbn-metric__value\">" + summary.failed + "</div><div class=\"cbn-metric__label\">" + esc(t("resultFailedCount")) + "</div></div>" +
                "</div>";
            if (summary.updatedByLanguage && summary.updatedByLanguage.length) {
                html += "<div class=\"cbn-dist\"><div class=\"cbn-group__title\">" + esc(t("autoDistTitle")) + "</div><div class=\"cbn-chips cbn-dist__chips\">";
                summary.updatedByLanguage.forEach(function (item) {
                    html += "<span class=\"cbn-chip cbn-chip--stat cbn-chip--dist\">" + svg("iconCbLang") + "<span class=\"cbn-chip__text\">" + esc(item.lang) + "</span><span class=\"cbn-chip__count\">" + item.count + "</span></span>";
                });
                html += "</div></div>";
            }
        } else if (auto) {
            html += "<div class=\"cbn-metrics cbn-metrics--4\">" +
                "<div class=\"cbn-metric cbn-metric--ok\">" + svg("iconCbnCheck") + "<div class=\"cbn-metric__value\">" + summary.updated + "</div><div class=\"cbn-metric__label\">" + esc(t("resultUpdated")) + "</div></div>" +
                "<div class=\"cbn-metric cbn-metric--muted\">" + svg("iconCbnArrowRight") + "<div class=\"cbn-metric__value\">" + summary.skipped + "</div><div class=\"cbn-metric__label\">" + esc(t("resultSkippedAuto")) + "</div></div>" +
                "<div class=\"cbn-metric cbn-metric--muted\">" + svg("iconCbnInfo") + "<div class=\"cbn-metric__value\">" + undetermined + "</div><div class=\"cbn-metric__label\">" + esc(t("resultUndetermined")) + "</div></div>" +
                "<div class=\"cbn-metric" + (summary.failed ? " cbn-metric--bad" : " cbn-metric--muted") + "\">" + svg("iconCbnAlert") + "<div class=\"cbn-metric__value\">" + summary.failed + "</div><div class=\"cbn-metric__label\">" + esc(t("resultFailedCount")) + "</div></div>" +
                "</div>";
            if (undetermined > 0) {
                html += "<div class=\"cbn-result__note\">" + esc(core.formatMessage(t("resultUndeterminedNote"), {count: undetermined})) + "</div>";
            }
            if (summary.updatedByLanguage && summary.updatedByLanguage.length) {
                html += "<div class=\"cbn-dist\"><div class=\"cbn-group__title\">" + esc(t("autoDistTitle")) + "</div><div class=\"cbn-chips cbn-dist__chips\">";
                summary.updatedByLanguage.forEach(function (item) {
                    html += "<span class=\"cbn-chip cbn-chip--stat cbn-chip--dist\">" + svg("iconCbLang") + "<span class=\"cbn-chip__text\">" + esc(item.lang) + "</span><span class=\"cbn-chip__count\">" + item.count + "</span></span>";
                });
                html += "</div></div>";
            }
        } else {
            html += "<div class=\"cbn-metrics\">" +
                "<div class=\"cbn-metric cbn-metric--ok\">" + svg("iconCbnCheck") + "<div class=\"cbn-metric__value\">" + summary.updated + "</div><div class=\"cbn-metric__label\">" + esc(t("resultUpdated")) + "</div></div>" +
                "<div class=\"cbn-metric cbn-metric--muted\">" + svg("iconCbnArrowRight") + "<div class=\"cbn-metric__value\">" + summary.skipped + "</div><div class=\"cbn-metric__label\">" + esc(t("resultSkipped")) + "</div></div>" +
                "<div class=\"cbn-metric" + (summary.failed ? " cbn-metric--bad" : " cbn-metric--muted") + "\">" + svg("iconCbnAlert") + "<div class=\"cbn-metric__value\">" + summary.failed + "</div><div class=\"cbn-metric__label\">" + esc(t("resultFailedCount")) + "</div></div>" +
                "</div>";
        }
        if (summary.pending > 0) {
            html += "<div class=\"cbn-result__note\">" + esc(core.formatMessage(t("resultPending"), {count: summary.pending})) + "</div>";
        }
        if (summary.failures && summary.failures.length) {
            html += "<div class=\"cbn-failures\"><div class=\"cbn-group__title\">" + esc(t("failureListTitle")) + "</div><ul class=\"cbn-failures__list\">";
            summary.failures.forEach(function (item) {
                html += failureItem(item, titleOf(item.rootId), t);
            });
            html += "</ul>";
            if (summary.failuresTotal > summary.failures.length) {
                html += "<div class=\"cbn-failures__more\">" + esc(core.formatMessage(t("failuresMore"), {shown: summary.failures.length, rest: summary.failuresTotal - summary.failures.length})) + "</div>";
            }
            html += "</div>";
        }
        return html + "</div>";
    }

    return {
        svg: svg,
        targetChips: targetChips,
        statChips: statChips,
        langButton: langButton,
        langGroup: langGroup,
        pickerBody: pickerBody,
        selectionHtml: selectionHtml,
        autoSelectionHtml: autoSelectionHtml,
        modeSwitchHtml: modeSwitchHtml,
        autoPanelHtml: autoPanelHtml,
        mapPanelHtml: mapPanelHtml,
        mapDynHtml: mapDynHtml,
        mapSelectionHtml: mapSelectionHtml,
        renderNoteHtml: renderNoteHtml,
        bodyHtml: bodyHtml,
        resultHtml: resultHtml,
        failureItem: failureItem
    };
});

});
/* ---- src/dialog.js ---- */
__cbnDefine("cbn:dialog.js", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — dialog controller
 *
 * Wraps a host `Dialog` instance (created by the caller) and drives the
 * engine through the states:
 *
 *   loading ──► ready ──► running ──► done
 *      │          │  ▲                  │
 *      ├──► error │  └── include-subdocs toggle reloads
 *      └──► empty
 *
 * The host dialog is created WITHOUT `disableClose`, but `destroy` is
 * guarded while a write batch is running (`beforeClose` on 3.9+, a wrapped
 * `destroy` for 3.5.x). All listeners live on elements inside the dialog.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./core.js"), require("./detect.js"), require("./engine.js"), require("./targets.js"), require("./dialog-html.js"));
    } else {
        root.CBNDialog = factory(root.CBNCore, root.CBNDetect, root.CBNEngine, root.CBNTargets, root.CBNHtml);
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (core, detect, engine, targets, html) {
    "use strict";

    var MAX_TARGET_CHIPS = 4;

    /* ---------------- tiny DOM helpers ---------------- */

    function q(rootEl, selector) {
        return rootEl && typeof rootEl.querySelector === "function" ? rootEl.querySelector(selector) : null;
    }

    function on(el, type, handler) {
        if (el && typeof el.addEventListener === "function") {
            el.addEventListener(type, handler);
        }
    }

    function setText(el, text) {
        if (el) {
            el.textContent = text;
        }
    }

    function setHidden(el, hidden) {
        if (el) {
            el.hidden = !!hidden;
            if (hidden) {
                el.setAttribute("hidden", "");
            } else {
                el.removeAttribute("hidden");
            }
        }
    }

    function closestFrom(target, selector) {
        if (!target || typeof target.closest !== "function") {
            return null;
        }
        return target.closest(selector);
    }

    /**
     * Create and show the dialog.
     * opts: {
     *   Dialog: constructor,            // host Dialog class
     *   api: {fetchSyncPost},           // kernel API (engine.post)
     *   t(key, params): string,         // i18n accessor
     *   targets: {notebookIds, docs, skipped},
     *   listLanguages?: string[],       // window.hljs.listLanguages()
     *   hljs?: object,                  // window.hljs (enables auto-detect)
     *   mapping?: [{from, to}],         // saved custom language mapping
     *   saveMapping?: (rules) => Promise, // persists the mapping (optional)
     *   readonly?: boolean,
     *   onClosed?: () => void
     * }
     * Returns a controller {forceClose(), isBusy(), getState()}.
     */
    function openDialog(opts) {
        var t = opts.t;
        var savedMapping = core.normalizeMapping(opts.mapping);
        var ctrl = {
            disposed: false,
            busy: false,
            token: 0,
            state: "loading",
            targets: opts.targets || {notebookIds: [], docs: [], skipped: 0},
            includeSubdocs: true,
            plan: null,
            data: null,
            notebooks: [],
            error: null,
            emptyHint: "",
            selected: "",
            mode: "fixed",
            query: "",
            hljs: opts.hljs && typeof opts.hljs.highlight === "function" && typeof opts.hljs.getLanguage === "function" ? opts.hljs : null,
            lists: targets.buildLanguageList(opts.listLanguages || []),
            readonly: !!opts.readonly,
            // language map (mode "mapped"): `mapping` is what is saved,
            // `mapText` the textarea draft, `mapDraft` its validation result.
            mapping: savedMapping,
            mapText: core.mappingToText(savedMapping),
            mapDraft: {ok: true, rules: savedMapping.slice()},
            mapSummary: null,
            mapPreview: null,
            mapDirty: false,
            mapSaveFailed: false,
            mapSaveTimer: null,
            mapSaveSeq: 0,
            saveMapping: typeof opts.saveMapping === "function" ? opts.saveMapping : null,
            model: {notebooks: [], docs: [], moreCount: 0, docsCount: 0, total: 0, stats: []},
            refs: null,
            refsProgress: null,
            run: null,
            hintFlash: null,
            hintTimer: null,
            dialog: null,
            closing: false,
            el: null
        };

        function esc(s) {
            return core.escapeHtml(s);
        }

        /* ---------------- model / target bar ---------------- */

        function computeModel() {
            var infos = {};
            ctrl.notebooks.forEach(function (n) { infos[n.id] = n; });
            var titles = {};
            if (ctrl.data && ctrl.data.docs) {
                ctrl.data.docs.forEach(function (d) {
                    titles[d.id] = d.content || d.hpath || d.id;
                });
            }
            ctrl.model.notebooks = ctrl.targets.notebookIds.map(function (id) {
                var info = infos[id];
                return {id: id, name: info ? info.name : id, closed: info ? !!info.closed : false};
            });
            ctrl.model.docs = ctrl.targets.docs.map(function (d) {
                return {id: d.id, title: titles[d.id] || d.title || d.id};
            });
            ctrl.model.docsCount = ctrl.data ? ctrl.data.docs.length : 0;
            ctrl.model.total = ctrl.data ? ctrl.data.total : 0;
            ctrl.model.stats = ctrl.data ? ctrl.data.stats : [];
        }

        function renderTargetbar() {
            var tb = ctrl.el.targetbar;
            if (!tb) {
                return;
            }
            computeModel();
            var nbs = ctrl.model.notebooks;
            var docs = ctrl.model.docs;
            var nbShown = nbs.slice(0, Math.min(nbs.length, 3));
            var docSlots = Math.max(0, MAX_TARGET_CHIPS - nbShown.length);
            if (nbs.length < MAX_TARGET_CHIPS && docs.length) {
                docSlots = Math.max(1, docSlots);
            }
            var docShown = docs.slice(0, docSlots);
            var more = (nbs.length - nbShown.length) + (docs.length - docShown.length);
            var counts = [];
            if (ctrl.data) {
                counts.push(core.formatMessage(t("docsCount"), {count: ctrl.model.docsCount}));
                counts.push(core.formatMessage(t("blocksCount"), {count: ctrl.model.total}));
            } else {
                if (nbs.length) {
                    counts.push(core.formatMessage(t("notebooksCount"), {count: nbs.length}));
                }
                if (docs.length) {
                    counts.push(core.formatMessage(t("docsCount"), {count: docs.length}));
                }
            }
            var markup = "<div class=\"cbn-targetbar__row\"><span class=\"cbn-targetbar__label\">" + esc(t("targetLabel")) + "</span>" +
                "<span class=\"cbn-targetbar__counts\">" + esc(counts.join(" · ")) + "</span></div>" +
                "<div class=\"cbn-chips\">" + html.targetChips({notebooks: nbShown, docs: docShown, moreCount: more}, t) + "</div>";
            if (ctrl.targets.docs.length) {
                var disabled = ctrl.busy || ctrl.state === "loading" ? " disabled" : "";
                markup += "<label class=\"cbn-toggle\"><input type=\"checkbox\" data-role=\"subdocs\"" +
                    (ctrl.includeSubdocs ? " checked" : "") + disabled + "><span class=\"cbn-switch\"></span>" +
                    "<span class=\"cbn-toggle__text\">" + esc(t("includeSubdocs")) + "</span>" +
                    "<span class=\"cbn-toggle__hint\">" + esc(t("includeSubdocsHint")) + "</span></label>";
            }
            tb.innerHTML = markup;
            var toggle = q(tb, "[data-role=\"subdocs\"]");
            on(toggle, "change", function () {
                if (ctrl.busy || ctrl.disposed) {
                    return;
                }
                ctrl.includeSubdocs = !!toggle.checked;
                beginLoad(true);
            });
        }

        function renderNotices() {
            var box = ctrl.el.notices;
            if (!box) {
                return;
            }
            var items = [];
            if (ctrl.readonly) {
                items.push({tone: "error", icon: "iconCbnAlert", text: t("readonlyNotice")});
            }
            if (ctrl.plan) {
                ctrl.plan.closed.forEach(function (nb) {
                    items.push({tone: "warn", icon: "iconCbnAlert", text: core.formatMessage(t("closedNotebook"), {name: nb.name})});
                });
                ctrl.plan.encrypted.forEach(function (nb) {
                    items.push({tone: "warn", icon: "iconCbnLock", text: core.formatMessage(t("encryptedWarning"), {name: nb.name})});
                });
            }
            if (ctrl.targets.skipped > 0) {
                items.push({tone: "warn", icon: "iconCbnInfo", text: core.formatMessage(t("skippedTargets"), {count: ctrl.targets.skipped})});
            }
            if (!items.length) {
                box.innerHTML = "";
                return;
            }
            box.innerHTML = items.map(function (item) {
                return "<div class=\"cbn-notice cbn-notice--" + item.tone + "\">" + html.svg(item.icon) + "<span>" + esc(item.text) + "</span></div>";
            }).join("");
        }

        /* ---------------- footer ---------------- */

        function flashHint(text) {
            var hint = ctrl.el && ctrl.el.hint;
            if (!hint) {
                return;
            }
            ctrl.hintFlash = text;
            setText(hint, text);
            if (ctrl.hintTimer) {
                clearTimeout(ctrl.hintTimer);
            }
            ctrl.hintTimer = setTimeout(function () {
                ctrl.hintTimer = null;
                ctrl.hintFlash = null;
                if (!ctrl.disposed) {
                    updateFooter();
                }
            }, 2600);
        }

        function updateFooter() {
            var el = ctrl.el;
            if (!el || !el.primary) {
                return;
            }
            var primary = el.primary;
            var ghost = el.ghost;
            var cancel = el.cancel;
            var hint = "";
            var pLabel = "";
            var pShow = true;
            var pDisabled = false;
            var pBusy = false;
            var gLabel = "";
            var gShow = false;
            var cLabel = t("cancel");
            var cShow = true;
            var cDisabled = false;

            if (ctrl.state === "loading") {
                pShow = false;
                hint = ctrl.refreshing ? t("refreshing") : t("loading");
            } else if (ctrl.state === "error") {
                pLabel = t("retry");
                cLabel = t("close");
            } else if (ctrl.state === "empty") {
                pShow = false;
                cLabel = t("close");
            } else if (ctrl.state === "ready") {
                var auto = ctrl.mode === "auto";
                var mapped = ctrl.mode === "mapped";
                pLabel = auto ? t("startAuto") : (mapped ? t("startMapped") : t("start"));
                if (auto) {
                    pDisabled = ctrl.readonly || !ctrl.hljs;
                    hint = pDisabled && !ctrl.readonly ? t("autoUnavailable") : "";
                } else if (mapped) {
                    var mapReady = ctrl.mapDraft.ok && ctrl.mapDraft.rules.length > 0;
                    var noMatch = mapReady && mapHits() === 0;
                    pDisabled = ctrl.readonly || !mapReady || noMatch;
                    if (!ctrl.readonly && !mapReady) {
                        hint = ctrl.mapDraft.ok ? t("mapNeedRules") : ctrl.mapErrorText || "";
                    } else if (!ctrl.readonly && noMatch) {
                        hint = t("mapNoMatch");
                    } else {
                        hint = "";
                    }
                } else {
                    pDisabled = ctrl.readonly || !ctrl.selected || !core.isValidLanguage(ctrl.selected);
                    hint = pDisabled && !ctrl.readonly ? t("pickLanguageHint") : "";
                }
            } else if (ctrl.state === "running") {
                pLabel = t("runningButton");
                pDisabled = true;
                pBusy = true;
                cDisabled = true;
                hint = progressCountsText(ctrl.run ? ctrl.run.progress : null);
            } else if (ctrl.state === "done") {
                pLabel = t("done");
                cShow = false;
                gLabel = t("retry");
                gShow = needsRetry(ctrl.run && ctrl.run.summary);
            }
            if (ctrl.hintFlash) {
                hint = ctrl.hintFlash;
            }
            setHidden(cancel, !cShow);
            cancel.disabled = cDisabled;
            cancel.textContent = cLabel;
            setHidden(ghost, !gShow);
            ghost.disabled = false;
            ghost.textContent = gLabel;
            setHidden(primary, !pShow);
            primary.disabled = pDisabled;
            if (pBusy) {
                primary.innerHTML = "<span class=\"cbn-spinner\" aria-hidden=\"true\"></span><span>" + esc(pLabel) + "</span>";
            } else {
                primary.textContent = pLabel;
            }
            setText(el.hint, hint);
        }

        function progressCountsText(p) {
            if (!p) {
                return "";
            }
            if (p.undetermined !== undefined) {
                return core.formatMessage(t("progressCountsAuto"), {updated: p.updated, skipped: p.skipped, undetermined: p.undetermined, failed: p.failed});
            }
            if (p.mode === "mapped") {
                return core.formatMessage(t("progressCountsMap"), {updated: p.updated, skipped: p.skipped, failed: p.failed});
            }
            return core.formatMessage(t("progressCounts"), {updated: p.updated, skipped: p.skipped, failed: p.failed});
        }

        function needsRetry(summary) {
            if (!summary) {
                return false;
            }
            return summary.failed > 0 || summary.pending > 0 || !!summary.networkFailed;
        }

        /* ---------------- body: ready state ---------------- */

        function pickerMarkup() {
            return html.pickerBody(targets.filterLanguages(ctrl.query, ctrl.lists), ctrl.lists, ctrl.query, ctrl.selected, t);
        }

        function updatePickerOnly() {
            if (!ctrl.refs || !ctrl.refs.picker) {
                return;
            }
            ctrl.refs.picker.innerHTML = pickerMarkup();
        }

        function updateReady() {
            if (ctrl.state !== "ready" || !ctrl.refs) {
                return;
            }
            var scroll = ctrl.refs.picker ? ctrl.refs.picker.scrollTop : 0;
            ctrl.refs.picker.innerHTML = pickerMarkup();
            if (ctrl.refs.picker) {
                ctrl.refs.picker.scrollTop = scroll;
            }
            applyModePanel();
            updateFooter();
        }

        // Show the panel of the current mode and refresh selection / stats / note.
        function applyModePanel() {
            var refs = ctrl.refs;
            if (!refs) {
                return;
            }
            var auto = ctrl.mode === "auto";
            var mapped = ctrl.mode === "mapped";
            var fixed = !auto && !mapped;
            if (refs.fixedpanel) {
                setHidden(refs.fixedpanel, !fixed);
            }
            if (refs.autopanel) {
                setHidden(refs.autopanel, !auto);
            }
            if (refs.mappanel) {
                setHidden(refs.mappanel, !mapped);
            }
            if (refs.modes) {
                var btns = refs.modes.querySelectorAll ? refs.modes.querySelectorAll("[data-mode]") : [];
                Array.prototype.forEach.call(btns, function (btn) {
                    var on = btn.getAttribute("data-mode") === ctrl.mode;
                    btn.classList.toggle("cbn-mode__btn--active", on);
                    btn.setAttribute("aria-selected", on ? "true" : "false");
                });
            }
            if (refs.selection) {
                refs.selection.innerHTML = auto ? html.autoSelectionHtml(t)
                    : (mapped ? html.mapSelectionHtml(t, ctrl.mapDraft.ok ? ctrl.mapDraft.rules.length : 0) : html.selectionHtml(ctrl.selected, t));
            }
            if (refs.stats) {
                // stats chips only offer a pick action in fixed mode
                refs.stats.innerHTML = html.statChips(ctrl.data ? ctrl.data.stats : [], fixed ? ctrl.selected : "", t, fixed);
                Array.prototype.forEach.call(refs.stats.querySelectorAll("[data-lang-pick]"), function (chip) {
                    if (!fixed) {
                        chip.removeAttribute("data-lang-pick");
                    }
                });
            }
            if (refs.rendernote) {
                refs.rendernote.innerHTML = fixed ? html.renderNoteHtml(ctrl.selected, t) : "";
                setHidden(refs.rendernote, !fixed || !core.isRenderLanguage(ctrl.selected));
            }
        }

        /* ---------------- language map ---------------- */

        // Localized text of the draft's validation error ("" when valid).
        function mapErrorTextOf(draft) {
            if (!draft || draft.ok) {
                return "";
            }
            var key = "mapErr" + draft.error.charAt(0).toUpperCase() + draft.error.slice(1);
            return core.formatMessage(t(key), {line: draft.line, key: draft.key || ""});
        }

        // Hit counts the run would use right now: the draft's preview while
        // the draft is unsaved, the saved map's summary otherwise.
        function mapHits() {
            if (!ctrl.mapDraft.ok) {
                return 0;
            }
            if (ctrl.mapDirty) {
                return ctrl.mapPreview ? ctrl.mapPreview.hits : 0;
            }
            return ctrl.mapSummary ? ctrl.mapSummary.hits : 0;
        }

        // Model for html.mapDynHtml / html.mapPanelHtml.
        function mapModel() {
            ctrl.mapErrorText = ctrl.mapDraft.ok ? "" : mapErrorTextOf(ctrl.mapDraft);
            var summary = ctrl.mapDraft.ok ? (ctrl.mapDirty ? ctrl.mapPreview : ctrl.mapSummary) : null;
            return {
                draft: ctrl.mapText,
                errorText: ctrl.mapErrorText,
                savedDirty: ctrl.mapDirty,
                savedFailed: ctrl.mapSaveFailed,
                hits: summary ? summary.hits : 0,
                rules: summary ? summary.rules : []
            };
        }

        // Validate the textarea draft, recompute the per-rule hit counts and
        // refresh the map panel's dynamic part (the textarea is left alone).
        function refreshMapDraft() {
            var draft = core.checkMappingDraft(ctrl.mapText, function (text) {
                return String(text).split("\n");
            });
            ctrl.mapDraft = draft;
            ctrl.mapDirty = !draft.ok || !core.sameMapping(draft.rules, ctrl.mapping);
            ctrl.mapPreview = null;
            if (draft.ok) {
                var stats = ctrl.data ? ctrl.data.stats : [];
                if (ctrl.mapDirty) {
                    ctrl.mapPreview = core.mappingSummary(stats, draft.rules);
                } else {
                    ctrl.mapSummary = core.mappingSummary(stats, draft.rules);
                }
            }
            var refs = ctrl.refs;
            if (refs && refs.mapdyn) {
                refs.mapdyn.innerHTML = html.mapDynHtml(mapModel(), t);
            }
            if (refs && refs.mapinput) {
                refs.mapinput.setAttribute("aria-invalid", draft.ok ? "false" : "true");
            }
            applyModePanel();
            updateFooter();
        }

        // Save the draft (when valid and changed) through opts.saveMapping.
        function persistMapping() {
            if (ctrl.mapSaveTimer) {
                clearTimeout(ctrl.mapSaveTimer);
                ctrl.mapSaveTimer = null;
            }
            if (ctrl.readonly || ctrl.closing) {
                return;
            }
            if (!ctrl.mapDraft.ok || !ctrl.mapDirty || !ctrl.saveMapping) {
                return;
            }
            var rules = ctrl.mapDraft.rules.map(function (r) { return {from: r.from, to: r.to}; });
            var seq = ++ctrl.mapSaveSeq;
            var done = function (ok) {
                if (ctrl.disposed || ctrl.closing || seq !== ctrl.mapSaveSeq) {
                    return;
                }
                if (!ok) {
                    ctrl.mapSaveFailed = true;
                } else {
                    ctrl.mapping = rules;
                    ctrl.mapSaveFailed = false;
                    ctrl.mapDirty = !core.sameMapping(ctrl.mapDraft.rules, ctrl.mapping);
                    if (!ctrl.mapDirty) {
                        ctrl.mapSummary = core.mappingSummary(ctrl.data ? ctrl.data.stats : [], ctrl.mapping);
                        ctrl.mapPreview = null;
                    }
                }
                var refs = ctrl.refs;
                if (refs && refs.mapdyn) {
                    refs.mapdyn.innerHTML = html.mapDynHtml(mapModel(), t);
                }
                applyModePanel();
                updateFooter();
            };
            try {
                Promise.resolve(ctrl.saveMapping(rules)).then(function () {
                    done(true);
                }, function () {
                    done(false);
                });
            } catch (e) {
                done(false);
            }
        }

        function bindMapPanel() {
            var refs = ctrl.refs;
            if (!refs || !refs.mapinput) {
                return;
            }
            on(refs.mapinput, "input", function () {
                ctrl.mapText = refs.mapinput.value;
                ctrl.mapSaveFailed = false;
                refreshMapDraft();
                if (ctrl.mapSaveTimer) {
                    clearTimeout(ctrl.mapSaveTimer);
                }
                // debounce: validate live, save shortly after typing pauses;
                // a valid draft is also saved when the run starts, the mode
                // is left or the dialog closes (persistMapping).
                if (ctrl.mapDraft.ok && ctrl.mapDirty) {
                    ctrl.mapSaveTimer = setTimeout(function () {
                        ctrl.mapSaveTimer = null;
                        persistMapping();
                    }, 1500);
                }
            });
            on(refs.mapinput, "blur", function () {
                if (ctrl.mapDraft.ok && ctrl.mapDirty) {
                    persistMapping();
                }
            });
        }

        function setMode(mode) {
            if (ctrl.busy || ctrl.state !== "ready") {
                return;
            }
            if (mode !== "auto" && mode !== "fixed" && mode !== "mapped") {
                return;
            }
            if (mode === "auto" && !ctrl.hljs) {
                flashHint(t("autoUnavailable"));
                return;
            }
            if (ctrl.mode === mode) {
                return;
            }
            // Leaving the map mode: a valid draft is saved right away.
            if (ctrl.mode === "mapped" && ctrl.mapDraft.ok && ctrl.mapDirty) {
                persistMapping();
            }
            ctrl.mode = mode;
            updateReady();
        }

        function choose(lang) {
            if (ctrl.busy || ctrl.state !== "ready") {
                return;
            }
            if (!core.isValidLanguage(lang)) {
                return;
            }
            var keepFocus = ctrl.refs && ctrl.refs.picker && ctrl.refs.picker.contains(document.activeElement);
            ctrl.selected = lang;
            updateReady();
            if (keepFocus && ctrl.refs && ctrl.refs.picker) {
                var active = q(ctrl.refs.picker, "[data-lang=\"" + lang.replace(/"/g, "\\\"") + "\"]") || q(ctrl.refs.picker, "[data-custom]");
                if (active && typeof active.focus === "function") {
                    active.focus();
                }
            }
        }

        function bindReady() {
            var refs = ctrl.refs;
            if (!refs) {
                return;
            }
            // Enter in the textarea must not submit the dialog.
            on(refs.mappanel, "keydown", function (e) {
                if (e.key === "Enter" && e.target && e.target.getAttribute && e.target.getAttribute("data-role") === "mapinput") {
                    e.stopPropagation();
                }
            });
            on(refs.modes, "click", function (e) {
                var btn = closestFrom(e.target, "[data-mode]");
                if (!btn || btn.disabled) {
                    return;
                }
                setMode(btn.getAttribute("data-mode") || "");
            });
            on(refs.picker, "click", function (e) {
                var btn = closestFrom(e.target, "[data-lang],[data-custom]");
                if (!btn || btn.disabled) {
                    return;
                }
                choose(btn.getAttribute("data-lang") || btn.getAttribute("data-custom") || "");
            });
            on(refs.picker, "keydown", function (e) {
                if (e.key !== "ArrowDown" && e.key !== "ArrowUp") {
                    return;
                }
                var btns = Array.prototype.slice.call(refs.picker.querySelectorAll("button"));
                var idx = btns.indexOf(document.activeElement);
                if (idx === -1) {
                    return;
                }
                e.preventDefault();
                var next = idx + (e.key === "ArrowDown" ? 1 : -1);
                if (next >= 0 && next < btns.length) {
                    btns[next].focus();
                }
            });
            on(refs.stats, "click", function (e) {
                var chip = closestFrom(e.target, "[data-lang-pick]");
                if (chip) {
                    choose(chip.getAttribute("data-lang-pick") || "");
                }
            });
            on(refs.search, "input", function () {
                ctrl.query = refs.search.value;
                updatePickerOnly();
            });
            on(refs.search, "keydown", function (e) {
                if (e.isComposing) {
                    return;
                }
                if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    var text = refs.search.value.trim();
                    if (!text) {
                        return;
                    }
                    var view = targets.filterLanguages(text, ctrl.lists);
                    var pick = view.matched && view.matched.length ? view.matched[0] : null;
                    if (!pick && !targets.isKnownLanguage(text, ctrl.lists) && core.isValidLanguage(text)) {
                        pick = text;
                    }
                    if (pick) {
                        choose(pick);
                    }
                } else if (e.key === "ArrowDown") {
                    var first = refs.picker ? refs.picker.querySelector("button") : null;
                    if (first) {
                        e.preventDefault();
                        first.focus();
                    }
                } else if (e.key === "Escape" && refs.search.value) {
                    refs.search.value = "";
                    ctrl.query = "";
                    updatePickerOnly();
                    e.preventDefault();
                    e.stopPropagation();
                }
            });
        }

        function renderReady() {
            var body = ctrl.el.body;
            var stats = ctrl.data ? ctrl.data.stats : [];
            // Hit counts depend on the current scope; recompute them for the
            // saved map (an unsaved draft keeps its own state).
            if (ctrl.mapDraft.ok && !ctrl.mapDirty) {
                ctrl.mapSummary = core.mappingSummary(stats, ctrl.mapping);
            } else if (ctrl.mapDraft.ok) {
                ctrl.mapPreview = core.mappingSummary(stats, ctrl.mapDraft.rules);
            }
            ctrl.mapErrorText = ctrl.mapDraft.ok ? "" : mapErrorTextOf(ctrl.mapDraft);
            body.innerHTML = html.bodyHtml("ready", {
                total: ctrl.data ? ctrl.data.total : 0,
                stats: stats,
                selected: ctrl.selected,
                mode: ctrl.mode,
                autoAvailable: !!ctrl.hljs,
                pickerHtml: pickerMarkup(),
                ruleCount: ctrl.mapDraft.ok ? ctrl.mapDraft.rules.length : 0,
                mapModel: mapModel()
            }, t);
            ctrl.refs = {
                stats: q(body, "[data-role=\"stats\"]"),
                selection: q(body, "[data-role=\"selection\"]"),
                picker: q(body, "[data-role=\"picker\"]"),
                search: q(body, "[data-role=\"search\"]"),
                rendernote: q(body, "[data-role=\"rendernote\"]"),
                modes: q(body, "[data-role=\"modes\"]"),
                fixedpanel: q(body, "[data-role=\"fixedpanel\"]"),
                autopanel: q(body, "[data-role=\"autopanel\"]"),
                mappanel: q(body, "[data-role=\"mappanel\"]"),
                mapinput: q(body, "[data-role=\"mapinput\"]"),
                mapdyn: q(body, "[data-role=\"mapdyn\"]")
            };
            bindReady();
            bindMapPanel();
            applyModePanel();
        }

        /* ---------------- body: progress / result ---------------- */

        function progressMarkup() {
            return "<div class=\"cbn-progress\">" +
                "<div class=\"cbn-progress__top\">" +
                "<span class=\"cbn-progress__stage\"><span class=\"cbn-spinner\" aria-hidden=\"true\"></span><span data-role=\"pstage\"></span></span>" +
                "<span class=\"cbn-progress__detail\" data-role=\"pdetail\"></span></div>" +
                "<div class=\"cbn-progress__bar\"><div class=\"cbn-progress__fill\" data-role=\"pfill\"></div></div>" +
                "<div class=\"cbn-progress__counts\" data-role=\"pcounts\"></div></div>";
        }

        function updateProgress(p) {
            var r = ctrl.refsProgress;
            if (!r) {
                return;
            }
            setText(r.stage, p.stage === "writing" ? t("writing") : t("reading"));
            setText(r.detail, core.formatMessage(t("progressDetail"), {done: p.processed, total: p.total}));
            if (r.fill && r.fill.style) {
                r.fill.style.width = (p.total > 0 ? Math.min(100, Math.round((p.processed / p.total) * 100)) : 0) + "%";
            }
            setText(r.counts, progressCountsText(p));
            if (ctrl.el && ctrl.el.hint && !ctrl.hintFlash) {
                setText(ctrl.el.hint, progressCountsText(p));
            }
        }

        function titleOf(rootId) {
            var docs = ctrl.data && ctrl.data.docs ? ctrl.data.docs : [];
            for (var i = 0; i < docs.length; i++) {
                if (docs[i].id === rootId) {
                    return docs[i].content || docs[i].hpath || rootId || t("failureUnknownDoc");
                }
            }
            return rootId || t("failureUnknownDoc");
        }

        function renderBodyState() {
            var body = ctrl.el && ctrl.el.body;
            if (!body) {
                return;
            }
            ctrl.refs = null;
            ctrl.refsProgress = null;
            if (ctrl.state === "loading") {
                body.innerHTML = html.bodyHtml("loading", {}, t);
            } else if (ctrl.state === "error") {
                body.innerHTML = html.bodyHtml("error", ctrl.error || {title: "", text: ""}, t);
            } else if (ctrl.state === "empty") {
                body.innerHTML = html.bodyHtml("empty", {hint: ctrl.emptyHint}, t);
            } else if (ctrl.state === "ready") {
                renderReady();
            } else if (ctrl.state === "running") {
                body.innerHTML = progressMarkup();
                ctrl.refsProgress = {
                    stage: q(body, "[data-role=\"pstage\"]"),
                    detail: q(body, "[data-role=\"pdetail\"]"),
                    fill: q(body, "[data-role=\"pfill\"]"),
                    counts: q(body, "[data-role=\"pcounts\"]")
                };
                var run = ctrl.run;
                updateProgress(run ? run.progress : {stage: "reading", processed: 0, total: 0, updated: 0, skipped: 0, failed: 0});
            } else if (ctrl.state === "done") {
                var run2 = ctrl.run;
                body.innerHTML = run2 && run2.summary
                    ? html.resultHtml(run2.summary, titleOf, run2.elapsed, t)
                    : "";
            }
        }

        function renderAll() {
            renderTargetbar();
            renderNotices();
            renderBodyState();
            updateFooter();
        }

        /* ---------------- loading ---------------- */

        function describeError(error) {
            var msg = "";
            if (!error) {
                msg = t("errorNetwork");
            } else if (error.network) {
                msg = t("errorNetwork");
            } else if (error.truncated) {
                msg = t("errorTruncated");
            } else if (error.empty) {
                msg = t("errorNoTarget");
            } else if (error.msg) {
                msg = core.formatMessage(t("errorQuery"), {msg: error.msg});
            } else {
                msg = core.formatMessage(t("errorGeneric"), {msg: "code " + (error.code == null ? -1 : error.code)});
            }
            return {title: t("errorTitle"), text: msg};
        }

        function fail(error) {
            ctrl.error = describeError(error);
            ctrl.data = null;
            ctrl.state = "error";
            renderAll();
        }

        function beginLoad(isRefresh) {
            var token = ++ctrl.token;
            ctrl.refreshing = !!isRefresh;
            ctrl.error = null;
            ctrl.emptyHint = "";
            ctrl.state = "loading";
            if (isRefresh) {
                ctrl.data = null;
            }
            renderAll();
            engine.fetchNotebooks(opts.api).then(function (nbRes) {
                if (ctrl.disposed || ctrl.closing || token !== ctrl.token) {
                    return;
                }
                if (!nbRes.ok) {
                    fail(nbRes.error);
                    return;
                }
                ctrl.notebooks = nbRes.notebooks;
                var plan = targets.buildPlan(ctrl.targets, ctrl.includeSubdocs, ctrl.notebooks);
                ctrl.plan = plan;
                renderTargetbar();
                renderNotices();
                if (plan.empty) {
                    ctrl.data = null;
                    if (plan.closed.length) {
                        ctrl.state = "empty";
                        ctrl.emptyHint = core.formatMessage(t("closedNotebook"), {name: plan.closed[0].name});
                    } else {
                        fail({empty: true});
                        return;
                    }
                    renderAll();
                    return;
                }
                return engine.loadTargetData(opts.api, plan).then(function (res) {
                    if (ctrl.disposed || ctrl.closing || token !== ctrl.token) {
                        return;
                    }
                    if (!res.ok) {
                        fail(res.error);
                        return;
                    }
                    ctrl.data = res;
                    if (res.total <= 0) {
                        ctrl.emptyHint = "";
                        ctrl.state = "empty";
                    } else {
                        ctrl.state = "ready";
                    }
                    renderAll();
                });
            });
        }

        /* ---------------- running ---------------- */

        function retryBlocks() {
            var run = ctrl.run;
            var summary = run && run.summary;
            var blocks = ctrl.data ? ctrl.data.blocks : [];
            if (!summary) {
                return blocks;
            }
            var wanted = {};
            (summary.failedIds || []).forEach(function (id) { wanted[id] = true; });
            (summary.pendingIds || []).forEach(function (id) { wanted[id] = true; });
            return blocks.filter(function (row) { return wanted[row.id]; });
        }

        // Target language of one block in auto mode. Called by the engine
        // with the block's DOM string; "" leaves the block untouched
        // (counted as undetermined, or a parse failure for a broken DOM).
        function autoTarget(dom) {
            return detect.targetForDOM(dom, ctrl.hljs);
        }

        // Target language of one block in language-map mode. Called by the
        // engine with the DOM string, the row and the block's current
        // language; null leaves the block untouched (counted as skipped).
        function mappedTarget(dom, row, current) {
            var rules = ctrl.mapDraft && ctrl.mapDraft.ok ? ctrl.mapDraft.rules : ctrl.mapping;
            return core.mapLanguage(rules, current);
        }

        function startRun(blocks, modeOverride) {
            if (ctrl.busy || ctrl.disposed) {
                return;
            }
            if (ctrl.state !== "ready" && ctrl.state !== "done") {
                return;
            }
            var mode = modeOverride === "auto" || modeOverride === "fixed" || modeOverride === "mapped" ? modeOverride : ctrl.mode;
            var auto = mode === "auto";
            var mapped = mode === "mapped";
            if (auto) {
                if (!ctrl.hljs) {
                    return;
                }
            } else if (mapped) {
                if (!ctrl.mapDraft.ok || !ctrl.mapDraft.rules.length) {
                    return;
                }
            } else if (!ctrl.selected || !core.isValidLanguage(ctrl.selected)) {
                return;
            }
            // `blocks` is passed explicitly (all blocks, or the failed/pending
            // subset on retry). An empty explicit list is a no-op, not "all".
            var list = blocks != null ? blocks : (ctrl.data ? ctrl.data.blocks : []);
            if (!list.length) {
                return;
            }
            if (mapped) {
                // The rules about to run are the ones that should persist.
                persistMapping();
            }
            var token = ++ctrl.token;
            ctrl.busy = true;
            ctrl.state = "running";
            ctrl.hintFlash = null;
            ctrl.run = {
                mode: mode,
                lang: auto || mapped ? "" : ctrl.selected,
                start: Date.now(),
                elapsed: 0,
                summary: null,
                progress: {stage: "reading", mode: mode, processed: 0, total: list.length, updated: 0, skipped: 0, failed: 0, undetermined: auto ? 0 : undefined}
            };
            renderTargetbar();
            renderNotices();
            renderBodyState();
            updateFooter();
            var alive = function () {
                return !ctrl.disposed && !ctrl.closing && token === ctrl.token;
            };
            var target = auto ? autoTarget : (mapped ? mappedTarget : ctrl.selected);
            engine.applyLanguage(opts.api, list, target, {
                mode: mapped ? "mapped" : undefined,
                batchSize: opts.batchSize,
                isAlive: alive,
                onProgress: function (p) {
                    if (!alive()) {
                        return;
                    }
                    if (mapped && p && p.mode === undefined) {
                        p = Object.assign({}, p, {mode: "mapped"});
                    }
                    ctrl.run.progress = p;
                    updateProgress(p);
                }
            }).then(function (summary) {
                if (!alive() || !summary) {
                    return;
                }
                ctrl.busy = false;
                ctrl.run.summary = summary;
                ctrl.run.elapsed = Date.now() - ctrl.run.start;
                ctrl.state = "done";
                renderTargetbar();
                renderBodyState();
                updateFooter();
            });
        }

        /* ---------------- dialog lifecycle ---------------- */

        var titleHtml = "<span class=\"cbn-title\">" + html.svg("iconCbLang") + "<span>" + esc(t("normalizeCodeLang")) + "</span></span>";
        var shell = "<div class=\"cbn-root\">" +
            "<div class=\"cbn-targetbar\" data-role=\"targetbar\"></div>" +
            "<div class=\"cbn-notices\" data-role=\"notices\"></div>" +
            "<div class=\"cbn-body\" data-role=\"body\"></div>" +
            "<div class=\"cbn-footer\">" +
            "<span class=\"cbn-footer__hint\" data-role=\"hint\"></span>" +
            "<button type=\"button\" class=\"cbn-btn cbn-btn--ghost\" data-role=\"ghost\" hidden></button>" +
            "<button type=\"button\" class=\"cbn-btn cbn-btn--ghost\" data-role=\"cancel\"></button>" +
            "<button type=\"button\" class=\"cbn-btn cbn-btn--primary\" data-role=\"primary\"></button>" +
            "</div></div>";

        var dialog = new opts.Dialog({
            title: titleHtml,
            content: shell,
            containerClassName: "cbn-dialog",
            // The host writes the width as an inline style (auto unless given)
            // and recomputes it on resize, so pass the width here instead of
            // relying on the stylesheet alone.
            width: "min(600px, 92vw)",
            beforeClose: function () {
                return !ctrl.busy;
            },
            destroyCallback: function () {
                onDestroyed();
            }
        });
        ctrl.dialog = dialog;

        var rawDestroy = dialog.destroy.bind(dialog);
        dialog.destroy = function (o) {
            if (ctrl.busy && !ctrl.disposed) {
                flashHint(t("busyCloseHint"));
                return;
            }
            return rawDestroy(o);
        };

        var rootEl = dialog.element || document;
        ctrl.el = {
            root: q(rootEl, ".cbn-root"),
            targetbar: q(rootEl, "[data-role=\"targetbar\"]"),
            notices: q(rootEl, "[data-role=\"notices\"]"),
            body: q(rootEl, "[data-role=\"body\"]"),
            hint: q(rootEl, "[data-role=\"hint\"]"),
            ghost: q(rootEl, "[data-role=\"ghost\"]"),
            cancel: q(rootEl, "[data-role=\"cancel\"]"),
            primary: q(rootEl, "[data-role=\"primary\"]")
        };

        function requestClose() {
            if (ctrl.busy) {
                flashHint(t("busyCloseHint"));
                return;
            }
            if (ctrl.mapDraft && ctrl.mapDraft.ok && ctrl.mapDirty) {
                persistMapping();
            }
            // stop any late response from touching the closing dialog
            ctrl.closing = true;
            ctrl.token++;
            try {
                dialog.destroy();
            } catch (e) {
                // ignore
            }
        }

        function onDestroyed() {
            ctrl.disposed = true;
            ctrl.busy = false;
            ctrl.token++;
            if (ctrl.hintTimer) {
                clearTimeout(ctrl.hintTimer);
                ctrl.hintTimer = null;
            }
            if (ctrl.mapSaveTimer) {
                clearTimeout(ctrl.mapSaveTimer);
                ctrl.mapSaveTimer = null;
            }
            ctrl.refs = null;
            ctrl.refsProgress = null;
            if (typeof opts.onClosed === "function") {
                try {
                    opts.onClosed();
                } catch (e) {
                    // ignore
                }
            }
        }

        on(ctrl.el.cancel, "click", requestClose);
        on(ctrl.el.ghost, "click", function () {
            if (ctrl.state === "done") {
                startRun(retryBlocks(), ctrl.run && ctrl.run.mode);
            }
        });
        on(ctrl.el.primary, "click", function () {
            if (ctrl.state === "error") {
                beginLoad(false);
            } else if (ctrl.state === "ready") {
                startRun(ctrl.data ? ctrl.data.blocks : [], ctrl.mode);
            } else if (ctrl.state === "done") {
                requestClose();
            }
        });

        beginLoad(false);

        return {
            forceClose: function () {
                ctrl.disposed = true;
                ctrl.busy = false;
                ctrl.token++;
                try {
                    rawDestroy();
                } catch (e) {
                    // ignore
                }
            },
            isBusy: function () {
                return ctrl.busy;
            },
            getState: function () {
                return ctrl.state;
            }
        };
    }

    return {
        openDialog: openDialog
    };
});

});
/* ---- src/i18n-fallback.js ---- */
__cbnDefine("cbn:i18n-fallback.js", function (module, exports, require) {
// GENERATED by scripts/build.mjs from i18n/en.json — do not edit by hand.
/* global module */
module.exports = {
    "normalizeCodeLang": "Normalize Code Block Languages",
    "menuPlugin": "Normalize code block languages…",
    "notebookLabel": "Notebook",
    "targetLabel": "Scope",
    "moreTargets": "+${count} more",
    "includeSubdocs": "Include sub-documents",
    "includeSubdocsHint": "When off, only the selected document is processed",
    "loading": "Reading code blocks in the target…",
    "refreshing": "Recounting…",
    "noneBlocks": "No code blocks to process here",
    "noneBlocksHint": "No code blocks were found in the selected notebooks or documents. Try another target.",
    "readonlyNotice": "The workspace is read-only, so code blocks cannot be modified.",
    "closedNotebook": "Notebook “${name}” is closed. Open it first and try again.",
    "encryptedWarning": "Notebook “${name}” is encrypted; its code blocks may not be readable.",
    "statsTitle": "Code blocks to process",
    "blocksCount": "${count} code blocks",
    "docsCount": "${count} documents",
    "noLanguage": "No language",
    "targetLanguage": "Target language",
    "notChosen": "Not chosen yet",
    "searchPlaceholder": "Search or type a language, e.g. python",
    "commonLanguages": "Common",
    "moreLanguages": "More",
    "useCustom": "Use “${lang}”",
    "customInvalid": "A language name may contain only letters, digits and _ + # . -, must start with a letter or digit and be at most 32 characters long.",
    "noMatches": "No matching languages",
    "start": "Apply",
    "retry": "Retry",
    "close": "Close",
    "cancel": "Cancel",
    "done": "Done",
    "runningButton": "Working…",
    "reading": "Reading code blocks…",
    "writing": "Updating code blocks…",
    "progressDetail": "Processed ${done} / ${total}",
    "progressCounts": "Updated ${updated} · Skipped ${skipped} · Failed ${failed}",
    "resultTitle": "Finished",
    "resultPartial": "Partially finished",
    "resultFailed": "Could not finish",
    "resultUpdated": "Updated",
    "resultSkipped": "Already in target language",
    "resultFailedCount": "Failed",
    "resultElapsed": "Took ${seconds} s",
    "resultPending": "${count} code blocks were not processed (connection lost or stopped). You can try again later.",
    "alreadyTarget": "All code blocks are already “${lang}”. Nothing to change.",
    "failureListTitle": "Code blocks that failed",
    "failureItem": "${doc} · code block ${index}",
    "failureUnknownDoc": "Unknown document",
    "failRead": "Could not read the code block",
    "failParse": "Unrecognized code block structure",
    "failMissing": "Code block no longer exists or is inaccessible",
    "failUpdate": "Failed to update",
    "failuresMore": "Only the first ${shown} are listed; ${rest} more are not shown.",
    "errorGeneric": "Operation failed: ${msg}",
    "errorNetwork": "Cannot reach the SiYuan kernel. Please try again later.",
    "errorQuery": "Failed to query code blocks: ${msg}",
    "errorTruncated": "The target contains too many code blocks to read at once.",
    "errorNoTarget": "Nothing to process. Right-click a notebook, a document or a multi-selection in the document tree and try again.",
    "errorNoEditor": "No document is open. Right-click a target in the document tree instead.",
    "renderNote": "Saved as a render node drawn by the front end",
    "searchResults": "Search results",
    "failUpdateDetail": "Failed to update: ${msg}",
    "notebooksCount": "${count} notebooks",
    "skippedTargets": "${count} selected items could not be recognized and were ignored.",
    "pickLanguageHint": "Choose a target language first",
    "busyCloseHint": "Updating code blocks — please wait until it finishes before closing.",
    "pickStatHint": "Click to select this language",
    "errorTitle": "Unable to load targets",
    "modeFixed": "Fixed language",
    "modeAuto": "Auto-detect",
    "autoTitle": "Detect languages automatically",
    "autoText": "Read each code block and write back the language that best matches its content.",
    "autoPoint1": "Confident matches are switched to that language; blocks already in it stay as they are",
    "autoPoint2": "Blocks that cannot be judged stay unchanged and are counted as “Undetermined”",
    "autoPoint3": "Tool output, build logs and other non-code text are marked plaintext",
    "autoPoint4": "Blocks already using a render language such as mermaid or echarts are kept",
    "autoUnavailable": "The syntax highlighting component is unavailable, so auto-detection cannot run.",
    "startAuto": "Detect & apply",
    "resultSkippedAuto": "Already matched",
    "resultUndetermined": "Undetermined",
    "resultUndeterminedNote": "${count} code blocks could not be identified and were left unchanged.",
    "autoNothingToChange": "Every code block already uses its best-matching language.",
    "progressCountsAuto": "Updated ${updated} · Skipped ${skipped} · Undetermined ${undetermined} · Failed ${failed}",
    "autoDistTitle": "Languages applied",
    "modeMapped": "Language map",
    "mapTitle": "Rewrite languages by mapping",
    "mapText": "Source languages are looked up in the map: matching blocks switch to the mapped language, all others stay untouched. One rule per line as “source = target”; rules are kept in the plugin data and loaded next time.",
    "mapPlaceholder": "One rule per line, e.g.\njs = javascript\nshell = bash",
    "mapSummary": "${hits} code blocks match the map (${count} rules)",
    "mapSummaryNone": "${count} rules, none of them matches a code block in scope",
    "mapRuleCount": "${count} rules",
    "mapNoRules": "No rules yet",
    "mapEmptyHint": "No rules yet. Write one “source = target” rule per line above, e.g. js = javascript.",
    "mapUnsaved": "Unsaved changes",
    "mapSaved": "Saved",
    "mapSaveFailed": "Could not save the map; changes apply to this dialog only.",
    "mapErrFormat": "Line ${line}: expected “source = target”.",
    "mapErrInvalidFrom": "Line ${line}: invalid source language name (letters, digits and _ + # . -, at most 32 characters).",
    "mapErrInvalidTo": "Line ${line}: invalid target language name (letters, digits and _ + # . -, at most 32 characters).",
    "mapErrSelf": "Line ${line}: source and target are the same, so the rule does nothing.",
    "mapErrDuplicate": "Line ${line}: source “${key}” is already mapped, merge the rules.",
    "startMapped": "Apply map",
    "mapNeedRules": "Add mapping rules first",
    "mapNoMatch": "No code blocks in scope match the mapping rules.",
    "resultSkippedMap": "Not in map",
    "mapNothingToChange": "Every mapped code block already has its target language.",
    "progressCountsMap": "Updated ${updated} · Skipped ${skipped} · Failed ${failed}"
};

});
/* ---- src/plugin.js ---- */
__cbnDefine("plugin", function (module, exports, require) {
/*
 * siyuan-codeblock-lang-normalizer — plugin entry class
 *
 * Entry points (all through the public Plugin API):
 *   - document tree context menu → Plugins → "Normalize code block languages…"
 *     (notebook, document, multi-selection; sub-documents optional)
 *   - top bar button  → current document
 *   - command         → current document (default hotkey ⌥⌘L)
 *
 * Three modes in the dialog: fixed language, auto-detect, and a custom
 * language map (rules persisted through `loadData` / `saveData`).
 *
 * Every note change goes through kernel APIs (`/api/query/sql`,
 * `/api/block/getBlockDOMs`, `/api/block/batchUpdateBlock`).
 *
 * `scripts/build.mjs` bundles this file together with the local modules
 * (core, detect, engine, targets, dialog-html, dialog, icons) into the root
 * `index.js` that SiYuan loads.
 */
const {Plugin, Dialog, getActiveEditor, getAllEditor, showMessage, fetchSyncPost} = require("siyuan");
const core = require("cbn:core.js");
const targetsMod = require("cbn:targets.js");
const icons = require("cbn:icons.js");
const {openDialog} = require("cbn:dialog.js");
const ICONS_SPRITE = icons.SPRITE;

class CodeBlockLangNormalizer extends Plugin {
    constructor(options) {
        super(options);
        this.disposed = false;
        this._dialogCtrl = null;
        this._topBarButton = null;
        this._onDocTreeMenu = this._handleDocTreeMenu.bind(this);
        // Custom language mapping, persisted with the plugin's own data file
        // (`this.saveData("langMapping", rules)` / `this.loadData`).
        this._mapping = [];
        this._mappingSaveChain = Promise.resolve();
    }

    onload() {
        this.disposed = false;
        try {
            this.addIcons(ICONS_SPRITE);
        } catch (e) {
            console.error(`${this.name}: addIcons failed`, e);
        }
        try {
            Promise.resolve(this.loadData("langMapping")).then((data) => {
                if (this.disposed) {
                    return;
                }
                var rules = Array.isArray(data) ? data : (data && Array.isArray(data.rules) ? data.rules : []);
                this._mapping = core.normalizeMapping(rules);
            }, (e) => {
                console.error(`${this.name}: loadData(langMapping) failed`, e);
            });
        } catch (e) {
            console.error(`${this.name}: loadData failed`, e);
        }
        try {
            this.addCommand({
                langKey: "normalizeCodeLang",
                hotkey: "⌥⌘L",
                callback: () => {
                    this._openForActiveDoc();
                }
            });
        } catch (e) {
            console.error(`${this.name}: addCommand failed`, e);
        }
        try {
            this.eventBus.on("open-menu-doctree", this._onDocTreeMenu);
        } catch (e) {
            console.error(`${this.name}: eventBus.on failed`, e);
        }
    }

    onLayoutReady() {
        if (this.disposed || this._topBarButton) {
            return;
        }
        try {
            this._topBarButton = this.addTopBar({
                icon: "iconCbLang",
                title: this._t("normalizeCodeLang"),
                position: "right",
                callback: () => {
                    this._openForActiveDoc();
                }
            }) || null;
        } catch (e) {
            console.error(`${this.name}: addTopBar failed`, e);
        }
    }

    onunload() {
        this.disposed = true;
        // The document tree listener lives on the plugin's own EventBus.
        try {
            this.eventBus.off("open-menu-doctree", this._onDocTreeMenu);
        } catch (e) {
            // ignore
        }
        // Close our dialog. A running write batch is not cancelled: requests
        // already sent to the kernel cannot be undone; the engine stops
        // before sending the next batch (its isAlive() returns false).
        if (this._dialogCtrl) {
            try {
                this._dialogCtrl.forceClose();
            } catch (e) {
                // ignore
            }
            this._dialogCtrl = null;
        }
        // The host removes top bar icons on unload as well; do it here too so
        // a partial unload stays clean.
        try {
            if (this._topBarButton && typeof this._topBarButton.remove === "function") {
                this._topBarButton.remove();
            }
        } catch (e) {
            // ignore
        }
        this._topBarButton = null;
    }

    /* ------------------------------------------------------------------ */
    /* i18n                                                                */
    /* ------------------------------------------------------------------ */

    _t(key, params) {
        var dict = this.i18n || {};
        var text = dict[key];
        if (typeof text !== "string" || !text) {
            text = FALLBACK_I18N[key] || key;
        }
        // Templates with ${…} are formatted by the caller; plain lookups
        // (t("key")) must return the raw string.
        return params ? core.formatMessage(text, params) : text;
    }

    /* ------------------------------------------------------------------ */
    /* custom language mapping persistence                                 */
    /* ------------------------------------------------------------------ */

    // Persist the mapping rules; calls are serialized so the last write wins
    // even when several saves are triggered quickly.
    _saveMapping(rules) {
        var normalized = core.normalizeMapping(rules);
        this._mapping = normalized;
        var self = this;
        this._mappingSaveChain = this._mappingSaveChain.then(function () {
            if (self.disposed) {
                return;
            }
            return self.saveData("langMapping", normalized);
        }, function () {
            if (self.disposed) {
                return;
            }
            return self.saveData("langMapping", normalized);
        });
        return this._mappingSaveChain;
    }

    /* ------------------------------------------------------------------ */
    /* entry points                                                        */
    /* ------------------------------------------------------------------ */

    _handleDocTreeMenu(event) {
        if (this.disposed) {
            return;
        }
        try {
            var detail = event && event.detail;
            if (!detail || !detail.menu || typeof detail.menu.addItem !== "function") {
                return;
            }
            var targets = targetsMod.targetsFromMenu(detail);
            if (!targets.notebookIds.length && !targets.docs.length) {
                return;
            }
            var self = this;
            detail.menu.addItem({
                label: this._t("menuPlugin"),
                icon: "iconCbLang",
                click: function () {
                    self._openDialogForTargets(targets);
                }
            });
        } catch (e) {
            console.error(`${this.name}: open-menu-doctree handler failed`, e);
        }
    }

    _activeDoc() {
        try {
            var editor = null;
            try {
                editor = getActiveEditor();
            } catch (e) {
                editor = null;
            }
            if (!editor) {
                try {
                    var all = getAllEditor();
                    editor = all && all.length ? all[0] : null;
                } catch (e) {
                    editor = null;
                }
            }
            return targetsMod.targetsFromEditor(editor);
        } catch (e) {
            return null;
        }
    }

    _openForActiveDoc() {
        if (this.disposed) {
            return;
        }
        var targets = this._activeDoc();
        if (!targets) {
            showMessage(this._t("errorNoEditor"), 4000, "info");
            return;
        }
        this._openDialogForTargets(targets);
    }

    _openDialogForTargets(targets) {
        if (this.disposed) {
            return;
        }
        // Only one dialog at a time: a second trigger is ignored while the
        // first dialog is still open.
        if (this._dialogCtrl) {
            return;
        }
        if (!targets || (!targets.notebookIds.length && !targets.docs.length)) {
            showMessage(this._t("errorNoTarget"), 4000, "info");
            return;
        }
        var listLanguages = [];
        var hljsLib = null;
        try {
            if (typeof window !== "undefined" && window.hljs && typeof window.hljs.listLanguages === "function") {
                listLanguages = window.hljs.listLanguages() || [];
            }
        } catch (e) {
            listLanguages = [];
        }
        try {
            // The host highlight.js instance powers auto-detection. Only use
            // it when the scoring API (highlight + getLanguage) is present.
            if (typeof window !== "undefined" && window.hljs && typeof window.hljs.highlight === "function" && typeof window.hljs.getLanguage === "function") {
                hljsLib = window.hljs;
            }
        } catch (e) {
            hljsLib = null;
        }
        var readonly = false;
        try {
            readonly = !!(typeof window !== "undefined" && window.siyuan && window.siyuan.config && window.siyuan.config.readonly);
        } catch (e) {
            readonly = false;
        }
        var self = this;
        try {
            this._dialogCtrl = openDialog({
                Dialog: Dialog,
                api: {
                    fetchSyncPost: function (url, data) {
                        return fetchSyncPost(url, data);
                    }
                },
                t: function (key, params) {
                    return self._t(key, params);
                },
                targets: targets,
                listLanguages: listLanguages,
                hljs: hljsLib,
                mapping: this._mapping,
                saveMapping: function (rules) {
                    return self._saveMapping(rules);
                },
                readonly: readonly,
                onClosed: function () {
                    self._dialogCtrl = null;
                }
            });
        } catch (e) {
            console.error(`${this.name}: failed to open dialog`, e);
            this._dialogCtrl = null;
            showMessage(this._t("errorGeneric", {msg: String(e && e.message ? e.message : e)}), 5000, "error");
        }
    }
}

module.exports = CodeBlockLangNormalizer;

});
module.exports = __cbnRequire("plugin");
})();
