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
     *   readonly?: boolean,
     *   onClosed?: () => void
     * }
     * Returns a controller {forceClose(), isBusy(), getState()}.
     */
    function openDialog(opts) {
        var t = opts.t;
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
                pLabel = auto ? t("startAuto") : t("start");
                if (auto) {
                    pDisabled = ctrl.readonly || !ctrl.hljs;
                    hint = pDisabled && !ctrl.readonly ? t("autoUnavailable") : "";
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
            if (refs.fixedpanel) {
                setHidden(refs.fixedpanel, auto);
            }
            if (refs.autopanel) {
                setHidden(refs.autopanel, !auto);
            }
            if (refs.modes) {
                var btns = refs.modes.querySelectorAll ? refs.modes.querySelectorAll("[data-mode]") : [];
                Array.prototype.forEach.call(btns, function (btn) {
                    var on = (btn.getAttribute("data-mode") === "auto") === auto;
                    btn.classList.toggle("cbn-mode__btn--active", on);
                    btn.setAttribute("aria-selected", on ? "true" : "false");
                });
            }
            if (refs.selection) {
                refs.selection.innerHTML = auto ? html.autoSelectionHtml(t) : html.selectionHtml(ctrl.selected, t);
            }
            if (refs.stats) {
                // stats chips only offer a pick action in fixed mode
                refs.stats.innerHTML = html.statChips(ctrl.data ? ctrl.data.stats : [], auto ? "" : ctrl.selected, t, !auto);
                Array.prototype.forEach.call(refs.stats.querySelectorAll("[data-lang-pick]"), function (chip) {
                    if (auto) {
                        chip.removeAttribute("data-lang-pick");
                    }
                });
            }
            if (refs.rendernote) {
                refs.rendernote.innerHTML = auto ? "" : html.renderNoteHtml(ctrl.selected, t);
                setHidden(refs.rendernote, auto || !core.isRenderLanguage(ctrl.selected));
            }
        }

        function setMode(mode) {
            if (ctrl.busy || ctrl.state !== "ready") {
                return;
            }
            if (mode !== "auto" && mode !== "fixed") {
                return;
            }
            if (mode === "auto" && !ctrl.hljs) {
                flashHint(t("autoUnavailable"));
                return;
            }
            if (ctrl.mode === mode) {
                return;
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
            body.innerHTML = html.bodyHtml("ready", {
                total: ctrl.data ? ctrl.data.total : 0,
                stats: stats,
                selected: ctrl.selected,
                mode: ctrl.mode,
                autoAvailable: !!ctrl.hljs,
                pickerHtml: pickerMarkup()
            }, t);
            ctrl.refs = {
                stats: q(body, "[data-role=\"stats\"]"),
                selection: q(body, "[data-role=\"selection\"]"),
                picker: q(body, "[data-role=\"picker\"]"),
                search: q(body, "[data-role=\"search\"]"),
                rendernote: q(body, "[data-role=\"rendernote\"]"),
                modes: q(body, "[data-role=\"modes\"]"),
                fixedpanel: q(body, "[data-role=\"fixedpanel\"]"),
                autopanel: q(body, "[data-role=\"autopanel\"]")
            };
            bindReady();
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
            setText(r.counts, p.undetermined !== undefined
                ? core.formatMessage(t("progressCountsAuto"), {updated: p.updated, skipped: p.skipped, undetermined: p.undetermined, failed: p.failed})
                : core.formatMessage(t("progressCounts"), {updated: p.updated, skipped: p.skipped, failed: p.failed}));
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

        function startRun(blocks, modeOverride) {
            if (ctrl.busy || ctrl.disposed) {
                return;
            }
            if (ctrl.state !== "ready" && ctrl.state !== "done") {
                return;
            }
            var mode = modeOverride === "auto" || modeOverride === "fixed" ? modeOverride : ctrl.mode;
            var auto = mode === "auto";
            if (auto) {
                if (!ctrl.hljs) {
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
            var token = ++ctrl.token;
            ctrl.busy = true;
            ctrl.state = "running";
            ctrl.hintFlash = null;
            ctrl.run = {
                mode: mode,
                lang: auto ? "" : ctrl.selected,
                start: Date.now(),
                elapsed: 0,
                summary: null,
                progress: {stage: "reading", processed: 0, total: list.length, updated: 0, skipped: 0, failed: 0, undetermined: auto ? 0 : undefined}
            };
            renderTargetbar();
            renderNotices();
            renderBodyState();
            updateFooter();
            var alive = function () {
                return !ctrl.disposed && !ctrl.closing && token === ctrl.token;
            };
            var target = auto ? autoTarget : ctrl.selected;
            engine.applyLanguage(opts.api, list, target, {
                batchSize: opts.batchSize,
                isAlive: alive,
                onProgress: function (p) {
                    if (!alive()) {
                        return;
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
