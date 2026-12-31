// Generates icon.png (plugin icon, <= 64 KiB) with a hand-written rasterizer
// that mirrors the `iconCbLang` line icon: a rounded code window with three
// "traffic light" dots, a pair of code brackets and a slash.
// Pure Node (zlib for the PNG stream), supersampled 4x4 for smooth edges.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SIZE = 160;
const SS = 4; // supersampling

/* ---------- geometry helpers ---------- */

const distSegment = (px, py, x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = x1 + t * dx;
    const cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
};

const distRoundRectEdge = (px, py, x0, y0, x1, y1, r) => {
    // signed distance to a rounded rectangle: negative inside
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const hx = (x1 - x0) / 2 - r;
    const hy = (y1 - y0) / 2 - r;
    const qx = Math.abs(px - cx) - hx;
    const qy = Math.abs(py - cy) - hy;
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    const inside = Math.min(Math.max(qx, qy), 0);
    return outside + inside - r;
};

/* ---------- icon description (unit space 0..1) ---------- */

const BG_TOP = [92, 136, 224];
const BG_BOTTOM = [52, 86, 170];
const INK = [255, 255, 255];

const dot = (px, py, cx, cy, r) => Math.hypot(px - cx, py - cy) <= r;

// All coordinates in the 0..1 unit square; strokes are ~0.085 units thick.
function coverage(px, py) {
    // rounded-square badge background
    let alpha = 0;
    const badge = distRoundRectEdge(px, py, 0.04, 0.04, 0.96, 0.96, 0.2);
    if (badge <= 0) {
        alpha = 1;
    }
    let ink = 0;
    if (alpha > 0) {
        const sw = 0.072;
        const lines = [
            // window frame
            [0.2, 0.175, 0.8, 0.175], [0.8, 0.175, 0.8, 0.825], [0.8, 0.825, 0.2, 0.825], [0.2, 0.825, 0.2, 0.175],
            // title bar separator
            [0.2, 0.34, 0.8, 0.34],
            // left bracket
            [0.445, 0.5, 0.33, 0.61], [0.33, 0.61, 0.445, 0.72],
            // right bracket
            [0.555, 0.5, 0.67, 0.61], [0.67, 0.61, 0.555, 0.72],
            // slash
            [0.535, 0.47, 0.465, 0.75]
        ];
        let d = Infinity;
        for (const [x1, y1, x2, y2] of lines) {
            d = Math.min(d, distSegment(px, py, x1, y1, x2, y2));
        }
        if (d <= sw / 2) {
            ink = 1;
        }
        // dots in the title bar
        if (dot(px, py, 0.275, 0.258, 0.026) || dot(px, py, 0.375, 0.258, 0.026) || dot(px, py, 0.475, 0.258, 0.026)) {
            ink = 1;
        }
    }
    return {alpha, ink};
}

/* ---------- render ---------- */

const rgba = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
        let covSum = 0;
        let inkSum = 0;
        for (let sy = 0; sy < SS; sy++) {
            for (let sx = 0; sx < SS; sx++) {
                const px = (x + (sx + 0.5) / SS) / SIZE;
                const py = (y + (sy + 0.5) / SS) / SIZE;
                const r = coverage(px, py);
                covSum += r.alpha;
                inkSum += r.ink;
            }
        }
        const n = SS * SS;
        const a = covSum / n;
        const inkFrac = covSum > 0 ? inkSum / covSum : 0;
        const t = y / (SIZE - 1);
        const bg = [
            BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * t,
            BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * t,
            BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * t
        ];
        const o = (y * SIZE + x) * 4;
        for (let c = 0; c < 3; c++) {
            rgba[o + c] = Math.round(bg[c] + (INK[c] - bg[c]) * inkFrac);
        }
        rgba[o + 3] = Math.round(a * 255);
    }
}

/* ---------- PNG ---------- */

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();
const crc32 = (buf) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
};
const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, {level: 9})),
    chunk("IEND", Buffer.alloc(0))
]);

const out = path.join(root, "icon.png");
fs.writeFileSync(out, png);
console.log("icon.png:", png.length, "bytes", SIZE + "x" + SIZE, "limit 65536:", png.length <= 65536 ? "ok" : "TOO BIG");
