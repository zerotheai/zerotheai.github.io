/* Text X-Ray Engine v1.0.0
 * Zero-dependency client-side inspector for:
 *   1. Exact byte / UTF-16 / code-point / grapheme counts & line endings
 *   2. Invisible, zero-width, format, bidi-override, control, tag & variation chars
 *   3. Mixed-script homoglyphs (Cyrillic / Greek confusables inside Latin tokens)
 *   4. Verified UTF-8-as-Windows-1252 / Latin-1 mojibake detection & repair
 *   5. Punctuation & typography fingerprint (em/en dashes, quotes, ellipsis, etc.)
 *   6. Selective lossless cleaning with exact change receipts
 *
 * Works in both Node.js (CommonJS) and browsers (window.TextXRay).
 * All analysis runs locally; zero network requests, zero telemetry.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TextXRay = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "1.0.0";

  // Complete Windows-1252 Unicode -> byte reverse map for 0x80..0x9F
  // (plus Latin-1 C1 pass-through 0x80..0xFF via cp <= 0xFF).
  const CP1252_REV = Object.freeze({
    0x20AC: 0x80, // €
    0x201A: 0x82, // ‚
    0x0192: 0x83, // ƒ
    0x201E: 0x84, // „
    0x2026: 0x85, // …
    0x2020: 0x86, // †
    0x2021: 0x87, // ‡
    0x02C6: 0x88, // ˆ
    0x2030: 0x89, // ‰
    0x0160: 0x8A, // Š
    0x2039: 0x8B, // ‹
    0x0152: 0x8C, // Œ
    0x017D: 0x8E, // Ž
    0x2018: 0x91, // ‘
    0x2019: 0x92, // ’
    0x201C: 0x93, // “
    0x201D: 0x94, // ”
    0x2022: 0x95, // •
    0x2013: 0x96, // –
    0x2014: 0x97, // —
    0x02DC: 0x98, // ˜
    0x2122: 0x99, // ™
    0x0161: 0x9A, // š
    0x203A: 0x9B, // ›
    0x0153: 0x9C, // œ
    0x017E: 0x9E, // ž
    0x0178: 0x9F  // Ÿ
  });

  function charToByte(cp) {
    if (cp <= 0xFF) return cp;
    return Object.prototype.hasOwnProperty.call(CP1252_REV, cp) ? CP1252_REV[cp] : -1;
  }

  function isContByte(b) {
    return b >= 0x80 && b <= 0xBF;
  }

  function expectedUtf8Len(b) {
    if (b >= 0xC2 && b <= 0xDF) return 2;
    if (b >= 0xE0 && b <= 0xEF) return 3;
    if (b >= 0xF0 && b <= 0xF4) return 4;
    return 0;
  }

  const utf8FatalDecoder = typeof TextDecoder !== "undefined"
    ? new TextDecoder("utf-8", { fatal: true })
    : null;

  const utf8Encoder = typeof TextEncoder !== "undefined"
    ? new TextEncoder()
    : null;

  function decodeUtf8Strict(bytes) {
    if (utf8FatalDecoder) {
      try {
        return utf8FatalDecoder.decode(new Uint8Array(bytes));
      } catch (_) {
        return null;
      }
    }
    // Minimal fallback if TextDecoder is unavailable
    try {
      const pct = bytes.map((b) => "%" + b.toString(16).padStart(2, "0")).join("");
      return decodeURIComponent(pct);
    } catch (_) {
      return null;
    }
  }

  function utf8ByteLength(str) {
    if (utf8Encoder) return utf8Encoder.encode(str).length;
    let total = 0;
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      if (cp <= 0x7F) total += 1;
      else if (cp <= 0x7FF) total += 2;
      else if (cp <= 0xFFFF) total += 3;
      else total += 4;
    }
    return total;
  }

  // Known special characters: [codePoint, shortTag, category, name, defaultStrip]
  // Categories: invisible | space | bidi | control | tag | variation | replacement
  const SPECIAL_CHARS = new Map([
    // Zero-width & invisible formatters
    [0x00AD, ["SHY", "invisible", "Soft Hyphen", true]],
    [0x034F, ["CGJ", "invisible", "Combining Grapheme Joiner", true]],
    [0x061C, ["ALM", "bidi", "Arabic Letter Mark", false]],
    [0x180E, ["MVS", "invisible", "Mongolian Vowel Separator", true]],
    [0x200B, ["ZWSP", "invisible", "Zero Width Space", true]],
    [0x200C, ["ZWNJ", "invisible", "Zero Width Non-Joiner", false]],
    [0x200D, ["ZWJ", "invisible", "Zero Width Joiner", false]],
    [0x2060, ["WJ", "invisible", "Word Joiner", true]],
    [0x2061, ["FA", "invisible", "Function Application", true]],
    [0x2062, ["IT", "invisible", "Invisible Times", true]],
    [0x2063, ["IS", "invisible", "Invisible Separator", true]],
    [0x2064, ["IP", "invisible", "Invisible Plus", true]],
    [0xFEFF, ["BOM", "invisible", "Byte Order Mark / ZWNBSP", true]],
    [0xFFFC, ["OBJ", "control", "Object Replacement Character", true]],
    [0xFFFD, ["REPL", "replacement", "Replacement Character (broken decode)", false]],

    // Bidi controls (Trojan Source / display-order risks)
    [0x200E, ["LRM", "bidi", "Left-to-Right Mark", true]],
    [0x200F, ["RLM", "bidi", "Right-to-Left Mark", true]],
    [0x202A, ["LRE", "bidi", "Left-to-Right Embedding", true]],
    [0x202B, ["RLE", "bidi", "Right-to-Left Embedding", true]],
    [0x202C, ["PDF", "bidi", "Pop Directional Formatting", true]],
    [0x202D, ["LRO", "bidi", "Left-to-Right Override", true]],
    [0x202E, ["RLO", "bidi", "Right-to-Left Override", true]],
    [0x2066, ["LRI", "bidi", "Left-to-Right Isolate", true]],
    [0x2067, ["RLI", "bidi", "Right-to-Left Isolate", true]],
    [0x2068, ["FSI", "bidi", "First Strong Isolate", true]],
    [0x2069, ["PDI", "bidi", "Pop Directional Isolate", true]],

    // Unusual whitespace & Unicode line separators
    [0x00A0, ["NBSP", "space", "Non-Breaking Space", true]],
    [0x1680, ["OGSP", "space", "Ogham Space Mark", true]],
    [0x2000, ["NQSP", "space", "En Quad", true]],
    [0x2001, ["MQSP", "space", "Em Quad", true]],
    [0x2002, ["ENSP", "space", "En Space", true]],
    [0x2003, ["EMSP", "space", "Em Space", true]],
    [0x2004, ["3/EM", "space", "Three-Per-Em Space", true]],
    [0x2005, ["4/EM", "space", "Four-Per-Em Space", true]],
    [0x2006, ["6/EM", "space", "Six-Per-Em Space", true]],
    [0x2007, ["FSP", "space", "Figure Space", true]],
    [0x2008, ["PSP", "space", "Punctuation Space", true]],
    [0x2009, ["THSP", "space", "Thin Space", true]],
    [0x200A, ["HSP", "space", "Hair Space", true]],
    [0x2028, ["LS", "space", "Line Separator", true]],
    [0x2029, ["PS", "space", "Paragraph Separator", true]],
    [0x202F, ["NNBSP", "space", "Narrow No-Break Space", true]],
    [0x205F, ["MMSP", "space", "Medium Mathematical Space", true]],
    [0x3000, ["IDSP", "space", "Ideographic Space", true]],
    [0x0009, ["TAB", "whitespace-info", "Horizontal Tab", false]],
    [0x000B, ["VT", "control", "Vertical Tab", true]],
    [0x000C, ["FF", "control", "Form Feed", true]]
  ]);

  // Common confusable homoglyphs (Cyrillic / Greek -> visual Latin lookalike)
  const CONFUSABLES = Object.freeze({
    // Cyrillic
    0x0430: ["Cyrillic", "a"], 0x0410: ["Cyrillic", "A"],
    0x0435: ["Cyrillic", "e"], 0x0415: ["Cyrillic", "E"],
    0x043E: ["Cyrillic", "o"], 0x041E: ["Cyrillic", "O"],
    0x0440: ["Cyrillic", "p"], 0x0420: ["Cyrillic", "P"],
    0x0441: ["Cyrillic", "c"], 0x0421: ["Cyrillic", "C"],
    0x0443: ["Cyrillic", "y"], 0x0423: ["Cyrillic", "Y"],
    0x0445: ["Cyrillic", "x"], 0x0425: ["Cyrillic", "X"],
    0x0456: ["Cyrillic", "i"], 0x0406: ["Cyrillic", "I"],
    0x0458: ["Cyrillic", "j"], 0x0408: ["Cyrillic", "J"],
    0x0455: ["Cyrillic", "s"], 0x0405: ["Cyrillic", "S"],
    0x04BB: ["Cyrillic", "h"], 0x04BA: ["Cyrillic", "H"],
    0x0412: ["Cyrillic", "B"], 0x041D: ["Cyrillic", "H"],
    0x041A: ["Cyrillic", "K"], 0x041C: ["Cyrillic", "M"],
    0x0422: ["Cyrillic", "T"], 0x04CF: ["Cyrillic", "l"],
    0x0501: ["Cyrillic", "d"], 0x051B: ["Cyrillic", "q"],
    0x051D: ["Cyrillic", "w"],
    // Greek
    0x03B1: ["Greek", "a"], 0x0391: ["Greek", "A"],
    0x0392: ["Greek", "B"], 0x03B5: ["Greek", "e"],
    0x0395: ["Greek", "E"], 0x0396: ["Greek", "Z"],
    0x0397: ["Greek", "H"], 0x03B9: ["Greek", "i"],
    0x0399: ["Greek", "I"], 0x03BA: ["Greek", "k"],
    0x039A: ["Greek", "K"], 0x039C: ["Greek", "M"],
    0x03BD: ["Greek", "v"], 0x039D: ["Greek", "N"],
    0x03BF: ["Greek", "o"], 0x039F: ["Greek", "O"],
    0x03C1: ["Greek", "p"], 0x03A1: ["Greek", "P"],
    0x03C4: ["Greek", "t"], 0x03A4: ["Greek", "T"],
    0x03C5: ["Greek", "u"], 0x03A5: ["Greek", "Y"],
    0x03C7: ["Greek", "x"], 0x03A7: ["Greek", "X"],
    0x03F2: ["Greek", "c"], 0x03F9: ["Greek", "C"]
  });

  function formatCP(cp) {
    return "U+" + cp.toString(16).toUpperCase().padStart(4, "0");
  }

  function isLatinLetter(cp) {
    return (cp >= 0x41 && cp <= 0x5A) ||
      (cp >= 0x61 && cp <= 0x7A) ||
      (cp >= 0x00C0 && cp <= 0x024F);
  }

  function isPictographic(ch) {
    if (!ch) return false;
    const cp = ch.codePointAt(0);
    if (cp < 0x00A9) return false;
    try {
      return /\p{Extended_Pictographic}/u.test(ch) || (cp >= 0x1F3FB && cp <= 0x1F3FF) || cp === 0xFE0F;
    } catch (_) {
      return cp >= 0x2000;
    }
  }

  function classifyChar(ch, prevCh, nextCh) {
    const cp = ch.codePointAt(0);
    const info = SPECIAL_CHARS.get(cp);
    if (info) {
      let [tag, category, name, strip] = info;
      if (cp === 0x200D) {
        // Distinguish emoji ZWJ sequences from suspicious bare ZWJ
        const emojiJoin = isPictographic(prevCh) || isPictographic(nextCh);
        if (emojiJoin) {
          return { cp, hex: formatCP(cp), tag: "ZWJ·E", category: "zwj-emoji", name: "Zero Width Joiner (inside emoji sequence)", defaultStrip: false };
        }
      }
      return { cp, hex: formatCP(cp), tag, category, name, defaultStrip: strip };
    }
    // Other C0 control chars (skip \n=0x0A, \r=0x0D)
    if (cp < 0x20 && cp !== 0x0A && cp !== 0x0D && cp !== 0x09) {
      return { cp, hex: formatCP(cp), tag: "C0:" + cp.toString(16).toUpperCase().padStart(2, "0"), category: "control", name: "C0 Control Character", defaultStrip: true };
    }
    if (cp === 0x7F) {
      return { cp, hex: "U+007F", tag: "DEL", category: "control", name: "Delete Control Character", defaultStrip: true };
    }
    if (cp >= 0x80 && cp <= 0x9F) {
      return { cp, hex: formatCP(cp), tag: "C1:" + cp.toString(16).toUpperCase(), category: "control", name: "C1 Control Character (often Latin-1 mojibake remnant)", defaultStrip: true };
    }
    // Unicode Tag characters (U+E0000..U+E007F) — used in invisible watermarking / prompt injection (except regional tag seq)
    if (cp >= 0xE0000 && cp <= 0xE007F) {
      const ascii = cp >= 0xE0020 && cp <= 0xE007E ? String.fromCharCode(cp - 0xE0000) : "";
      return {
        cp,
        hex: formatCP(cp),
        tag: ascii ? "TAG:" + ascii : "TAG",
        category: "tag",
        name: ascii ? "Unicode Tag Character (hidden '" + ascii + "')" : "Unicode Tag Character",
        defaultStrip: true
      };
    }
    // Variation Selectors
    if ((cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xE0100 && cp <= 0xE01EF)) {
      if (cp === 0xFE0F && isPictographic(prevCh)) {
        return null; // normal emoji presentation selector
      }
      if (cp === 0xFE0E && isPictographic(prevCh)) {
        return null; // normal text presentation selector
      }
      return { cp, hex: formatCP(cp), tag: "VS" + (cp <= 0xFE0F ? (cp - 0xFE00 + 1) : (cp - 0xE0100 + 17)), category: "variation", name: "Variation Selector (not attached to emoji)", defaultStrip: false };
    }
    return null;
  }

  // Strict single-pass UTF-8-as-CP1252 / Latin-1 mojibake scanner
  function mojibakePass(str) {
    const chars = Array.from(str);
    const out = [];
    const findings = [];
    let i = 0;

    while (i < chars.length) {
      const cp = chars[i].codePointAt(0);
      const b0 = charToByte(cp);
      const seqLen = b0 >= 0 ? expectedUtf8Len(b0) : 0;

      if (seqLen >= 2 && i + seqLen <= chars.length) {
        const bytes = [b0];
        let ok = true;
        for (let k = 1; k < seqLen; k++) {
          const bk = charToByte(chars[i + k].codePointAt(0));
          if (!isContByte(bk)) {
            ok = false;
            break;
          }
          bytes.push(bk);
        }

        if (ok) {
          // Guard against false positives on ordinary Latin-1 letters:
          // - 2-byte 0xC2: require 0xA0..0xBF (printable Latin-1 symbols/NBSP)
          // - 2-byte 0xC3: valid UTF-8 for U+00C0..U+00FF (accented Latin mojibake like Ã©, Ã±)
          // - 2-byte 0xC4..0xDF: require at least one CP1252/symbol/control cont byte OR valid decoded letter
          // - 3-byte & 4-byte: extremely specific UTF-8 byte signatures
          let plausible = false;
          if (seqLen === 4 || seqLen === 3) {
            plausible = true;
          } else if (seqLen === 2) {
            if (b0 === 0xC2 && bytes[1] >= 0x80 && bytes[1] <= 0xBF) plausible = true;
            else if (b0 === 0xC3 && bytes[1] >= 0x80 && bytes[1] <= 0xBF) plausible = true;
            else if (b0 >= 0xC4 && b0 <= 0xDF) {
              // Avoid matching normal pairs like "Ð±" in rare contexts unless it's clearly mojibake
              // Still require b1 in CP1252/symbol/control range (0x80..0xBF) which already excludes plain ASCII.
              plausible = bytes[1] >= 0x80 && bytes[1] <= 0xBF;
            }
          }

          if (plausible) {
            const decoded = decodeUtf8Strict(bytes);
            if (decoded && Array.from(decoded).length === 1) {
              const dcp = decoded.codePointAt(0);
              // Reject PUA / lone surrogates / replacement char / ASCII controls
              const allowC1 = b0 === 0xC2 && dcp >= 0x80 && dcp <= 0x9F;
              const cleanTarget = (dcp >= 0xA0 || allowC1) && dcp !== 0xFFFD && !(dcp >= 0xE000 && dcp <= 0xF8FF);
              if (cleanTarget) {
                const from = chars.slice(i, i + seqLen).join("");
                // Never "repair" if somehow identical
                if (from !== decoded) {
                  findings.push({
                    index: out.join("").length,
                    from,
                    to: decoded,
                    toCodePoint: formatCP(dcp),
                    bytes: bytes.map((b) => "0x" + b.toString(16).toUpperCase().padStart(2, "0"))
                  });
                  out.push(decoded);
                  i += seqLen;
                  continue;
                }
              }
            }
          }
        }
      }

      out.push(chars[i]);
      i += 1;
    }

    return { text: out.join(""), findings };
  }

  function detectMojibake(str) {
    let current = str;
    const allFixes = [];
    let passes = 0;

    for (let p = 1; p <= 6; p++) {
      const res = mojibakePass(current);
      if (res.findings.length === 0) break;
      passes = p;
      current = res.text;
      allFixes.push(...res.findings.map((f) => Object.assign({ pass: p }, f)));
    }

    // Group unique replacement pairs for compact receipts
    const pairCounts = new Map();
    for (const f of allFixes) {
      const key = f.from + "\u0000" + f.to + "\u0000" + f.toCodePoint;
      pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
    }
    const summary = Array.from(pairCounts.entries())
      .map(([k, count]) => {
        const [from, to, toCodePoint] = k.split("\u0000");
        return { from, to, toCodePoint, count };
      })
      .sort((a, b) => b.count - a.count);

    return {
      detected: allFixes.length > 0,
      passes,
      count: allFixes.length,
      repairedText: current,
      summary,
      sampleFixes: allFixes.slice(0, 60)
    };
  }

  // Detect mixed-script homoglyphs inside individual word tokens
  function detectHomoglyphs(str) {
    const tokenRe = /[\p{L}\p{M}\p{N}_-]+/gu;
    const flaggedTokens = [];
    const charIndices = new Map(); // code-point index -> info
    let match;

    // Build UTF-16 -> code-point index offset map only when needed
    while ((match = tokenRe.exec(str)) !== null) {
      const token = match[0];
      const chars = Array.from(token);
      let hasLatin = false;
      const suspicious = [];

      let utf16Offset = match.index;
      for (const ch of chars) {
        const cp = ch.codePointAt(0);
        if (isLatinLetter(cp)) hasLatin = true;
        if (Object.prototype.hasOwnProperty.call(CONFUSABLES, cp)) {
          const [script, looksLike] = CONFUSABLES[cp];
          suspicious.push({
            char: ch,
            hex: formatCP(cp),
            script,
            looksLike,
            utf16Index: utf16Offset,
            note: script === "Greek"
              ? "Check context: could be scientific/math notation (e.g. α1-adrenergic, μm) or a confusable."
              : "Check context: Cyrillic lookalike inside a Latin token."
          });
        }
        utf16Offset += ch.length;
      }

      if (hasLatin && suspicious.length > 0) {
        flaggedTokens.push({
          token,
          index: match.index,
          chars: suspicious
        });
        for (const s of suspicious) {
          charIndices.set(s.utf16Index, s);
        }
      }
    }

    return {
      tokenCount: flaggedTokens.length,
      charCount: charIndices.size,
      tokens: flaggedTokens.slice(0, 40),
      charIndices
    };
  }

  function countGraphemes(str) {
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      try {
        const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
        let n = 0;
        for (const _ of seg.segment(str)) n++;
        return { count: n, exact: true };
      } catch (_) { /* fall through */ }
    }
    return { count: Array.from(str).length, exact: false };
  }

  function countLineEndings(str) {
    let crlf = 0;
    let lf = 0;
    let cr = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c === 0x0D) {
        if (str.charCodeAt(i + 1) === 0x0A) {
          crlf++;
          i++;
        } else {
          cr++;
        }
      } else if (c === 0x0A) {
        lf++;
      }
    }
    return {
      crlf,
      lf,
      cr,
      mixed: [crlf, lf, cr].filter((v) => v > 0).length > 1,
      lines: str.length === 0 ? 0 : crlf + lf + cr + 1
    };
  }

  function countTypography(str) {
    const counts = {
      emDash: (str.match(/\u2014/g) || []).length,
      enDash: (str.match(/\u2013/g) || []).length,
      spacedHyphen: (str.match(/ - /g) || []).length,
      doubleHyphen: (str.match(/--/g) || []).length,
      curlySingle: (str.match(/[\u2018\u2019]/g) || []).length,
      straightSingle: (str.match(/'/g) || []).length,
      curlyDouble: (str.match(/[\u201C\u201D]/g) || []).length,
      straightDouble: (str.match(/"/g) || []).length,
      ellipsisUnicode: (str.match(/\u2026/g) || []).length,
      ellipsisAscii: (str.match(/\.\.\./g) || []).length,
      exclamation: (str.match(/!/g) || []).length,
      question: (str.match(/\?/g) || []).length
    };
    const chars = Array.from(str);
    const nonAscii = chars.reduce((acc, ch) => acc + (ch.codePointAt(0) > 0x7F ? 1 : 0), 0);
    counts.nonAsciiCount = nonAscii;
    counts.nonAsciiPct = chars.length ? Math.round((nonAscii / chars.length) * 1000) / 10 : 0;
    return counts;
  }

  function analyze(rawText) {
    const text = typeof rawText === "string" ? rawText : String(rawText || "");
    const chars = Array.from(text);
    const graphemeInfo = countGraphemes(text);
    const lineEndings = countLineEndings(text);
    const utf8Bytes = utf8ByteLength(text);

    const specialSummaryMap = new Map();
    const categoryCounts = {
      invisible: 0,
      space: 0,
      bidi: 0,
      control: 0,
      tag: 0,
      variation: 0,
      replacement: 0,
      zwjEmoji: 0,
      tab: 0
    };
    const annotatedTokens = [];
    const homoglyphs = detectHomoglyphs(text);

    let utf16Pos = 0;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const prevCh = i > 0 ? chars[i - 1] : null;
      const nextCh = i + 1 < chars.length ? chars[i + 1] : null;
      const spec = classifyChar(ch, prevCh, nextCh);
      const hg = homoglyphs.charIndices.get(utf16Pos);

      if (spec) {
        if (spec.category === "zwj-emoji") categoryCounts.zwjEmoji++;
        else if (spec.category === "whitespace-info") categoryCounts.tab++;
        else if (Object.prototype.hasOwnProperty.call(categoryCounts, spec.category)) categoryCounts[spec.category]++;

        const existing = specialSummaryMap.get(spec.hex);
        if (existing) existing.count++;
        else {
          specialSummaryMap.set(spec.hex, {
            hex: spec.hex,
            tag: spec.tag,
            category: spec.category,
            name: spec.name,
            defaultStrip: spec.defaultStrip,
            count: 1
          });
        }
        annotatedTokens.push({ kind: spec.category, tag: spec.tag, hex: spec.hex, name: spec.name, raw: ch });
      } else if (hg) {
        annotatedTokens.push({
          kind: "homoglyph",
          tag: hg.script.slice(0, 3).toUpperCase() + ":" + ch,
          hex: hg.hex,
          name: hg.script + " letter visually similar to Latin '" + hg.looksLike + "'",
          raw: ch
        });
      } else if (ch === "\r" && nextCh === "\n") {
        annotatedTokens.push({ kind: "eol", tag: "CRLF", hex: "U+000D U+000A", name: "Windows CRLF line ending", raw: "\r\n" });
        annotatedTokens.push({ kind: "text", raw: "\n" });
        i++;
        utf16Pos += 2;
        continue;
      } else if (ch === "\r") {
        annotatedTokens.push({ kind: "eol", tag: "CR", hex: "U+000D", name: "Lone Carriage Return", raw: "\r" });
      } else {
        // Merge consecutive plain text chars for efficient rendering
        const last = annotatedTokens[annotatedTokens.length - 1];
        if (last && last.kind === "text") last.raw += ch;
        else annotatedTokens.push({ kind: "text", raw: ch });
      }
      utf16Pos += ch.length;
    }

    const specialSummary = Array.from(specialSummaryMap.values()).sort((a, b) => b.count - a.count);
    const mojibake = detectMojibake(text);
    const typography = countTypography(text);

    // Check typography on mojibake-repaired text too (just like Exp #4 caught hidden en-dashes!)
    const typographyAfterRepair = mojibake.detected ? countTypography(mojibake.repairedText) : null;

    const riskyCount =
      categoryCounts.invisible +
      categoryCounts.bidi +
      categoryCounts.control +
      categoryCounts.tag +
      categoryCounts.replacement +
      homoglyphs.charCount;

    return {
      version: VERSION,
      lengths: {
        utf8Bytes,
        utf16Units: text.length,
        codePoints: chars.length,
        graphemes: graphemeInfo.count,
        graphemesExact: graphemeInfo.exact,
        words: (text.trim().match(/\S+/g) || []).length
      },
      lineEndings,
      categories: categoryCounts,
      riskyCount,
      specialSummary,
      homoglyphs: {
        tokenCount: homoglyphs.tokenCount,
        charCount: homoglyphs.charCount,
        tokens: homoglyphs.tokens
      },
      mojibake,
      typography,
      typographyAfterRepair,
      annotatedTokens: annotatedTokens.slice(0, 6000),
      annotatedTruncated: annotatedTokens.length > 6000
    };
  }

  function clean(rawText, options) {
    const opts = Object.assign({
      fixMojibake: true,
      stripInvisible: true,
      keepEmojiZwj: true,
      stripBidi: true,
      stripControl: true,
      stripTags: true,
      normalizeSpaces: true,
      normalizeLineEndings: true,
      straightenQuotes: false,
      asciiDashes: false
    }, options || {});

    let text = typeof rawText === "string" ? rawText : String(rawText || "");
    const actions = [];

    if (opts.fixMojibake) {
      const m = detectMojibake(text);
      if (m.detected) {
        text = m.repairedText;
        actions.push("Repaired " + m.count + " verified UTF-8 mojibake sequence" + (m.count === 1 ? "" : "s") + " (" + m.passes + " pass" + (m.passes === 1 ? "" : "es") + ")");
      }
    }

    if (opts.normalizeLineEndings) {
      let replaced = 0;
      text = text.replace(/\r\n|\r|\u2028|\u2029/g, () => {
        replaced++;
        return "\n";
      });
      if (replaced) actions.push("Normalized " + replaced + " line ending" + (replaced === 1 ? "" : "s") + " to LF");
    }

    const chars = Array.from(text);
    const rebuilt = [];
    let strippedInvisible = 0;
    let strippedBidi = 0;
    let strippedControl = 0;
    let strippedTags = 0;
    let replacedSpaces = 0;

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const prevCh = i > 0 ? chars[i - 1] : null;
      const nextCh = i + 1 < chars.length ? chars[i + 1] : null;
      const spec = classifyChar(ch, prevCh, nextCh);

      if (spec) {
        if (spec.category === "zwj-emoji" && opts.keepEmojiZwj) {
          rebuilt.push(ch);
          continue;
        }
        if ((spec.category === "invisible" || spec.category === "zwj-emoji") && opts.stripInvisible) {
          strippedInvisible++;
          continue;
        }
        if (spec.category === "bidi" && opts.stripBidi) {
          strippedBidi++;
          continue;
        }
        if (spec.category === "control" && opts.stripControl) {
          strippedControl++;
          continue;
        }
        if (spec.category === "tag" && opts.stripTags) {
          strippedTags++;
          continue;
        }
        if (spec.category === "space" && opts.normalizeSpaces) {
          rebuilt.push(" ");
          replacedSpaces++;
          continue;
        }
      }
      rebuilt.push(ch);
    }

    text = rebuilt.join("");
    if (strippedInvisible) actions.push("Stripped " + strippedInvisible + " invisible/zero-width char" + (strippedInvisible === 1 ? "" : "s"));
    if (strippedBidi) actions.push("Stripped " + strippedBidi + " bidi control" + (strippedBidi === 1 ? "" : "s"));
    if (strippedControl) actions.push("Stripped " + strippedControl + " control char" + (strippedControl === 1 ? "" : "s"));
    if (strippedTags) actions.push("Stripped " + strippedTags + " Unicode tag char" + (strippedTags === 1 ? "" : "s"));
    if (replacedSpaces) actions.push("Converted " + replacedSpaces + " unusual space" + (replacedSpaces === 1 ? "" : "s") + " to ASCII space");

    if (opts.straightenQuotes) {
      let q = 0;
      text = text.replace(/[\u2018\u2019]/g, () => { q++; return "'"; })
        .replace(/[\u201C\u201D]/g, () => { q++; return '"'; })
        .replace(/\u2026/g, () => { q++; return "..."; });
      if (q) actions.push("Straightened " + q + " curly quote/ellipsis char" + (q === 1 ? "" : "s"));
    }

    if (opts.asciiDashes) {
      let d = 0;
      text = text.replace(/\u2014/g, () => { d++; return " -- "; })
        .replace(/\u2013/g, () => { d++; return " - "; });
      if (d) actions.push("Converted " + d + " em/en dash" + (d === 1 ? "" : "es") + " to ASCII");
    }

    return {
      text,
      changed: text !== (typeof rawText === "string" ? rawText : String(rawText || "")),
      actions
    };
  }

  return {
    version: VERSION,
    analyze,
    clean,
    detectMojibake,
    detectHomoglyphs
  };
});
