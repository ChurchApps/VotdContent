const BASE_URL = new URL("./", import.meta.url).href;
const cache = new Map();
const imageCache = new Map();
const fontCache = new Map();

const RESOLUTIONS = {
  "4k": { "16x9": [3840, 2160], "9x16": [2160, 3840], "1x1": [2000, 2000] },
  "1080p": { "16x9": [1920, 1080], "9x16": [1080, 1920], "1x1": [1200, 1200] },
  "720p": { "16x9": [1280, 720], "9x16": [720, 1280], "1x1": [720, 720] },
  "thumb": { "16x9": [480, 270], "9x16": [270, 480], "1x1": [320, 320] },
};

const GRADIENTS = [
  ["#0f2027", "#2c5364"],
  ["#1a1c2c", "#5d4157"],
  ["#134e5e", "#4e4376"],
  ["#1d2b64", "#2c3e50"],
];

const DEFAULT_VERSE = {
  x: 0.1, y: 0.18, width: 0.8, height: 0.52,
  style: "font-family: Georgia, serif; font-weight: 600; color: #ffffff; text-align: center; line-height: 1.38; text-shadow: rgba(0, 0, 0, 0.45); padding: 2%;",
};

const DEFAULT_REF = {
  x: 0.1, y: 0.74, width: 0.8, height: 0.1,
  style: "font-family: Georgia, serif; font-weight: 500; color: rgba(255, 255, 255, 0.88); text-align: center; line-height: 1.2; text-shadow: rgba(0, 0, 0, 0.45); padding: 1.5%;",
};

async function fetchJson(url) {
  if (!cache.has(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
    cache.set(url, await res.json());
  }
  return cache.get(url);
}

export function getDay(input) {
  if (input != null && /^\d+$/.test(String(input))) {
    return Math.min(366, Math.max(1, parseInt(input, 10)));
  }
  const d = input ? new Date(input) : new Date();
  const start = new Date(d.getFullYear(), 0, 0);
  const diff = d - start + (start.getTimezoneOffset() - d.getTimezoneOffset()) * 60000;
  return Math.min(366, Math.max(1, Math.floor(diff / 86400000)));
}

function resolveLocale(data, requestedLang, requestedTranslation) {
  const locales = data.locales || {};
  const fallback = data.default || Object.keys(locales)[0] || "en";
  const tag = String(requestedLang || "").toLowerCase().split("-")[0];

  let lang = locales[tag]
    ? tag
    : Object.keys(locales).find((k) => (locales[k].aliases || []).includes(tag)) || fallback;

  if (!Object.keys(locales[lang]?.translations || {}).length) lang = fallback;

  const translations = locales[lang]?.translations || {};
  const req = String(requestedTranslation || "").toLowerCase();
  const translation = translations[req] ? req : Object.keys(translations)[0];

  return { lang, translation, translationName: translations[translation] || translation };
}

export async function getVotd({ day, lang, translation, text, reference, baseUrl = BASE_URL } = {}) {
  const resolvedBase = new URL(baseUrl, typeof location !== "undefined" ? location.href : BASE_URL).href;
  const base = resolvedBase.endsWith("/") ? resolvedBase : `${resolvedBase}/`;
  const data = await fetchJson(`${base}data.json`);
  const resolvedDay = getDay(day);

  const browserLang = typeof navigator !== "undefined" ? navigator.language : "";
  let res = resolveLocale(data, lang || browserLang, translation);
  let file = null;
  let verse = null;

  if (text === undefined || reference === undefined) {
    file = await fetchJson(`${base}verses/${res.lang}/${res.translation}.json`);
    verse = file.verses?.[String(resolvedDay)];

    // Fallback to default locale/translation if this day isn't translated yet
    if ((!verse || !verse.text) && res.lang !== (data.default || "en")) {
      res = resolveLocale(data, data.default || "en");
      file = await fetchJson(`${base}verses/${res.lang}/${res.translation}.json`);
      verse = file.verses?.[String(resolvedDay)];
    }
    if (!verse && text === undefined) throw new Error(`Verse not found for day ${resolvedDay}`);
  }

  const imageBaseUrl = `${base}images/${resolvedDay}/`;
  const imageConfig = await fetchJson(`${imageBaseUrl}format.json`).catch(() => null);

  return {
    day: resolvedDay,
    lang: res.lang,
    translation: res.translation,
    translationName: file?.name || res.translationName,
    abbreviation: text ? "" : file?.abbreviation || res.translation.toUpperCase(),
    reference: reference ?? verse?.reference ?? "",
    text: text ?? verse?.text ?? "",
    html: text ? "" : verse?.html || "",
    imageBaseUrl,
    imageConfig,
    data,
  };
}

async function ensureCustomFont(fontName, baseUrl) {
  if (!fontName || typeof FontFace === "undefined") return;
  const name = fontName.split(",")[0].replace(/["']/g, "").trim();
  if (!name || fontCache.has(name)) return fontCache.get(name);

  const promise = (async () => {
    const fontsBase = `${baseUrl}images/fonts/`;
    const files = await fetchJson(`${fontsBase}fonts.json`).catch(() => []);
    const match = files.find((f) => f.replace(/\.[^.]+$/, "").toLowerCase() === name.toLowerCase());
    if (!match) return;
    const face = new FontFace(name, `url(${fontsBase}${encodeURIComponent(match)})`);
    await face.load();
    document.fonts.add(face);
  })().catch(() => {});

  fontCache.set(name, promise);
  return promise;
}

function loadImage(url) {
  if (imageCache.has(url)) return imageCache.get(url);
  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      imageCache.delete(url);
      reject(err);
    };
    img.src = url;
  });
  imageCache.set(url, promise);
  return promise;
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) line = test;
    else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function parseCss(css) {
  const out = {};
  if (!css || typeof css !== "string") return out;
  for (const part of css.split(";")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

const RESERVED_KEYS = new Set(["style", "x", "y", "width", "height"]);

function mergeTextCfg(defaults, base = {}, aspect = {}) {
  const css = { ...parseCss(defaults.style), ...parseCss(base.style), ...parseCss(aspect.style) };
  const pad = css["padding"];
  const tags = {};
  for (const src of [base, aspect]) {
    for (const [k, v] of Object.entries(src || {})) {
      if (!RESERVED_KEYS.has(k) && typeof v === "string" && v.trim()) {
        tags[k.toLowerCase()] = { ...tags[k.toLowerCase()], ...parseCss(v) };
      }
    }
  }
  return {
    x: aspect.x ?? defaults.x,
    y: aspect.y ?? defaults.y,
    width: aspect.width ?? defaults.width,
    height: aspect.height ?? defaults.height,
    font: css["font-family"] || "Georgia, serif",
    weight: css["font-weight"] || 600,
    fontStyle: css["font-style"] || "",
    color: css["color"] || "#ffffff",
    align: css["text-align"] || "center",
    lineHeight: parseFloat(css["line-height"]) || 1.35,
    textTransform: css["text-transform"] || "",
    letterSpacing: css["letter-spacing"] || "0px",
    background: css["background"] || css["background-color"] || "",
    textShadow: css["text-shadow"] || "",
    opacity: css["opacity"] !== undefined ? parseFloat(css["opacity"]) : undefined,
    padding: pad ? (pad.endsWith("%") ? parseFloat(pad) / 100 : parseFloat(pad)) : 0,
    tags,
  };
}

function quoteFontFamily(font) {
  return String(font || "Georgia, serif")
    .split(",")
    .map((p) => {
      const t = p.trim().replace(/^["']|["']$/g, "");
      return /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(t) ? t : `"${t}"`;
    })
    .join(", ");
}

function applyTextTransform(str, transform) {
  if (transform === "uppercase") return str.toUpperCase();
  if (transform === "lowercase") return str.toLowerCase();
  if (transform === "capitalize") return str.replace(/\b\w/g, (c) => c.toUpperCase());
  return str;
}

function parseRichTokens(html, baseCfg) {
  const tokens = [];
  const stack = [];
  const parts = html.split(/(<\/?[a-zA-Z][a-zA-Z0-9-]*>)/g);

  for (const part of parts) {
    if (!part) continue;
    const open = part.match(/^<([a-zA-Z][a-zA-Z0-9-]*)>$/);
    if (open) { stack.push(open[1].toLowerCase()); continue; }
    const close = part.match(/^<\/([a-zA-Z][a-zA-Z0-9-]*)>$/);
    if (close) {
      const idx = stack.lastIndexOf(close[1].toLowerCase());
      if (idx !== -1) stack.splice(idx, 1);
      continue;
    }

    const activeCss = {};
    for (const t of stack) Object.assign(activeCss, baseCfg.tags?.[t] || {});
    const fsRaw = activeCss["font-size"] || "";
    const sizeScale = fsRaw.endsWith("em") ? parseFloat(fsRaw) || 1 : fsRaw.endsWith("%") ? (parseFloat(fsRaw) || 100) / 100 : 1;

    const tokCfg = {
      font: activeCss["font-family"] || baseCfg.font,
      weight: activeCss["font-weight"] || baseCfg.weight,
      fontStyle: activeCss["font-style"] ?? baseCfg.fontStyle,
      color: activeCss["color"] || baseCfg.color,
      background: activeCss["background"] || activeCss["background-color"] || "",
      textTransform: activeCss["text-transform"] ?? baseCfg.textTransform,
      textShadow: activeCss["text-shadow"] ?? baseCfg.textShadow,
      sizeScale,
    };

    for (const word of part.trim().split(/\s+/).filter(Boolean)) {
      tokens.push({ word: applyTextTransform(word, tokCfg.textTransform), cfg: tokCfg });
    }
  }
  return tokens;
}

function drawRichTextBox(ctx, html, cfg, w, h) {
  const tokens = parseRichTokens(html, cfg);
  if (!tokens.length) return;

  const bx = cfg.x * w, by = cfg.y * h, bw = cfg.width * w, bh = cfg.height * h;
  const pad = (cfg.padding || 0) * Math.min(w, h);
  const innerW = Math.max(10, bw - pad * 2);
  const innerH = Math.max(10, bh - pad * 2);

  if (cfg.background && cfg.background !== "none" && cfg.background !== "transparent") {
    ctx.save();
    ctx.fillStyle = cfg.background;
    ctx.fillRect(bx, by, bw, bh);
    ctx.restore();
  }

  const fontFor = (t, baseSize) => {
    const s = Math.round(baseSize * t.cfg.sizeScale);
    const st = t.cfg.fontStyle ? `${t.cfg.fontStyle} ` : "";
    return `${st}${t.cfg.weight || 600} ${s}px ${quoteFontFamily(t.cfg.font)}`;
  };

  const lineHeightRatio = cfg.lineHeight || 1.35;

  const layout = (baseSize) => {
    const lines = [];
    let cur = [], curW = 0, curMaxS = baseSize;
    for (const tok of tokens) {
      ctx.font = fontFor(tok, baseSize);
      const ww = ctx.measureText(tok.word).width;
      const spaceW = cur.length ? ctx.measureText(" ").width : 0;
      const tokS = baseSize * tok.cfg.sizeScale;
      if (ww > innerW) return null;
      if (cur.length && curW + spaceW + ww > innerW) {
        lines.push({ items: cur, width: curW, height: curMaxS * lineHeightRatio, maxSize: curMaxS });
        cur = [{ tok, w: ww, space: 0 }];
        curW = ww;
        curMaxS = tokS;
      } else {
        cur.push({ tok, w: ww, space: spaceW });
        curW += spaceW + ww;
        curMaxS = Math.max(curMaxS, tokS);
      }
    }
    if (cur.length) lines.push({ items: cur, width: curW, height: curMaxS * lineHeightRatio, maxSize: curMaxS });
    const totalH = lines.reduce((acc, l) => acc + l.height, 0);
    return totalH <= innerH ? { lines, totalH } : null;
  };

  const minSize = Math.round(Math.min(w, h) * 0.02);
  let lo = minSize, hi = Math.round(innerH), bestSize = lo, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const res = layout(mid);
    if (res) { bestSize = mid; best = res; lo = mid + 1; }
    else hi = mid - 1;
  }
  if (!best) best = layout(minSize) || { lines: [], totalH: 0 };

  const align = cfg.align || "center";
  let y = by + pad + (innerH - best.totalH) / 2;

  ctx.save();
  if (typeof cfg.opacity === "number" && !Number.isNaN(cfg.opacity)) ctx.globalAlpha = cfg.opacity;
  ctx.textAlign = "left";

  for (const line of best.lines) {
    let x = align === "left" ? bx + pad : align === "right" ? bx + bw - pad - line.width : bx + (bw - line.width) / 2;
    const baseline = y + line.maxSize * 0.85;

    for (const item of line.items) {
      x += item.space;
      const t = item.tok;
      const s = Math.round(bestSize * t.cfg.sizeScale);
      ctx.font = fontFor(t, bestSize);

      if (t.cfg.background && t.cfg.background !== "none" && t.cfg.background !== "transparent") {
        ctx.save();
        ctx.shadowColor = "transparent";
        ctx.fillStyle = t.cfg.background;
        const padX = s * 0.16;
        const padY = s * 0.12;
        ctx.fillRect(x - padX, baseline - s * 0.85 - padY, item.w + padX * 2, s * 1.05 + padY * 2);
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = t.cfg.color || "#ffffff";
      const sh = parseShadow(t.cfg.textShadow, s * 0.25);
      if (sh) {
        ctx.shadowOffsetX = sh.offsetX;
        ctx.shadowOffsetY = sh.offsetY;
        ctx.shadowBlur = sh.blur;
        ctx.shadowColor = sh.color;
      }
      ctx.fillText(t.word, x, baseline);
      ctx.restore();

      x += item.w;
    }
    y += line.height;
  }
  ctx.restore();
}

function parseShadow(str, fallbackBlur) {
  if (!str || str === "none") return null;
  // Match optional offsetX offsetY blur color, or just color
  const colorMatch = str.match(/(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}|[a-zA-Z]+)$/);
  const color = colorMatch ? colorMatch[0] : str;
  const nums = str.slice(0, colorMatch ? colorMatch.index : 0).trim().split(/\s+/).map(parseFloat).filter(Number.isFinite);
  return {
    offsetX: nums[0] || 0,
    offsetY: nums[1] || 0,
    blur: nums[2] ?? fallbackBlur,
    color,
  };
}

function drawTextBox(ctx, text, cfg, w, h) {
  if (cfg.textTransform === "uppercase") text = text.toUpperCase();
  else if (cfg.textTransform === "lowercase") text = text.toLowerCase();
  else if (cfg.textTransform === "capitalize") text = text.replace(/\b\w/g, (c) => c.toUpperCase());

  const bx = cfg.x * w;
  const by = cfg.y * h;
  const bw = cfg.width * w;
  const bh = cfg.height * h;
  const pad = (cfg.padding || 0) * Math.min(w, h);
  const innerW = Math.max(10, bw - pad * 2);
  const innerH = Math.max(10, bh - pad * 2);

  if (cfg.background && cfg.background !== "none" && cfg.background !== "transparent") {
    ctx.save();
    ctx.fillStyle = cfg.background;
    ctx.fillRect(bx, by, bw, bh);
    ctx.restore();
  }

  const quotedFont = String(cfg.font || "Georgia, serif")
    .split(",")
    .map((p) => {
      const t = p.trim().replace(/^["']|["']$/g, "");
      return /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(t) ? t : `"${t}"`;
    })
    .join(", ");
  const fontStyle = cfg.fontStyle ? `${cfg.fontStyle} ` : "";
  const makeFont = (s) => `${fontStyle}${cfg.weight || 600} ${s}px ${quotedFont}`;

  const lineHeightRatio = cfg.lineHeight || 1.35;
  const minSize = Math.round(Math.min(w, h) * 0.02);
  let lo = minSize;
  let hi = Math.round(innerH);
  let size = lo;
  let lines = [];

  const fits = (s) => {
    ctx.font = makeFont(s);
    if ("letterSpacing" in ctx) ctx.letterSpacing = cfg.letterSpacing || "0px";
    const wrapped = wrapText(ctx, text, innerW);
    const ok =
      wrapped.length * s * lineHeightRatio <= innerH &&
      wrapped.every((l) => ctx.measureText(l).width <= innerW);
    return ok ? wrapped : null;
  };

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const wrapped = fits(mid);
    if (wrapped) {
      size = mid;
      lines = wrapped;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (!lines.length) {
    ctx.font = makeFont(size);
    if ("letterSpacing" in ctx) ctx.letterSpacing = cfg.letterSpacing || "0px";
    lines = wrapText(ctx, text, innerW);
  }

  const lineH = size * lineHeightRatio;
  const totalH = lines.length * lineH;
  const align = cfg.align || "center";
  const tx = align === "left" ? bx + pad : align === "right" ? bx + bw - pad : bx + bw / 2;
  let ty = by + pad + (innerH - totalH) / 2 + size * 0.82;

  ctx.save();
  if (typeof cfg.opacity === "number" && !Number.isNaN(cfg.opacity)) ctx.globalAlpha = cfg.opacity;
  ctx.fillStyle = cfg.color || "#ffffff";
  ctx.textAlign = align;
  ctx.font = makeFont(size);
  if ("letterSpacing" in ctx) ctx.letterSpacing = cfg.letterSpacing || "0px";
  const sh = parseShadow(cfg.textShadow, size * 0.25);
  if (sh) {
    ctx.shadowOffsetX = sh.offsetX;
    ctx.shadowOffsetY = sh.offsetY;
    ctx.shadowBlur = sh.blur;
    ctx.shadowColor = sh.color;
  }
  for (const line of lines) {
    ctx.fillText(line, tx, ty);
    ty += lineH;
  }
  ctx.restore();
}

export async function renderVotd(
  votd,
  { aspect = "16x9", resolution = "1080p", width, height, canvas } = {}
) {
  const cfg = votd.imageConfig || {};
  const aspectCfg = cfg.aspects?.[aspect] || {};
  const table = RESOLUTIONS[resolution] || RESOLUTIONS["1080p"];
  const [dw, dh] = table[aspect] || table["16x9"];

  const c = canvas || document.createElement("canvas");

  const bgCandidates =
    resolution === "thumb"
      ? ["thumb.webp", "hd.webp", "4k.webp"]
      : resolution === "4k"
        ? ["4k.webp", "hd.webp"]
        : ["hd.webp", "4k.webp"];

  let img = null;
  if (votd.imageBaseUrl) {
    for (const file of bgCandidates) {
      img = await loadImage(`${votd.imageBaseUrl}${file}`).catch(() => null);
      if (img) break;
    }
  }

  let w = width || dw;
  let h = height || dh;
  if (aspect === "original" && img && !width && !height) {
    const maxDim = Math.max(dw, dh);
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    w = Math.round(img.width * scale);
    h = Math.round(img.height * scale);
  }

  c._imgSize = img ? [img.width, img.height] : null;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = c.getContext("2d");

  // 1. Background image (cover crop, or uncropped when aspect === "original") or gradient fallback
  if (img) {
    const bgCss = { ...parseCss(cfg.style), ...parseCss(aspectCfg.style) };
    ctx.save();
    if (bgCss.filter) ctx.filter = bgCss.filter;
    if (aspect === "original") {
      ctx.drawImage(img, 0, 0, w, h);
    } else {
      const crop = aspectCfg.crop || {};
      const scale = Math.max(w / img.width, h / img.height) * Math.max(1, crop.zoom || 1);
      const dwImg = img.width * scale;
      const dhImg = img.height * scale;
      const dx = (w - dwImg) * (crop.x ?? 0.5);
      const dy = (h - dhImg) * (crop.y ?? 0.5);
      ctx.drawImage(img, dx, dy, dwImg, dhImg);
    }
    ctx.restore();
  } else {
    const [c1, c2] = GRADIENTS[(votd.day - 1) % GRADIENTS.length];
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  if (!votd.text && !votd.reference) return c;

  // 2. Merge top-level & per-aspect verse/reference areas and styles
  const verseCfg = mergeTextCfg(DEFAULT_VERSE, cfg.verse, aspectCfg.verse);
  const refCfg = mergeTextCfg(DEFAULT_REF, cfg.reference, aspectCfg.reference);

  const base = votd.imageBaseUrl ? new URL("../../", votd.imageBaseUrl).href : BASE_URL;
  const tagFonts = Object.values(verseCfg.tags || {}).map((t) => t["font-family"]).filter(Boolean);
  await Promise.all([
    ensureCustomFont(verseCfg.font, base),
    ensureCustomFont(refCfg.font, base),
    ...tagFonts.map((f) => ensureCustomFont(f, base)),
  ]);

  const hasRichTags = votd.html && Object.keys(verseCfg.tags || {}).length > 0;
  if (hasRichTags) drawRichTextBox(ctx, votd.html, verseCfg, w, h);
  else if (votd.text) drawTextBox(ctx, votd.text, verseCfg, w, h);
  if (votd.reference) {
    const refLabel = votd.abbreviation ? `${votd.reference} (${votd.abbreviation})` : votd.reference;
    drawTextBox(ctx, refLabel, refCfg, w, h);
  }

  return c;
}
