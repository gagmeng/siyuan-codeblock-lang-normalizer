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
