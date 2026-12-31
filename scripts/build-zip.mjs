// Build package.zip (release artifact) with zero dependencies.
//
// Layout rules (SiYuan bazaar / local package installer):
//   - release files live at the package root, forward slashes, no directory entries
//   - images referenced by README.md / README.zh-CN.md are packaged under the same
//     relative path (docs/images/…), so the marketplace and GitHub resolve them
//   - required: plugin.json, index.js, README.md (+ i18n, icon, preview, css)
//   - requirement.md ships too, so the README links to it also resolve inside
//     the installed package
//   - icon.png <= 64 KiB, preview.png <= 512 KiB, other images <= 256 KiB each
//     and 2 MiB in total; image magic is verified against the extension
//   - deterministic: fixed timestamps, stable order, deflate level 9
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const BASE_FILES = [
    "plugin.json",
    "index.js",
    "index.css",
    "i18n/zh-CN.json",
    "i18n/en.json",
    "icon.png",
    "preview.png",
    "README.md",
    "README.zh-CN.md",
    "requirement.md",
    "LICENSE"
];
const README_FILES = ["README.md", "README.zh-CN.md"];
const REQUIRED = ["plugin.json", "index.js", "README.md"];
const MAX_ICON = 64 * 1024;
const MAX_PREVIEW = 512 * 1024;
const MAX_IMAGE = 256 * 1024;
const MAX_README_IMAGES = 2 * 1024 * 1024;
const IMAGE_EXT = {".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp", ".avif": "avif"};
const IMAGE_RE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01

/* ---------- CRC32 ---------- */

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ---------- validation ---------- */

const problems = [];
const entries = [];

// Relative images referenced by the READMEs (e.g. docs/images/zh-auto-detect.png)
// are shipped under the same path so the marketplace detail page and GitHub both
// resolve them from package.zip.
function readmeImages(rel) {
    const abs = path.join(root, ...rel.split("/"));
    if (!fs.existsSync(abs)) {
        return [];
    }
    const text = fs.readFileSync(abs, "utf8");
    const found = [];
    let m;
    IMAGE_RE.lastIndex = 0;
    while ((m = IMAGE_RE.exec(text)) !== null) {
        let target = m[1].trim();
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) {
            continue; // external URL, protocol-relative or in-page anchor
        }
        if (target.includes("\\")) {
            problems.push(`${rel}: image path must use forward slashes: ${target}`);
            continue;
        }
        if (target.startsWith("/") || target.split("/").includes("..")) {
            problems.push(`${rel}: image path must be relative to the repository root: ${target}`);
            continue;
        }
        target = target.replace(/^\.\//, "");
        if (!found.includes(target)) {
            found.push(target);
        }
    }
    return found;
}

const imageRefs = [];
for (const rel of README_FILES) {
    for (const img of readmeImages(rel)) {
        if (!imageRefs.includes(img)) {
            imageRefs.push(img);
        }
    }
}
const REFERENCED = new Set(imageRefs);
const ALLOWED = new Set([...BASE_FILES, ...imageRefs]);

const filesToPack = [...BASE_FILES, ...imageRefs];
const seen = new Set();
let imageTotal = 0;
for (const rel of filesToPack) {
    if (seen.has(rel)) {
        continue;
    }
    seen.add(rel);
    const abs = path.join(root, ...rel.split("/"));
    if (!fs.existsSync(abs)) {
        if (REQUIRED.includes(rel)) {
            problems.push(`missing required file: ${rel}`);
        } else if (REFERENCED.has(rel)) {
            problems.push(`image referenced by a README is missing: ${rel}`);
        } else {
            console.warn("optional file missing, skipped:", rel);
        }
        continue;
    }
    const data = fs.readFileSync(abs);
    entries.push({name: rel, data});
}

if (fs.existsSync(path.join(root, "plugin.json"))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "plugin.json"), "utf8"));
    for (const key of ["name", "author", "url", "version", "minAppVersion", "displayName", "description", "readme"]) {
        if (!(key in manifest)) {
            problems.push(`plugin.json is missing "${key}"`);
        }
    }
    for (const [locale, file] of Object.entries(manifest.readme || {})) {
        if (!fs.existsSync(path.join(root, file))) {
            problems.push(`plugin.json readme.${locale} points to a missing file: ${file}`);
        }
        if (!ALLOWED.has(file)) {
            problems.push(`plugin.json readme.${locale} file is not in the package allowlist: ${file}`);
        }
    }
    if (manifest.icon && !ALLOWED.has(manifest.icon)) {
        problems.push(`plugin.json icon is not in the package allowlist: ${manifest.icon}`);
    }
    if (manifest.preview && !ALLOWED.has(manifest.preview)) {
        problems.push(`plugin.json preview is not in the package allowlist: ${manifest.preview}`);
    }
}

const MAGIC = {
    png: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])),
    jpeg: (b) => b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,
    webp: (b) => b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
    avif: (b) => b.length >= 12 && b.toString("latin1", 4, 8) === "ftyp" && /^avi[fs]$/.test(b.toString("latin1", 8, 12))
};
for (const e of entries) {
    const segs = e.name.split("/");
    if (e.name === ".DS_Store" || segs.some((s) => s.startsWith(".")) || e.name.includes("__MACOSX")) {
        problems.push("forbidden entry: " + e.name);
    }
    if (segs.some((s) => s === "" || s !== s.trim() || s.length > 128)) {
        problems.push("invalid entry name: " + e.name);
    }
    const ext = path.extname(e.name).toLowerCase();
    if (ext in IMAGE_EXT) {
        if (!MAGIC[IMAGE_EXT[ext]](e.data)) {
            problems.push(`image content does not match its extension (${ext}): ${e.name}`);
        }
    }
    if (e.name === "icon.png" && e.data.length > MAX_ICON) {
        problems.push(`icon.png is ${e.data.length} bytes (> ${MAX_ICON})`);
    }
    if (e.name === "preview.png" && e.data.length > MAX_PREVIEW) {
        problems.push(`preview.png is ${e.data.length} bytes (> ${MAX_PREVIEW})`);
    }
    if (REFERENCED.has(e.name)) {
        imageTotal += e.data.length;
        if (e.data.length > MAX_IMAGE) {
            problems.push(`${e.name} is ${e.data.length} bytes (> ${MAX_IMAGE})`);
        }
    }
    if (/\.json$/i.test(e.name)) {
        try {
            JSON.parse(e.data.toString("utf8"));
        } catch (err) {
            problems.push("invalid JSON: " + e.name + " — " + err.message);
        }
    }
}
if (imageTotal > MAX_README_IMAGES) {
    problems.push(`README images total ${imageTotal} bytes (> ${MAX_README_IMAGES})`);
}

if (problems.length) {
    console.error("package validation failed:\n - " + problems.join("\n - "));
    process.exit(1);
}
if (imageRefs.length) {
    console.log(`README images: ${imageRefs.length} files, ${imageTotal} bytes`);
}

/* ---------- zip writer ---------- */

const locals = [];
const centrals = [];
let offset = 0;

for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const crc = crc32(e.data);
    const deflated = zlib.deflateRawSync(e.data, {level: 9});
    const useDeflate = deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031E, 4); // made by: unix, 3.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
}

const centralBuf = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(0, 4);
end.writeUInt16LE(0, 6);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(centralBuf.length, 12);
end.writeUInt32LE(offset, 16);
end.writeUInt16LE(0, 20);

const zip = Buffer.concat([...locals, centralBuf, end]);
const outFile = path.join(root, "package.zip");
fs.writeFileSync(outFile, zip);

/* ---------- report ---------- */

const sha256 = crypto.createHash("sha256").update(zip).digest("hex");
console.log("package.zip:", outFile);
console.log("size:", zip.length, "bytes");
console.log("sha256:", sha256);
console.log("entries:");
for (const e of entries) {
    const fileSha = crypto.createHash("sha256").update(e.data).digest("hex").slice(0, 16);
    console.log(`  ${e.name.padEnd(22)} ${String(e.data.length).padStart(8)} bytes  sha256:${fileSha}…`);
}
fs.writeFileSync(
    path.join(root, "dist-manifest.json"),
    JSON.stringify({
        file: "package.zip",
        size: zip.length,
        sha256,
        builtAt: new Date().toISOString(),
        entries: entries.map((e) => ({name: e.name, size: e.data.length, sha256: crypto.createHash("sha256").update(e.data).digest("hex")}))
    }, null, 2) + "\n",
    "utf8"
);
