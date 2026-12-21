import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";
import { Resvg } from "@resvg/resvg-js";

const require = createRequire(import.meta.url);
const { GIFEncoder, quantize, applyPalette } = require("gifenc");

export const PIXEL_FONT_5X7 = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
};

const CUSTOM_ICONS = {
  linkedin: {
    hex: "0A66C2",
    path: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
  },
  portfolio: {
    hex: "E1141A",
    strokeOnly: true,
    elements: `<circle cx="12" cy="12" r="9.5" fill="none" stroke="CURRENT" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="4.2" ry="9.5" fill="none" stroke="CURRENT" stroke-width="1.6"/><line x1="2.8" y1="12" x2="21.2" y2="12" stroke="CURRENT" stroke-width="1.6"/><path d="M4.2 7.5h15.6M4.2 16.5h15.6" fill="none" stroke="CURRENT" stroke-width="1.4"/>`,
  },
};

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function hexLuminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function resolveIconColor(hex, mode) {
  const upper = hex.toUpperCase();
  const lum = hexLuminance(hex);
  if (mode === "dark") {
    if (upper === "0A0A0A" || upper === "181717") return "#FFFFFF";
    if (upper === "150458") return "#98AAFF";
    if (upper === "4479A1") return "#6EB2E0";
    if (lum < 85) return "#FF8A8E";
  }
  if (mode === "light") {
    if (upper === "A8B9CC") return "#4B6482";
    if (upper === "FFA116") return "#D97706";
    if (lum > 205) {
      if (upper === "F7DF1E") return "#B48600";
      if (upper === "61DAFB") return "#0088B8";
    }
  }
  return `#${hex}`;
}

export function renderIcon(iconKey, mode, x, y, size) {
  const scale = (size / 24).toFixed(4);
  const custom = CUSTOM_ICONS[iconKey];
  if (custom) {
    const color = custom.hex === "E1141A" ? (mode === "dark" ? "#FF5A5E" : "#E1141A") : resolveIconColor(custom.hex, mode);
    if (custom.strokeOnly) {
      return `<g transform="translate(${x},${y}) scale(${scale})">${custom.elements.replaceAll("CURRENT", color)}</g>`;
    }
    return `<g transform="translate(${x},${y}) scale(${scale})"><path d="${custom.path}" fill="${color}"/></g>`;
  }
  const si = simpleIcons[iconKey];
  if (si) {
    const color = resolveIconColor(si.hex, mode);
    return `<g transform="translate(${x},${y}) scale(${scale})"><path d="${si.path}" fill="${color}"/></g>`;
  }
  const fallbackColor = mode === "dark" ? "#FF5A5E" : "#E1141A";
  return `<g transform="translate(${x},${y}) scale(${scale})"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="${fallbackColor}" stroke-width="2"/></g>`;
}

/**
 * Load JetBrains Mono (500 Medium & 700 Bold) and prepare both subsetted woff2 embedder + temp TTF files for Resvg.
 */
export async function initFontSystem(rootDir) {
  const woff500 = await fsp.readFile(path.join(rootDir, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff"));
  const woff700 = await fsp.readFile(path.join(rootDir, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff"));
  const woff2_500 = await fsp.readFile(path.join(rootDir, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2"));
  const woff2_700 = await fsp.readFile(path.join(rootDir, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2"));

  const allAscii = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~–—·•→↗";
  const tmpDir = path.join(os.tmpdir(), "ayush-profile-fonts");
  await fsp.mkdir(tmpDir, { recursive: true });
  const ttf500Path = path.join(tmpDir, "jetbrains-mono-500.ttf");
  const ttf700Path = path.join(tmpDir, "jetbrains-mono-700.ttf");
  await fsp.writeFile(ttf500Path, await subsetFont(woff500, allAscii, { targetFormat: "truetype" }));
  await fsp.writeFile(ttf700Path, await subsetFont(woff700, allAscii, { targetFormat: "truetype" }));

  const woff2Cache = new Map();
  async function getSubsetCss(text) {
    const unique = [...new Set(`${text} `)].sort().join("");
    if (woff2Cache.has(unique)) return woff2Cache.get(unique);
    const [b500, b700] = await Promise.all([
      subsetFont(woff2_500, unique, { targetFormat: "woff2" }),
      subsetFont(woff2_700, unique, { targetFormat: "woff2" }),
    ]);
    const css =
      `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:500;src:url('data:font/woff2;base64,${b500.toString("base64")}') format('woff2');}` +
      `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;src:url('data:font/woff2;base64,${b700.toString("base64")}') format('woff2');}`;
    woff2Cache.set(unique, css);
    return css;
  }

  return { fontFiles: [ttf500Path, ttf700Path], getSubsetCss };
}

/**
 * Load a pre-pixelized 40x40 portrait PNG (dark or light) into hex cell array + foreground flags.
 */
export async function loadPixelPortrait40(pngPath, emptyHex) {
  const { data, info } = await sharp(pngPath).resize(40, 40, { kernel: sharp.kernel.nearest }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const er = parseInt(emptyHex.slice(1, 3), 16);
  const eg = parseInt(emptyHex.slice(3, 5), 16);
  const eb = parseInt(emptyHex.slice(5, 7), 16);
  const cells = [];
  for (let i = 0; i < info.width * info.height; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    const isBg = Math.hypot(r - er, g - eg, b - eb) < 8;
    const hex = `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
    cells.push(isBg ? null : hex);
  }
  return { size: 40, cells };
}

/**
 * Sample profile/avatar.jpg into a 40x40 portrait grid of normalized luminance values [0..1] or null for background.
 */
export async function extractPortraitGrid(avatarPath) {
  const S = 320;
  const GRID = 40;
  const BLOCK = S / GRID;
  const { data } = await sharp(avatarPath)
    .resize(S, S)
    .sharpen({ sigma: 0.9 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const cellLum = new Float32Array(GRID * GRID);
  const isFg = new Uint8Array(GRID * GRID);
  const fgLums = [];

  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      let sumL = 0;
      let fgPixels = 0;
      for (let dy = 0; dy < BLOCK; dy++) {
        for (let dx = 0; dx < BLOCK; dx++) {
          const y = gy * BLOCK + dy;
          const x = gx * BLOCK + dx;
          const p = (y * S + x) * 3;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const isWhiteBg = r > 236 && g > 236 && b > 236 && Math.max(r, g, b) - Math.min(r, g, b) < 14;
          if (!isWhiteBg) {
            sumL += 0.299 * r + 0.587 * g + 0.114 * b;
            fgPixels += 1;
          }
        }
      }
      const idx = gy * GRID + gx;
      if (fgPixels >= BLOCK * BLOCK * 0.42) {
        isFg[idx] = 1;
        const avgL = sumL / fgPixels;
        cellLum[idx] = avgL;
        fgLums.push(avgL);
      }
    }
  }

  fgLums.sort((a, b) => a - b);
  const pMin = fgLums[Math.floor(fgLums.length * 0.03)] ?? 15;
  const pMax = fgLums[Math.floor(fgLums.length * 0.97)] ?? 220;

  const grid = new Array(GRID * GRID).fill(null);
  for (let i = 0; i < GRID * GRID; i++) {
    if (isFg[i]) {
      grid[i] = Math.max(0, Math.min(1, (cellLum[i] - pMin) / Math.max(1, pMax - pMin)));
    }
  }
  return { size: GRID, cells: grid };
}

/**
 * Deterministic sample dataset used strictly when profile/data/github.json is absent.
 */
export function getSampleGitHubData(username) {
  const weeks = [];
  const baseDate = Date.parse("2025-12-21T00:00:00Z");
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(baseDate + (w * 7 + d) * 86400000).toISOString().slice(0, 10);
      const hash = ((w * 13 + d * 7) % 11);
      const inStreak = w === 45 || (w === 46 && d < 5);
      const count = inStreak ? 5 : hash < 3 ? 0 : hash < 6 ? 1 : hash < 8 ? 3 : 6;
      const level = count === 0 ? "NONE" : count === 1 ? "FIRST_QUARTILE" : count <= 3 ? "SECOND_QUARTILE" : count <= 5 ? "THIRD_QUARTILE" : "FOURTH_QUARTILE";
      days.push({ date, count, level });
    }
    weeks.push(days);
  }
  return {
    username,
    sample: true,
    stats: { contributions: 420, commits: 312, prs: 14, issues: 8, stars: 19, repos: 12 },
    languages: [
      { name: "TypeScript", percent: 38.4 },
      { name: "JavaScript", percent: 26.2 },
      { name: "Python", percent: 19.8 },
      { name: "HTML", percent: 9.1 },
      { name: "CSS", percent: 6.5 },
    ],
    streak: {
      totalContributions: 420,
      current: { length: 5, start: "2026-12-16", end: "2026-12-20" },
      longest: { length: 12, start: "2026-11-01", end: "2026-11-12" },
      range: { start: "2025-12-21", end: "2026-12-20" },
      weeks,
    },
  };
}

export async function loadGitHubData(dataPath, username) {
  try {
    const raw = await fsp.readFile(dataPath, "utf8");
    const parsed = JSON.parse(raw);
    return { ...parsed, sample: Boolean(parsed.sample) };
  } catch {
    return getSampleGitHubData(username);
  }
}

/**
 * Wrap text into lines fitting a character budget.
 */
export function wrapText(text, maxChars, maxLines = 3) {
  const words = text.trim().split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  const joinedLen = lines.join(" ").length;
  if (joinedLen < text.trim().length && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > maxChars - 3 ? `${last.slice(0, maxChars - 3)}...` : `${last}...`;
  }
  return lines;
}

/**
 * Validate SVG well-formedness and GitHub Camo CSP constraints.
 */
export function validateSvg(svg, label) {
  const trimmed = svg.trim();
  if (!trimmed.startsWith("<svg ") || !trimmed.endsWith("</svg>")) {
    throw new Error(`${label}: Invalid SVG root boundaries.`);
  }
  if (/<script\b/i.test(trimmed) || /on[a-z]+\s*=/i.test(trimmed)) {
    throw new Error(`${label}: Forbidden script or event handler detected.`);
  }
  if (/https?:\/\//i.test(trimmed.replace(/xmlns="[^"]+"/g, ""))) {
    throw new Error(`${label}: External URL detected inside SVG.`);
  }
  if (!/viewBox="0 0 \d+ \d+"/.test(trimmed)) {
    throw new Error(`${label}: Missing explicit viewBox.`);
  }
}

/**
 * Build a 12s animated GIF (2s build, 8s hold, 2s clear) at full native card resolution
 * with a 128-color palette that pins exact text & theme colors so typography stays sharp.
 */
export async function renderAnimatedGif({ svgAt, width, height, fontFiles, outPath, pinnedHexes = [] }) {
  const schedule = [];
  // 0.0s .. 2.0s build: 16 frames x 125ms
  for (let i = 0; i < 16; i++) {
    schedule.push({ t: (i * 2.0) / 15, delay: 125 });
  }
  // 2.0s .. 10.0s hold: 1 static finished frame held for 8000ms
  schedule.push({ t: 5.0, delay: 8000 });
  // 10.0s .. 12.0s clear: 8 frames x 250ms
  for (let i = 0; i < 8; i++) {
    schedule.push({ t: 10.0 + (i * 2.0) / 7, delay: 250 });
  }

  const resvgOpts = {
    font: {
      fontFiles,
      loadSystemFonts: false,
      defaultFontFamily: "JetBrains Mono",
      monospaceFamily: "JetBrains Mono",
    },
    shapeRendering: 2,
    textRendering: 1,
  };

  // Cache pixels getter once per RenderedImage (pixels is an N-API getter returning a new Buffer on each access)
  const holdPix = new Resvg(svgAt(5.0), resvgOpts).render().pixels;
  const midPix = new Resvg(svgAt(1.0), resvgOpts).render().pixels;
  const stride = 3;
  const countA = Math.floor(holdPix.length / (4 * stride));
  const countB = Math.floor(midPix.length / (4 * stride));
  const samplePixels = new Uint8Array((countA + countB) * 4);
  for (let i = 0; i < countA; i++) {
    const src = i * stride * 4;
    const dst = i * 4;
    samplePixels[dst] = holdPix[src];
    samplePixels[dst + 1] = holdPix[src + 1];
    samplePixels[dst + 2] = holdPix[src + 2];
    samplePixels[dst + 3] = holdPix[src + 3];
  }
  for (let i = 0; i < countB; i++) {
    const src = i * stride * 4;
    const dst = (countA + i) * 4;
    samplePixels[dst] = midPix[src];
    samplePixels[dst + 1] = midPix[src + 1];
    samplePixels[dst + 2] = midPix[src + 2];
    samplePixels[dst + 3] = midPix[src + 3];
  }

  const pinned = [...new Set(pinnedHexes.filter(Boolean))].map(hexToRgb);
  const palette = quantize(samplePixels, Math.max(32, 128 - pinned.length));
  for (const rgb of pinned) {
    if (palette.length < 128) palette.push(rgb);
    else palette[palette.length - 1] = rgb;
  }

  const gif = GIFEncoder();
  for (const step of schedule) {
    const pix = step.t === 5.0 ? holdPix : new Resvg(svgAt(step.t), resvgOpts).render().pixels;
    const index = applyPalette(pix, palette);
    gif.writeFrame(index, width, height, { palette, delay: step.delay, repeat: 0 });
  }
  gif.finish();
  await fsp.writeFile(outPath, gif.bytes());
}
