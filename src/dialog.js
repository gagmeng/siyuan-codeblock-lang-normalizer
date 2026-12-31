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
