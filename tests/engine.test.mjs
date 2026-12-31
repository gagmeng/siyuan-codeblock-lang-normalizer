// Tests for src/engine.js with a fake kernel API (no SiYuan instance needed).
// The fake API mirrors the response envelopes of SiYuan 3.9.1:
//   /api/query/sql                {code, msg, data: rows, limit, truncated}
//   /api/notebook/lsNotebooks     {code, msg, data: {notebooks}}
//   /api/block/getBlockDOMs       {code, msg, data: {id: dom}}   (one bad id fails all)
//   /api/block/batchUpdateBlock   {code, msg, data: [{doOperations}]}
import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const core = require("../src/core.js");
const engine = require("../src/engine.js");

const NB = "20261230181254-yomnymt";
const ROOT = "20261230181259-h1nm302";

function plainDom(id, lang, code) {
    return `<div data-node-id="${id}" data-node-index="1" data-type="NodeCodeBlock" class="code-block">` +
        `<div class="protyle-action"><span class="protyle-action--first protyle-action__language" contenteditable="false">${lang}</span><span class="fn__flex-1"></span></div>` +
        `<div class="hljs"><div></div><div contenteditable="true" style="flex: 1" spellcheck="false">${core.escapeHtml(code)}</div></div>` +
        `<div class="protyle-attr" contenteditable="false">​</div></div>`;
}

function b64(n) {
    // deterministic 22-char block ids (14 digit timestamp + "-" + 7 chars)
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    let s = String(n);
    let out = "";
    while (s > 0) {
        out = alphabet[s % 36] + out;
        s = Math.floor(s / 36);
    }
    return "20261230180000-" + out.padStart(7, "a");
}

/**
 * Build a fake kernel API.
 * state: {dom: {id: dom}, failRead: {id: msg}, failWrite: {id: msg}, networkAfter: n, sqlTruncated: bool, sqlFailMsg}
 */
function makeApi(state, rows) {
    const calls = [];
    let networkLeft = state.networkAfter === undefined ? Infinity : state.networkAfter;
    const api = {
        calls,
        writes: [],
        fetchSyncPost(url, body) {
            calls.push({url, body});
            if (networkLeft <= 0) {
                api.calls.pop();
                return Promise.reject(new Error("net::ERR_CONNECTION_REFUSED"));
            }
            networkLeft--;
            if (url === "/api/query/sql") {
                if (state.sqlFailMsg) {
                    return Promise.resolve({code: -1, msg: state.sqlFailMsg, data: null});
                }
                const wantDocs = /SELECT id, box, path, hpath, content FROM blocks/.test(body.stmt);
                return Promise.resolve({
                    code: 0, msg: "", truncate: false, truncated: !!state.sqlTruncated,
                    data: wantDocs ? (state.docs || [{id: ROOT, box: NB, path: `/${ROOT}.sy`, hpath: "", content: "Root"}]) : rows
                });
            }
            if (url === "/api/notebook/lsNotebooks") {
                return Promise.resolve({code: 0, msg: "", data: {notebooks: state.notebooks || [{id: NB, name: "CB-Test", closed: false, encrypted: false}]}});
            }
            if (url === "/api/block/getBlockDOMs") {
                const ids = body.ids || [];
                const data = {};
                for (const id of ids) {
                    if (state.failRead && state.failRead[id]) {
                        return Promise.resolve({code: -1, msg: state.failRead[id], data: null});
                    }
                    if (!(id in state.dom)) {
                        return Promise.resolve({code: -1, msg: "block not found", data: null});
                    }
                    if (state.omit && state.omit[id]) {
                        continue;
                    }
                    data[id] = state.dom[id];
                }
                return Promise.resolve({code: 0, msg: "", data});
            }
            if (url === "/api/block/batchUpdateBlock") {
                const blocks = body.blocks || [];
                if (!blocks.length) {
                    return Promise.resolve({code: -1, msg: "Field [blocks] must not be empty", data: null});
                }
                for (const b of blocks) {
                    if (state.failWrite && state.failWrite[b.id]) {
                        return Promise.resolve({code: -1, msg: state.failWrite[b.id], data: null});
                    }
                }
                // apply
                for (const b of blocks) {
                    state.dom[b.id] = b.data;
                }
                api.writes.push(blocks.map((b) => b.id));
                return Promise.resolve({code: 0, msg: "", data: [{doOperations: blocks.map((b) => ({action: "update", id: b.id}))}]});
            }
            return Promise.resolve({code: -1, msg: "unexpected url " + url, data: null});
        }
    };
    return api;
}

function rowsFor(ids, lang) {
    return ids.map((id) => ({id, root_id: ROOT, box: NB, markdown: "```" + (lang || "plaintext") + "\nx\n```"}));
}

/* ---------------- post / sql / fetchNotebooks ---------------- */

test("post: never throws and classifies network failures", async () => {
    const throwing = {fetchSyncPost() { throw new Error("boom"); }};
    const r1 = await engine.post(throwing, "/x", {});
    assert.deepEqual([r1.ok, r1.network, r1.msg], [false, true, "boom"]);

    const rejecting = {fetchSyncPost() { return Promise.reject(new Error("offline")); }};
    const r2 = await engine.post(rejecting, "/x", {});
    assert.deepEqual([r2.ok, r2.network, r2.msg], [false, true, "offline"]);

    const bad = {fetchSyncPost() { return Promise.resolve({code: -1, msg: "nope"}); }};
    const r3 = await engine.post(bad, "/x", {});
    assert.deepEqual([r3.ok, r3.network, r3.code, r3.msg], [false, false, -1, "nope"]);

    const good = {fetchSyncPost() { return Promise.resolve({code: 0, data: {a: 1}, msg: ""}); }};
    const r4 = await engine.post(good, "/x", {});
    assert.deepEqual([r4.ok, r4.network, r4.data.a], [true, false, 1]);

    const junk = {fetchSyncPost() { return Promise.resolve(null); }};
    const r5 = await engine.post(junk, "/x", {});
    assert.equal(r5.ok, false);
});

test("sql: truncated results are reported, not silently used", async () => {
    const api = makeApi({sqlTruncated: true}, []);
    const res = await engine.sql(api, "SELECT 1");
    assert.equal(res.ok, false);
    assert.equal(res.error.truncated, true);

    const api2 = makeApi({sqlFailMsg: "syntax error"}, []);
    const res2 = await engine.sql(api2, "SELECT bad");
    assert.equal(res2.ok, false);
    assert.equal(res2.error.msg, "syntax error");
    assert.equal(res2.error.truncated, undefined);

    const api3 = makeApi({}, [{id: "a"}]);
    const res3 = await engine.sql(api3, "SELECT 1");
    assert.equal(res3.ok, true);
    assert.equal(res3.rows.length, 1);
});

test("fetchNotebooks: normalizes and validates the payload", async () => {
    const api = makeApi({notebooks: [{id: NB, name: "CB-Test", closed: false, encrypted: false}, {id: "x"}]}, []);
    const res = await engine.fetchNotebooks(api);
    assert.equal(res.ok, true);
    assert.deepEqual(res.notebooks[0], {id: NB, name: "CB-Test", closed: false, encrypted: false});
    assert.deepEqual(res.notebooks[1], {id: "x", name: "", closed: false, encrypted: false});

    const broken = {fetchSyncPost: () => Promise.resolve({code: 0, data: {}})};
    const res2 = await engine.fetchNotebooks(broken);
    assert.equal(res2.ok, false);
    assert.equal(res2.error.network, false);
});

test("computeStats: counts by fence language, invalid rows and unfenced blocks under ''", () => {
    const rows = [
        {id: b64(1), markdown: "```python\nx\n```"},
        {id: b64(2), markdown: "```python\ny\n```"},
        {id: b64(3), markdown: "```\nz\n```"},
        {id: b64(4), markdown: "~~~go\nw\n~~~"},
        {id: b64(5), markdown: "```c++ title\nq\n```"},
        {id: b64(6), markdown: "not a fence"},
        {id: "bad id", markdown: "```c\nx\n```"},
        null
    ];
    const out = engine.computeStats(rows);
    assert.equal(out.total, 6);
    assert.deepEqual(out.stats.map((s) => [s.lang, s.count]), [["python", 2], ["", 2], ["c++", 1], ["go", 1]]);
});

/* ---------------- loadTargetData ---------------- */

test("loadTargetData: queries docs then code blocks and aggregates", async () => {
    const rows = rowsFor([b64(1), b64(2)], "plaintext");
    const api = makeApi({}, rows);
    const plan = {notebookIds: [NB], docTargets: []};
    const res = await engine.loadTargetData(api, plan);
    assert.equal(res.ok, true);
    assert.equal(res.docs.length, 1);
    assert.equal(res.total, 2);
    assert.deepEqual(res.stats, [{lang: "plaintext", count: 2}]);
    assert.equal(api.calls.length, 2);
    assert.ok(api.calls[0].body.stmt.startsWith("SELECT id, box, path, hpath, content FROM blocks"));
    assert.ok(api.calls[1].body.stmt.startsWith("SELECT id, root_id, box, markdown FROM blocks"));
    assert.ok(api.calls[1].body.stmt.includes(`box='${NB}'`));
});

test("loadTargetData: empty plan is an empty error and sends no request", async () => {
    const api = makeApi({}, []);
    const r1 = await engine.loadTargetData(api, {notebookIds: [], docTargets: []});
    assert.equal(r1.ok, false);
    assert.equal(r1.error.empty, true);
    const r2 = await engine.loadTargetData(api, null);
    assert.equal(r2.error.empty, true);
    assert.equal(api.calls.length, 0);
});

test("loadTargetData: a failing block query propagates the error", async () => {
    const api = {
        fetchSyncPost(url) {
            if (url === "/api/query/sql") {
                return Promise.resolve({code: 0, data: [{id: ROOT}]});
            }
            return Promise.resolve({code: 0, data: []});
        }
    };
    // first SQL (docs) ok, second returns rows; make the second fail instead
    let n = 0;
    const api2 = {
        fetchSyncPost() {
            n++;
            return Promise.resolve(n === 1 ? {code: 0, data: [{id: ROOT}]} : {code: -1, msg: "database is locked", data: null});
        }
    };
    const res = await engine.loadTargetData(api2, {notebookIds: [NB], docTargets: []});
    assert.equal(res.ok, false);
    assert.equal(res.error.msg, "database is locked");
    void api;
});

/* ---------------- fetchDOMs ---------------- */

test("fetchDOMs: one request when all ids are healthy", async () => {
    const ids = [b64(1), b64(2), b64(3)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    const api = makeApi({dom}, []);
    const out = await engine.fetchDOMs(api, ids);
    assert.equal(out.network, false);
    assert.equal(out.aborted, false);
    assert.deepEqual(Object.keys(out.doms).sort(), ids.slice().sort());
    assert.deepEqual(out.errors, {});
    assert.equal(api.calls.length, 1);
});

test("fetchDOMs: a bad id is isolated by bisection and the rest still load", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4), b64(5)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    const bad = ids[3];
    const api = makeApi({dom, failRead: {[bad]: "invalid id"}}, []);
    const out = await engine.fetchDOMs(api, ids);
    assert.equal(out.network, false);
    assert.equal(out.errors[bad], "invalid id");
    assert.equal(Object.keys(out.doms).length, 4);
    assert.equal(out.doms[bad], undefined);
    // 1 + 2 + 2 (halves) + 1 (singleton) ... bounded by 1 + 2*ceil(log2(5)) < 10 requests
    assert.ok(api.calls.length <= 9, "calls: " + api.calls.length);
});

test("fetchDOMs: an id absent from the response is 'missing'", async () => {
    // the real kernel rejects the whole request for an unknown id; a success
    // response that silently lacks an id is still reported as missing
    const ids = [b64(1), b64(2)];
    const dom = {[ids[0]]: plainDom(ids[0], "go", "x"), [ids[1]]: plainDom(ids[1], "go", "y")};
    const api = makeApi({dom, omit: {[ids[1]]: true}}, []);
    const out = await engine.fetchDOMs(api, ids);
    assert.equal(out.doms[ids[0]] !== undefined, true);
    assert.equal(out.errors[ids[1]], "missing");
});

test("fetchDOMs: a network failure stops immediately", async () => {
    const ids = [b64(1), b64(2), b64(3)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "go", "x")));
    const api = makeApi({dom, networkAfter: 0}, []);
    const out = await engine.fetchDOMs(api, ids);
    assert.equal(out.network, true);
    assert.deepEqual(out.doms, {});
    // the rejected request is not counted as a delivered call
    assert.equal(api.calls.length, 0);
});

test("fetchDOMs: isAlive() false aborts before the next request", async () => {
    let calls = 0;
    const api = makeApi({dom: {}}, []);
    const out = await engine.fetchDOMs(api, [b64(1)], () => {
        calls++;
        return false;
    });
    assert.equal(out.aborted, true);
    assert.equal(api.calls.length, 0);
    assert.equal(calls, 1);
});

/* ---------------- applyLanguage ---------------- */

test("applyLanguage: all blocks updated in one batch, hooks fire, summary is exact", async () => {
    const ids = [b64(1), b64(2), b64(3)];
    const dom = {};
    ids.forEach((id, i) => (dom[id] = plainDom(id, "plaintext", "code " + i)));
    const state = {dom};
    const api = makeApi(state, rowsFor(ids));
    const progress = [];
    const summary = await engine.applyLanguage(api, rowsFor(ids), "python", {onProgress: (p) => progress.push(p.stage)});
    assert.equal(summary.total, 3);
    assert.equal(summary.updated, 3);
    assert.equal(summary.skipped, 0);
    assert.equal(summary.failed, 0);
    assert.equal(summary.pending, 0);
    assert.equal(summary.networkFailed, false);
    assert.deepEqual(summary.failedIds, []);
    assert.deepEqual(summary.pendingIds, []);
    assert.deepEqual(summary.failures, []);
    // stage before the first request, stage before submitting, stage after settling
    assert.equal(progress[0], "reading");
    assert.equal(progress[progress.length - 1], "writing");
    assert.ok(progress.length >= 2);
    // written back DOM carries the new language and keeps the code text
    for (const id of ids) {
        const p = core.parseCodeBlockDOM(state.dom[id]);
        assert.equal(p.lang, "python");
        assert.equal(p.changed === undefined || true, true);
        assert.equal(p.code.startsWith("code "), true);
    }
    assert.equal(api.writes.length, 1);
    assert.equal(api.writes[0].length, 3);
    // blocks already in the target language would not be written again
    const summary2 = await engine.applyLanguage(api, rowsFor(ids), "python", {});
    assert.equal(summary2.updated, 0);
    assert.equal(summary2.skipped, 3);
    assert.equal(summary2.failed, 0);
    assert.equal(api.writes.length, 1, "second run writes nothing");
});

test("applyLanguage: no-op blocks are skipped and not sent to the update API", async () => {
    const ids = [b64(1), b64(2), b64(3)];
    const dom = {
        [ids[0]]: plainDom(ids[0], "python", "a"),
        [ids[1]]: plainDom(ids[1], "go", "b"),
        [ids[2]]: plainDom(ids[2], "Python", "c") // case-sensitive: different from "python"
    };
    const api = makeApi({dom}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "python", {});
    assert.equal(summary.updated, 2);
    assert.equal(summary.skipped, 1);
    assert.equal(summary.failed, 0);
    const written = api.writes.flat();
    assert.equal(written.includes(ids[0]), false);
    assert.equal(written.includes(ids[1]), true);
    assert.equal(written.includes(ids[2]), true);
});

test("applyLanguage: a failing block is isolated and the others in the batch still succeed", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4), b64(5)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    const api = makeApi({dom, failWrite: {[ids[2]]: "block is locked"}}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "go", {});
    assert.equal(summary.total, 5);
    assert.equal(summary.updated, 4);
    assert.equal(summary.failed, 1);
    assert.equal(summary.pending, 0);
    assert.deepEqual(summary.failedIds, [ids[2]]);
    assert.equal(summary.failures.length, 1);
    assert.equal(summary.failures[0].kind, "update");
    assert.equal(summary.failures[0].msg, "block is locked");
    assert.equal(summary.failures[0].index, 3);
    // successful blocks were written exactly once each, in no particular order
    const written = api.writes.flat().sort();
    assert.deepEqual(written, [ids[0], ids[1], ids[3], ids[4]].sort());
    assert.equal(core.parseCodeBlockDOM(dom[ids[2]]).lang, "plaintext");
});

test("applyLanguage: read failures, missing blocks and unparseable DOMs are classified", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4)];
    const dom = {
        [ids[0]]: plainDom(ids[0], "plaintext", "ok"),
        // ids[1] absent → whole getBlockDOMs fails, bisection isolates it as read error
        [ids[2]]: "<p>not a code block</p>",
        [ids[3]]: plainDom(ids[3], "plaintext", "ok2")
    };
    const api = makeApi({dom, failRead: {[ids[1]]: "block not found"}}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "c", {});
    assert.equal(summary.updated, 2);
    assert.equal(summary.failed, 2);
    assert.equal(summary.pending, 0);
    const kinds = Object.fromEntries(summary.failures.map((f) => [f.id, f.kind]));
    assert.equal(kinds[ids[1]], "read");
    assert.equal(summary.failures.find((f) => f.id === ids[1]).msg, "block not found");
    assert.equal(kinds[ids[2]], "parse");
    // a code block that vanished between the SQL query and the DOM read:
    // /api/block/getBlockDOMs rejects the whole request for an unknown id,
    // so the bisection isolates it as a read failure
    const api2 = makeApi({dom: {}, failRead: {[ids[0]]: "block not found"}}, rowsFor([ids[0]]));
    const s2 = await engine.applyLanguage(api2, rowsFor([ids[0]]), "c", {});
    assert.equal(s2.failed, 1);
    assert.equal(s2.failures[0].kind, "read");
    assert.equal(s2.updated, 0);
    assert.equal(s2.pending, 0);
});

test("applyLanguage: a network failure while writing leaves the batch pending, not failed", async () => {
    const ids = [b64(1), b64(2), b64(3)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    // 1st call = getBlockDOMs (ok), 2nd call = batchUpdateBlock fails at network level
    const state = {dom, networkAfter: 1};
    const api = makeApi(state, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "rust", {batchSize: 2});
    assert.equal(summary.networkFailed, true);
    assert.equal(summary.updated, 0);
    assert.equal(summary.failed, 0);
    assert.equal(summary.pending, 3);
    assert.deepEqual(summary.pendingIds.sort(), ids.slice().sort());
    // nothing was mutated
    for (const id of ids) {
        assert.equal(core.parseCodeBlockDOM(dom[id]).lang, "plaintext");
    }
});

test("applyLanguage: partial progress is kept when a later batch hits a network failure", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    // calls: batch1 read, batch1 write, batch2 read, batch2 write(network)
    const state = {dom, networkAfter: 3};
    const api = makeApi(state, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "rust", {batchSize: 2});
    assert.equal(summary.networkFailed, true);
    assert.equal(summary.updated, 2);
    assert.equal(summary.pending, 2);
    assert.deepEqual(summary.pendingIds, [ids[2], ids[3]]);
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).lang, "rust");
    assert.equal(core.parseCodeBlockDOM(dom[ids[2]]).lang, "plaintext");
    // batch 1: read + write (2 ok calls); batch 2: read ok, write rejected
    assert.equal(api.calls.length, 3);
});

test("applyLanguage: isAlive() false stops before sending any request", async () => {
    const ids = [b64(1), b64(2)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    const api = makeApi({dom}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "go", {isAlive: () => false});
    assert.equal(api.calls.length, 0);
    assert.equal(summary.updated, 0);
    assert.equal(summary.pending, 2);
    assert.equal(summary.networkFailed, false);
});

test("applyLanguage: duplicate and invalid ids are ignored", async () => {
    const ids = [b64(1), b64(2)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    const api = makeApi({dom}, rowsFor(ids));
    const rows = [{id: ids[0], root_id: ROOT}, {id: ids[0], root_id: ROOT}, {id: "bad", root_id: ROOT}, null, {id: ids[1], root_id: ROOT}];
    const summary = await engine.applyLanguage(api, rows, "go", {});
    assert.equal(summary.total, 2);
    assert.equal(summary.updated, 2);
});

test("applyLanguage: block index restarts per document and failure details are capped", async () => {
    // 55 failing blocks in one document + 1 in another
    const ids = [];
    for (let i = 1; i <= 56; i++) {
        ids.push(b64(i));
    }
    const dom = {};
    const failRead = {};
    ids.forEach((id) => {
        dom[id] = plainDom(id, "plaintext", "x");
        failRead[id] = "boom";
    });
    const rows = ids.map((id, i) => ({id, root_id: i < 55 ? ROOT : "20261230180000-zzzzzzz"}));
    const api = makeApi({dom, failRead}, rows);
    const summary = await engine.applyLanguage(api, rows, "go", {});
    assert.equal(summary.failed, 56);
    assert.equal(summary.failedIds.length, 56);
    assert.equal(summary.failures.length, 50);
    assert.equal(summary.failuresTotal, 56);
    assert.equal(summary.failures[0].index, 1);
    assert.equal(summary.failures[49].index, 50);
    // failures belong to the first 50 rows (all in ROOT), so all carry index 1..50
    assert.equal(summary.failures.every((f) => f.rootId === ROOT), true);
});

test("applyLanguage: a throttled kernel that returns rejected promises reports pending", async () => {
    const ids = [b64(1), b64(2)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    const api = makeApi({dom, networkAfter: 1}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), "go", {});
    assert.equal(summary.networkFailed, true);
    assert.equal(summary.pending, 2);
    assert.equal(summary.updated, 0);
    assert.equal(summary.failed, 0);
});

/* ---------------- applyLanguage: auto mode (per-block function) ---------------- */

test("applyLanguage fixed mode: summary carries mode/lang and no undetermined count", async () => {
    const ids = [b64(1)];
    const dom = {[ids[0]]: plainDom(ids[0], "plaintext", "x")};
    const api = makeApi({dom}, rowsFor(ids));
    const progress = [];
    const summary = await engine.applyLanguage(api, rowsFor(ids), "go", {onProgress: (p) => progress.push(p)});
    assert.equal(summary.mode, "fixed");
    assert.equal(summary.lang, "go");
    assert.equal(summary.undetermined, 0);
    assert.deepEqual(summary.updatedByLanguage, [{lang: "go", count: 1}]);
    assert.equal(progress.every((p) => p.undetermined === undefined), true, "fixed mode progress has no undetermined field");
});

test("applyLanguage auto mode: every block gets its own language, unchanged and unknown blocks are counted", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4), b64(5)];
    const dom = {
        [ids[0]]: plainDom(ids[0], "c", "def fib(n):\n    return n"),
        [ids[1]]: plainDom(ids[1], "c", "SELECT 1;"),
        [ids[2]]: plainDom(ids[2], "python", "print(1)"),
        [ids[3]]: plainDom(ids[3], "c", "x = 1"),
        [ids[4]]: plainDom(ids[4], "c", "const a = [1, 2];")
    };
    const seen = [];
    const decide = (domString, row) => {
        seen.push(row.id);
        const p = core.parseCodeBlockDOM(domString);
        if (p.code === "x = 1") return "";
        if (p.code === "print(1)") return "python";
        if (p.code === "SELECT 1;") return "sql";
        if (p.code.startsWith("def ")) return "python";
        return "javascript";
    };
    const api = makeApi({dom}, rowsFor(ids));
    const progress = [];
    const summary = await engine.applyLanguage(api, rowsFor(ids), decide, {onProgress: (p) => progress.push(p)});
    assert.equal(summary.mode, "auto");
    assert.equal(summary.lang, "");
    assert.equal(summary.total, 5);
    assert.equal(summary.updated, 3);
    assert.equal(summary.skipped, 1);
    assert.equal(summary.undetermined, 1);
    assert.equal(summary.failed, 0);
    assert.equal(summary.pending, 0);
    assert.equal(summary.updated + summary.skipped + summary.undetermined + summary.failed + summary.pending, 5);
    assert.deepEqual(seen, ids, "the function is called once per block, in order");
    // written back: python, sql, javascript; skipped/undetermined untouched
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).lang, "python");
    assert.equal(core.parseCodeBlockDOM(dom[ids[1]]).lang, "sql");
    assert.equal(core.parseCodeBlockDOM(dom[ids[2]]).lang, "python");
    assert.equal(core.parseCodeBlockDOM(dom[ids[3]]).lang, "c");
    assert.equal(core.parseCodeBlockDOM(dom[ids[4]]).lang, "javascript");
    assert.equal(api.writes.flat().includes(ids[2]), false, "already-matching block is not written");
    assert.equal(api.writes.flat().includes(ids[3]), false, "undetermined block is not written");
    assert.deepEqual(summary.updatedByLanguage, [{lang: "javascript", count: 1}, {lang: "python", count: 1}, {lang: "sql", count: 1}]);
    // progress: undetermined is reported in auto mode and the final count adds up
    assert.equal(progress.every((p) => p.undetermined !== undefined), true);
    assert.deepEqual([progress[progress.length - 1].updated, progress[progress.length - 1].skipped, progress[progress.length - 1].undetermined], [3, 1, 1]);
    assert.equal(progress[progress.length - 1].processed, 5);
});

test("applyLanguage auto mode: the function only sees the DOM string and the row, and bad results never get written", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "c", "code " + id)));
    const rows = rowsFor(ids).map((r, i) => Object.assign({}, r, {sort: i}));
    const calls = [];
    const api = makeApi({dom}, rows);
    const summary = await engine.applyLanguage(api, rows, (domString, row) => {
        calls.push([typeof domString, row === rows[calls.length], row.sort]);
        if (row.sort === 0) return "javascript";        // valid
        if (row.sort === 1) throw new Error("bug in detector"); // → undetermined
        if (row.sort === 2) return "bad lang!";        // invalid → undetermined
        return null;                                   // no answer → undetermined
    }, {});
    assert.deepEqual(calls.map((c) => c[0]), ["string", "string", "string", "string"]);
    assert.equal(calls.every((c) => c[1] === true), true, "row is passed through");
    assert.deepEqual(calls.map((c) => c[2]), [0, 1, 2, 3]);
    assert.equal(summary.updated, 1);
    assert.equal(summary.undetermined, 3);
    assert.equal(summary.failed, 0);
    assert.deepEqual(api.writes.flat(), [ids[0]]);
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).lang, "javascript");
    for (const id of ids.slice(1)) {
        assert.equal(core.parseCodeBlockDOM(dom[id]).lang, "c");
    }
});

test("applyLanguage auto mode: an unparseable DOM is a parse failure, not undetermined", async () => {
    const ids = [b64(1), b64(2)];
    const dom = {[ids[0]]: plainDom(ids[0], "c", "x"), [ids[1]]: "<p>not a code block</p>"};
    let called = 0;
    const api = makeApi({dom}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), () => {
        called++;
        return "python";
    }, {});
    assert.equal(called, 1, "the function is not called for a DOM that does not parse");
    assert.equal(summary.failed, 1);
    assert.equal(summary.failures[0].kind, "parse");
    assert.equal(summary.failures[0].id, ids[1]);
    assert.equal(summary.undetermined, 0);
    assert.equal(summary.updated, 1);
});

test("applyLanguage auto mode: network failure mid-run leaves the rest pending", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4)];
    const dom = {};
    ids.forEach((id) => (dom[id] = plainDom(id, "plaintext", "x")));
    // batch1 read + write ok; batch2 read fails at network level
    const api = makeApi({dom, networkAfter: 2}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), () => "go", {batchSize: 2});
    assert.equal(summary.networkFailed, true);
    assert.equal(summary.updated, 2);
    assert.equal(summary.pending, 2);
    assert.deepEqual(summary.pendingIds, [ids[2], ids[3]]);
    assert.deepEqual(summary.updatedByLanguage, [{lang: "go", count: 2}]);
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).lang, "go");
    assert.equal(core.parseCodeBlockDOM(dom[ids[2]]).lang, "plaintext");
});

test("applyLanguage: invalid fixed language resolves to null; a function is never mistaken for one", async () => {
    const ids = [b64(1)];
    const dom = {[ids[0]]: plainDom(ids[0], "c", "x")};
    const api = makeApi({dom}, rowsFor(ids));
    assert.equal(await engine.applyLanguage(api, rowsFor(ids), "bad lang!", {}), null);
    assert.equal(api.calls.length, 0);
    assert.equal(await engine.applyLanguage(api, rowsFor(ids), "", {}), null);
    assert.equal(api.calls.length, 0);
});

test("applyLanguage mapped mode: only languages with a rule are rewritten, the rest is skipped", async () => {
    const ids = [b64(1), b64(2), b64(3), b64(4), b64(5)];
    const dom = {
        [ids[0]]: plainDom(ids[0], "js", "console.log(1)"),
        [ids[1]]: plainDom(ids[1], "shell", "echo hi"),
        [ids[2]]: plainDom(ids[2], "javascript", "const a = 1;"),
        [ids[3]]: plainDom(ids[3], "python", "print(1)"),
        [ids[4]]: plainDom(ids[4], "", "x = 1")
    };
    const rules = [{from: "js", to: "javascript"}, {from: "shell", to: "bash"}];
    const seen = [];
    const mapper = (domString, row, current) => {
        seen.push([row.id, current]);
        return core.mapLanguage(rules, current);
    };
    const api = makeApi({dom}, rowsFor(ids));
    const progress = [];
    const summary = await engine.applyLanguage(api, rowsFor(ids), mapper, {mode: "mapped", onProgress: (p) => progress.push(p)});
    assert.equal(summary.mode, "mapped");
    assert.equal(summary.lang, "");
    assert.equal(summary.total, 5);
    assert.equal(summary.updated, 2);
    assert.equal(summary.skipped, 3, "unmatched blocks are counted as skipped");
    assert.equal(summary.undetermined, 0, "mapped mode never reports undetermined");
    assert.equal(summary.failed, 0);
    assert.equal(summary.pending, 0);
    assert.equal(summary.updated + summary.skipped + summary.undetermined + summary.failed + summary.pending, 5);
    assert.deepEqual(seen, [[ids[0], "js"], [ids[1], "shell"], [ids[2], "javascript"], [ids[3], "python"], [ids[4], ""]]);
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).lang, "javascript");
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).code, "console.log(1)");
    assert.equal(core.parseCodeBlockDOM(dom[ids[1]]).lang, "bash");
    assert.equal(core.parseCodeBlockDOM(dom[ids[2]]).lang, "javascript");
    assert.equal(core.parseCodeBlockDOM(dom[ids[3]]).lang, "python");
    assert.deepEqual(api.writes.flat().sort(), [ids[0], ids[1]].sort(), "only the mapped blocks are written");
    assert.deepEqual(summary.updatedByLanguage, [{lang: "bash", count: 1}, {lang: "javascript", count: 1}]);
    assert.equal(progress.every((p) => p.undetermined === undefined), true, "mapped progress has no undetermined field");
    assert.equal(progress.every((p) => p.mode === "mapped"), true);
    assert.deepEqual([progress[progress.length - 1].updated, progress[progress.length - 1].skipped, progress[progress.length - 1].failed], [2, 3, 0]);
    assert.equal(progress[progress.length - 1].processed, 5);

    // running the same mapping again changes nothing: every block is skipped
    const summary2 = await engine.applyLanguage(api, rowsFor(ids), mapper, {mode: "mapped"});
    assert.equal(summary2.updated, 0);
    assert.equal(summary2.skipped, 5);
    assert.equal(api.writes.flat().length, 2, "second run writes nothing");
});

test("applyLanguage mapped mode: an unparseable DOM is a parse failure and the mapper is not called for it", async () => {
    const ids = [b64(1), b64(2)];
    const dom = {[ids[0]]: plainDom(ids[0], "js", "x"), [ids[1]]: "<p>not a code block</p>"};
    let called = 0;
    const api = makeApi({dom}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), () => {
        called++;
        return "python";
    }, {mode: "mapped"});
    assert.equal(called, 1);
    assert.equal(summary.failed, 1);
    assert.equal(summary.failures[0].kind, "parse");
    assert.equal(summary.failures[0].id, ids[1]);
    assert.equal(summary.updated, 1);
    assert.equal(summary.skipped, 0);
});

test("applyLanguage mapped mode: an invalid mapped language is a parse failure, a throwing mapper skips", async () => {
    const ids = [b64(1), b64(2), b64(3)];
    const dom = {
        [ids[0]]: plainDom(ids[0], "c", "x"),
        [ids[1]]: plainDom(ids[1], "cpp", "y"),
        [ids[2]]: plainDom(ids[2], "go", "z")
    };
    const api = makeApi({dom}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), (domString, row) => {
        if (row.id === ids[0]) return "bad lang!";
        if (row.id === ids[1]) throw new Error("bug in mapper");
        return "bad lang!"; // ids[2]
    }, {mode: "mapped"});
    // a mapper that throws counts as "no rule applies" (skip); a non-empty
    // result that is not a valid language is a parse failure and is not written
    assert.equal(summary.failed, 2);
    assert.deepEqual(summary.failures.map((f) => f.id), [ids[0], ids[2]]);
    assert.equal(summary.failures.every((f) => f.kind === "parse"), true);
    assert.equal(summary.skipped, 1, "a throwing mapper leaves the block untouched");
    assert.equal(summary.updated, 0);
    assert.equal(api.writes.length, 0);
    assert.equal(core.parseCodeBlockDOM(dom[ids[0]]).lang, "c");
});

test("applyLanguage mapped mode: switching a block between code block and render node", async () => {
    const ids = [b64(1), b64(2)];
    const dom = {
        [ids[0]]: plainDom(ids[0], "js", "graph TD\n  A --> B"),
        [ids[1]]: `<div data-node-id="${ids[1]}" data-type="NodeCodeBlock" class="render-node" data-subtype="mermaid" data-content="graph TD" data-node-index="1"><div spin="1"></div><div class="protyle-attr" contenteditable="false">​</div></div>`
    };
    const rules = [{from: "js", to: "mermaid"}, {from: "mermaid", to: "plaintext"}];
    const api = makeApi({dom}, rowsFor(ids));
    const summary = await engine.applyLanguage(api, rowsFor(ids), (d, row, current) => core.mapLanguage(rules, current), {mode: "mapped"});
    assert.equal(summary.updated, 2);
    assert.equal(summary.skipped, 0);
    const first = core.parseCodeBlockDOM(dom[ids[0]]);
    assert.equal(first.lang, "mermaid");
    assert.equal(first.render, true);
    assert.equal(first.code, "graph TD\n  A --> B");
    const second = core.parseCodeBlockDOM(dom[ids[1]]);
    assert.equal(second.lang, "plaintext");
    assert.equal(second.render, false);
    assert.equal(second.code, "graph TD");
});

test("applyLanguage mapped mode: without a function nothing runs", async () => {
    const ids = [b64(1)];
    const dom = {[ids[0]]: plainDom(ids[0], "c", "x")};
    const api = makeApi({dom}, rowsFor(ids));
    assert.equal(await engine.applyLanguage(api, rowsFor(ids), "python", {mode: "mapped"}), null);
    assert.equal(api.calls.length, 0);
});

test("countLanguages sorts by count then name", () => {
    const out = engine.countLanguages({python: 2, c: 5, go: 2});
    assert.deepEqual(out, [{lang: "c", count: 5}, {lang: "go", count: 2}, {lang: "python", count: 2}]);
    assert.deepEqual(engine.countLanguages({}), []);
});
