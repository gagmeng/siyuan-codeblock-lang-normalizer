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
import {Plugin, Dialog, getActiveEditor, getAllEditor, showMessage, fetchSyncPost} from "siyuan";
import * as core from "./core.js";
import * as targetsMod from "./targets.js";
import * as icons from "./icons.js";
import {openDialog} from "./dialog.js";

const ICONS_SPRITE = icons.SPRITE;

export default class CodeBlockLangNormalizer extends Plugin {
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
