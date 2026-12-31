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
