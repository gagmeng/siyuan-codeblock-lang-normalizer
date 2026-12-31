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
