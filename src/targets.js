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
