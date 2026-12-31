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
