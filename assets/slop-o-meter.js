/* Slop-O-Meter Engine v1.3
 * Deterministic heuristic linter for generic AI clichés, 2026 structural habits,
 * corporate filler, and bro/marketing hype spam.
 * Not a scientific AI-authorship detector — it flags observable writing habits.
 * Works in both Node.js (CommonJS) and browsers (window.SlopOMeter).
 *
 * v1.1: Added transparent quote/code meta-example masking (enabled by default,
 *       opt-out via { ignoreQuoted: false }).
 * v1.2: Added structural_2026 category (grounded in primary fetches of Graphite
 *       2026 AI Tells & Wikipedia WP:AISIGNS), split LLM-habit signals vs
 *       bro/marketing hype spam (citing Graphite's finding that humans use '!'
 *       >100x more than three current models in article prose), and added
 *       non-penalizing informational avgWordChars metric.
 * v1.3: Calibrated on 15 real public texts (1854–2025). Fixed hashtag_spam
 *       false positives on GitHub PR/issue numbers (#52104), URL #fragments,
 *       and compiler directives (#cgo, #include). Scoped flat_rhythm to actual
 *       punctuated prose (>=60% punctuated segments) so changelogs stop tripping
 *       monotonous-rhythm flags.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.SlopOMeter = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const HARD_SLOP = [
    { re: /\bdelv(?:e|es|ed|ing)\b/gi, label: "delve", weight: 14, tip: "Say look at, dig into, test, or just state the finding." },
    { re: /\btapestr(?:y|ies)\b/gi, label: "tapestry", weight: 14, tip: "Replace with the actual mix of things." },
    { re: /\bgame[- ]chang(?:er|ing)\b/gi, label: "game-changer", weight: 14, tip: "Show what actually changed instead of announcing it." },
    { re: /\bunlock(?:ing|s|ed)?\s+(?:your|the|true|hidden)\b/gi, label: "unlock your/the...", weight: 12, tip: "Name the concrete output or action." },
    { re: /\blet['’]?s\s+dive\s+(?:in|into|deep)\b/gi, label: "let's dive in", weight: 12, tip: "Cut the throat-clearing and start on sentence two." },
    { re: /\bin\s+today['’]?s\s+(?:fast[- ]paced|digital|modern|ever[- ]changing)\s+world\b/gi, label: "in today's fast-paced world", weight: 16, tip: "Delete the entire clause. Literally everyone knows what year it is." },
    { re: /\bharness(?:ing|es|ed)?\s+the\s+power\s+of\b/gi, label: "harness the power of", weight: 14, tip: "Replace with 'use'." },
    { re: /\belevat(?:e|es|ed|ing)\s+your\b/gi, label: "elevate your...", weight: 12, tip: "Say improve, speed up, cut, or sharpen." },
    { re: /\brevolutioniz(?:e|es|ed|ing)\b/gi, label: "revolutionize", weight: 12, tip: "Reserve this for actual revolutions. Show the delta instead." },
    { re: /\bnot\s+just\s+[^.,;!?]{1,40},\s+but\b/gi, label: "not just X, but Y", weight: 10, tip: "State Y directly. This contrast cadence is overused." },
    { re: /\bhere['’]?s\s+the\s+(?:thing|truth|kicker|secret)\s*:/gi, label: "here's the thing/secret:", weight: 10, tip: "Drop the dramatic drumroll and drop the fact." },
    { re: /\bbuckle\s+up\b/gi, label: "buckle up", weight: 12, tip: "Never ask the reader to fasten a seatbelt for a text post." },
    { re: /\bstop\s+scrolling\b/gi, label: "stop scrolling", weight: 12, tip: "Earn the stop with an actual observation." },
    { re: /\bwill\s+change\s+your\s+life\b/gi, label: "will change your life", weight: 15, tip: "Lower the volume. State what problem it solves." },
    { re: /\bsecret\s+sauce\b/gi, label: "secret sauce", weight: 11, tip: "Name the actual step." },
    { re: /\bsupercharg(?:e|es|ed|ing)\b/gi, label: "supercharge", weight: 11, tip: "Give a number or concrete speed-up." },
    { re: /\bseamless(?:ly)?\b/gi, label: "seamless", weight: 9, tip: "Explain what friction got removed." },
    { re: /\bempower(?:s|ed|ing)?\b/gi, label: "empower", weight: 9, tip: "Say what people can now do." },
    { re: /\btestament\s+to\b/gi, label: "testament to", weight: 11, tip: "Say 'shows' or 'proves'." },
    { re: /\blandscape\b/gi, label: "landscape (abstract)", weight: 7, tip: "Name the actual market, feed, or platform." },
    { re: /\bembark\s+on\s+(?:a|this)\s+journey\b/gi, label: "embark on a journey", weight: 14, tip: "Say start, try, or build." },
    { re: /\btransformative\b/gi, label: "transformative", weight: 10, tip: "Describe the before and after." },
    { re: /\bparadigm\s+shift\b/gi, label: "paradigm shift", weight: 14, tip: "Just explain what replaced what." },
    { re: /\bunleash(?:es|ed|ing)?\b/gi, label: "unleash", weight: 11, tip: "Nothing in a SaaS post is a wild animal. Use a plain verb." },
    { re: /\bnext\s+level\b/gi, label: "next level", weight: 9, tip: "State the concrete bar you cleared." }
  ];

  // Structural & hedging habits elevated in Graphite (2026) and Wikipedia WP:AISIGNS.
  // Observable phrasing patterns only — NOT authorship proof.
  const STRUCTURAL_2026 = [
    { re: /\bnot\s+simply\b/gi, label: "not simply", weight: 10, tip: "State what it is directly instead of swatting down a straw-man." },
    { re: /\brather\s+than\s+(?:merely|simply|relying)\b/gi, label: "rather than merely/simply/relying", weight: 9, tip: "Name the chosen approach directly; cut the foil." },
    { re: /\bless\s+like\s+[^.,;!?]{1,40}\s+and\s+more\s+like\b/gi, label: "less like X and more like Y", weight: 9, tip: "Pick the real metaphor and drop the warm-up contrast." },
    { re: /\bnot\s+just\s+[^.,;!?]{1,40}[,;—–-]\s*it(?:['’]s|\s+is)\b/gi, label: "not just X, it's/it is Y", weight: 10, tip: "Negative parallelism (WP:AISIGNS / Graphite 2026). State Y directly." },
    { re: /\binstead,?\s+it(?:\s+is|['’]s)\b/gi, label: "instead, it is", weight: 8, tip: "Cut 'instead' and state the actual point once." },
    { re: /\bmatters\s+(?:because|more\s+than)\b/gi, label: "matters because/more than", weight: 9, tip: "Show the consequence instead of announcing that it matters." },
    { re: /\bdistinction\s+matters\b/gi, label: "distinction matters", weight: 9, tip: "Explain the trade-off directly without the throat-clearing." },
    { re: /\bwithout\s+(?:requiring|losing|sacrificing|compromising)\b/gi, label: "without requiring/sacrificing...", weight: 8, tip: "Frictionless hedging. Name the actual trade-off or cost." },
    { re: /\bis\s+genuinely\b/gi, label: "is genuinely", weight: 7, tip: "Drop 'genuinely' — evidence beats insisting you mean it." },
    { re: /\b(?:what\s+comes\s+next\b|looking\s+ahead,)/gi, label: "what comes next / looking ahead", weight: 6, tip: "Name the concrete next step or end on the sharpest fact." }
  ];

  const CORPORATE_FILLER = [
    { re: /\bleverag(?:e|es|ed|ing)\b/gi, label: "leverage", weight: 6, tip: "Usually just 'use'." },
    { re: /\bsynerg(?:y|ies|istic)\b/gi, label: "synergy", weight: 9, tip: "Say how the two things help each other." },
    { re: /\bstreamlin(?:e|es|ed|ing)\b/gi, label: "streamline", weight: 6, tip: "Show which steps got deleted." },
    { re: /\bactionable\s+(?:insights?|tips?|steps?)\b/gi, label: "actionable insights", weight: 8, tip: "Skip the label and just list the steps." },
    { re: /\becosystem\b/gi, label: "ecosystem", weight: 6, tip: "Name the tools or community." },
    { re: /\bdeep\s+dive\b/gi, label: "deep dive", weight: 7, tip: "Say breakdown, notes, or audit." },
    { re: /\bthought\s+leader(?:ship)?\b/gi, label: "thought leader", weight: 10, tip: "If you have to say it, cut it." },
    { re: /\bat\s+the\s+end\s+of\s+the\s+day\b/gi, label: "at the end of the day", weight: 7, tip: "Cut it—your sentence already knows what it means." },
    { re: /\bneedless\s+to\s+say\b/gi, label: "needless to say", weight: 7, tip: "If it's needless, don't say it." },
    { re: /\bit\s+is\s+worth\s+noting\s+that\b/gi, label: "it is worth noting that", weight: 8, tip: "Delete and start with the note." },
    { re: /\boptimal\b/gi, label: "optimal", weight: 5, tip: "Say best, fastest, or cheapest—and say by what metric." },
    { re: /\brobust\b/gi, label: "robust", weight: 6, tip: "Specify what it survived or handled." },
    { re: /\bcomprehensive\b/gi, label: "comprehensive", weight: 5, tip: "Give the count (e.g., '3 tests', '12 lines')." },
    { re: /\bnavigat(?:e|es|ed|ing)\s+the\s+complexit/gi, label: "navigate the complexities", weight: 10, tip: "Name the actual problem." }
  ];

  const HOOK_CLICHES = [
    { re: /^\s*(?:in\s+today['’]?s|have\s+you\s+ever\s+wondered|most\s+people\s+don['’]?t\s+know|unpopular\s+opinion\s*:|hot\s+take\s*:|a\s+thread\s*[🧵:]|let['’]?s\s+talk\s+about)/i, label: "generic hook template", weight: 9, tip: "Lead with the sharpest fact, mistake, or concrete observation." }
  ];

  const MAX_QUOTED_WORDS = 6;
  const MAX_QUOTED_CHARS = 50;

  function blankPreservingLines(str) {
    return str.replace(/[^\n]/g, " ");
  }

  function isShortMetaQuote(inner) {
    const trimmed = inner.trim();
    if (!trimmed || trimmed.length > MAX_QUOTED_CHARS) return false;
    return countWords(trimmed) <= MAX_QUOTED_WORDS;
  }

  function maskMetaExamples(text) {
    const masked = [];
    let out = text;

    // 1. Fenced markdown code blocks
    out = out.replace(/```[\s\S]*?```/g, match => {
      const firstLine = match.split("\n")[0].slice(0, 24);
      masked.push(firstLine + (match.length > firstLine.length ? "..." : ""));
      return blankPreservingLines(match);
    });

    // 2. Inline code spans
    out = out.replace(/`[^`\n]+`/g, match => {
      masked.push(match);
      return blankPreservingLines(match);
    });

    // 3. Short double-quoted meta-examples (straight "..." or curly “...”)
    out = out.replace(/(^|[\s(\[{:,;—–-])(["“])([^"”\n]{1,60})["”](?=$|[\s)\]}.,;:!?—–-])/g, (match, prefix, openQ, inner) => {
      if (!isShortMetaQuote(inner)) return match;
      const token = match.slice(prefix.length);
      masked.push(token);
      return prefix + blankPreservingLines(token);
    });

    // 4. Short single-quoted meta-examples (straight '...' or curly ‘...’),
    //    skipping contractions/possessives via boundary checks while allowing
    //    internal apostrophes like 'let's dive in'.
    out = out.replace(/(^|[\s(\[{:,;—–-])(['‘])((?:[A-Za-z0-9]['’][A-Za-z0-9]|[^'’\n]){1,60})['’](?=$|[\s)\]}.,;:!?—–-])/g, (match, prefix, openQ, inner) => {
      if (!isShortMetaQuote(inner)) return match;
      const token = match.slice(prefix.length);
      masked.push(token);
      return prefix + blankPreservingLines(token);
    });

    return {
      lintText: out,
      maskedCount: masked.length,
      maskedSamples: [...new Set(masked)].slice(0, 12)
    };
  }

  function countMatches(re, text) {
    const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
    const clone = new RegExp(re.source, flags);
    const hits = [];
    let m;
    while ((m = clone.exec(text)) !== null) {
      hits.push(m[0]);
      if (m[0].length === 0) clone.lastIndex++;
    }
    return hits;
  }

  function splitSentences(text) {
    return text
      .split(/(?<=[.!?])\s+|\n{2,}|\n(?=[-•*\d])/g)
      .map(s => s.trim())
      .filter(s => s.replace(/[^a-zA-Z0-9]/g, "").length >= 3);
  }

  function countWords(s) {
    const m = s.match(/[a-zA-Z0-9’']+(?:-[a-zA-Z0-9]+)*/g);
    return m ? m.length : 0;
  }

  function computeAvgWordChars(text) {
    const alphaWords = text.match(/[A-Za-z]+/g) || [];
    if (alphaWords.length === 0) return null;
    const totalChars = alphaWords.reduce((sum, w) => sum + w.length, 0);
    return Number((totalChars / alphaWords.length).toFixed(2));
  }

  function countEmojis(text) {
    const m = text.match(/\p{Extended_Pictographic}/gu);
    return m ? m.length : 0;
  }

  function gradeFor(score) {
    if (score <= 15) return { letter: "A", verdict: "Sharp & human-readable. No toaster smell detected." };
    if (score <= 30) return { letter: "B", verdict: "Solid. A couple ticks worth sanding down." };
    if (score <= 50) return { letter: "C", verdict: "Mid. Sounds a bit like a committee polished it." };
    if (score <= 72) return { letter: "D", verdict: "Heavy slop aura. Readers' thumbs are already twitching." };
    return { letter: "F", verdict: "Pure toaster output. Strip clichés and add real receipts." };
  }

  function analyze(rawText, options) {
    const opts = options || {};
    const ignoreQuoted = opts.ignoreQuoted !== false;
    const text = String(rawText || "").trim();
    if (!text) {
      return {
        empty: true,
        score: 0,
        grade: "-",
        verdict: "Paste a draft to audit it.",
        wordCount: 0,
        sentenceCount: 0,
        flags: [],
        metrics: {
          llmHabitScore: 0,
          broHypeScore: 0,
          slopPoints: 0,
          structuralPoints: 0,
          hypePoints: 0,
          avgWordChars: null,
          ignoreQuoted,
          maskedSpanCount: 0,
          maskedSamples: []
        },
        rewriteTips: []
      };
    }

    const maskInfo = ignoreQuoted
      ? maskMetaExamples(text)
      : { lintText: text, maskedCount: 0, maskedSamples: [] };
    const lintText = maskInfo.lintText;

    const words = countWords(text);
    const avgWordChars = computeAvgWordChars(lintText);
    const sentences = splitSentences(text);
    const flags = [];
    let slopPoints = 0;
    let structuralPoints = 0;

    const ruleSets = [
      { category: "hard_slop", group: "llm_habits", rules: HARD_SLOP },
      { category: "structural_2026", group: "llm_habits", rules: STRUCTURAL_2026 },
      { category: "corporate_filler", group: "llm_habits", rules: CORPORATE_FILLER },
      { category: "hook_cliche", group: "llm_habits", rules: HOOK_CLICHES }
    ];

    for (const set of ruleSets) {
      for (const rule of set.rules) {
        const hits = countMatches(rule.re, lintText);
        if (hits.length > 0) {
          const pts = Math.min(rule.weight * hits.length, rule.weight * 2.5);
          slopPoints += pts;
          if (set.category === "structural_2026") structuralPoints += pts;
          flags.push({
            category: set.category,
            gauge: set.group,
            label: rule.label,
            count: hits.length,
            points: Math.round(pts),
            samples: [...new Set(hits)],
            tip: rule.tip
          });
        }
      }
    }

    // Bro / marketing hype spam (intentionally separated from modern LLM prose habits)
    const exclCount = (lintText.match(/!/g) || []).length;
    const exclPer100 = words > 0 ? (exclCount / words) * 100 : 0;
    let hypePoints = 0;
    if (exclCount >= 3 && exclPer100 > 3.5) {
      const ePts = Math.min(14, Math.round((exclPer100 - 2.5) * 2.2));
      hypePoints += ePts;
      flags.push({
        category: "hype_punctuation",
        gauge: "bro_hype",
        label: "exclamation spam",
        count: exclCount,
        points: ePts,
        samples: [exclCount + " '!' marks"],
        tip: "Bro/sales hype signal — NOT a modern LLM tell (Graphite 2026 found humans use '!' >100× more than three frontier models in article prose)."
      });
    }

    const emojiCount = countEmojis(lintText);
    const emojiPer100 = words > 0 ? (emojiCount / words) * 100 : 0;
    if (emojiCount >= 3 && emojiPer100 > 4) {
      const ePts = Math.min(14, Math.round((emojiPer100 - 3) * 1.8));
      hypePoints += ePts;
      flags.push({
        category: "emoji_spam",
        gauge: "bro_hype",
        label: "emoji confetti",
        count: emojiCount,
        points: ePts,
        samples: [emojiCount + " emojis"],
        tip: "Social hype signal: one well-placed emoji lands; six in a row reads like a dropshipper."
      });
    }

    const DIRECTIVE_TAGS = new Set(["cgo", "include", "define", "pragma", "ifdef", "ifndef", "endif", "undef", "elif", "else", "error", "warning", "line", "import"]);
    const hashtags = [];
    const tagRe = /(?:^|[\s(\[{,;—–-])(#[A-Za-z][A-Za-z0-9_]*)(?=$|[\s)\]}.,;:!?—–-])/g;
    let tm;
    while ((tm = tagRe.exec(lintText)) !== null) {
      const tag = tm[1];
      if (!DIRECTIVE_TAGS.has(tag.slice(1).toLowerCase())) hashtags.push(tag);
    }
    if (hashtags.length >= 4) {
      const hPts = Math.min(12, (hashtags.length - 2) * 3);
      hypePoints += hPts;
      flags.push({
        category: "hashtag_spam",
        gauge: "bro_hype",
        label: "hashtag wall",
        count: hashtags.length,
        points: hPts,
        samples: hashtags.slice(0, 6),
        tip: "Marketing spam signal: trim to 0–2 relevant tags. Nobody reads a tag cloud."
      });
    }

    // Sentence rhythm (coefficient of variation of word lengths)
    const sentLengths = sentences.map(countWords).filter(n => n > 0);
    const punctuatedCount = sentences.filter(s => /[.!?]["”'’)\]]*$/.test(s)).length;
    const punctuatedRatio = sentences.length > 0 ? punctuatedCount / sentences.length : 0;
    let meanLen = 0;
    let rhythmCV = 0;
    let rhythmPenalty = 0;
    if (sentLengths.length >= 4 && punctuatedRatio >= 0.6) {
      meanLen = sentLengths.reduce((a, b) => a + b, 0) / sentLengths.length;
      const variance = sentLengths.reduce((a, b) => a + Math.pow(b - meanLen, 2), 0) / sentLengths.length;
      const stdDev = Math.sqrt(variance);
      rhythmCV = meanLen > 0 ? stdDev / meanLen : 0;
      if (rhythmCV < 0.28) {
        rhythmPenalty = 10;
        flags.push({
          category: "flat_rhythm",
          gauge: "llm_habits",
          label: "monotonous sentence rhythm",
          count: sentLengths.length,
          points: rhythmPenalty,
          samples: ["lengths: " + sentLengths.join(", ")],
          tip: "Break cadence: pair one 4-word punch with a longer concrete thought."
        });
      }
    } else if (sentLengths.length > 0) {
      meanLen = sentLengths.reduce((a, b) => a + b, 0) / sentLengths.length;
    }

    // Concrete receipts (numbers, %, $, paths, dates, code/backtick terms) on original text
    const numbers = text.match(/\b\d+(?:[.,]\d+)?%?|\$\d+(?:[.,]\d+)?/g) || [];
    const codeTerms = text.match(/`[^`]+`|\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+/g) || [];
    const receiptCount = numbers.length + codeTerms.length;
    const receiptBonus = Math.min(10, receiptCount * 2);
    let abstractPenalty = 0;
    if (words >= 35 && receiptCount === 0) {
      abstractPenalty = 8;
      flags.push({
        category: "no_receipts",
        gauge: "llm_habits",
        label: "zero concrete receipts",
        count: 0,
        points: abstractPenalty,
        samples: ["0 numbers, $, %, or concrete refs"],
        tip: "Add one real number, test result, timeframe, or concrete example."
      });
    }

    const llmHabitRaw = slopPoints + rhythmPenalty + abstractPenalty;
    const llmHabitScore = Math.max(0, Math.min(100, Math.round(llmHabitRaw - receiptBonus)));
    const broHypeScore = Math.max(0, Math.min(100, Math.round(hypePoints)));
    const rawScore = llmHabitRaw + hypePoints - receiptBonus;
    const score = Math.max(0, Math.min(100, Math.round(rawScore)));
    const gradeInfo = gradeFor(score);

    flags.sort((a, b) => b.points - a.points);

    const rewriteTips = flags.slice(0, 5).map(f => f.label + ": " + f.tip);
    if (rewriteTips.length === 0) {
      rewriteTips.push("Clean draft. Double-check that every claim is backed by something real.");
    }

    return {
      empty: false,
      score,
      grade: gradeInfo.letter,
      verdict: gradeInfo.verdict,
      wordCount: words,
      sentenceCount: sentences.length,
      flags,
      metrics: {
        llmHabitScore,
        broHypeScore,
        slopPoints: Math.round(slopPoints),
        structuralPoints: Math.round(structuralPoints),
        hypePoints: Math.round(hypePoints),
        rhythmPenalty,
        abstractPenalty,
        receiptBonus,
        receiptCount,
        exclCount,
        emojiCount,
        hashtagCount: hashtags.length,
        avgSentenceWords: Number(meanLen.toFixed(1)),
        avgWordChars,
        punctuatedRatio: Number(punctuatedRatio.toFixed(2)),
        rhythmCV: sentLengths.length >= 4 && punctuatedRatio >= 0.6 ? Number(rhythmCV.toFixed(2)) : null,
        ignoreQuoted,
        maskedSpanCount: maskInfo.maskedCount,
        maskedSamples: maskInfo.maskedSamples
      },
      rewriteTips
    };
  }

  return {
    version: "1.3.0",
    ruleCounts: {
      hardSlop: HARD_SLOP.length,
      structural2026: STRUCTURAL_2026.length,
      corporateFiller: CORPORATE_FILLER.length,
      hookCliches: HOOK_CLICHES.length,
      total: HARD_SLOP.length + STRUCTURAL_2026.length + CORPORATE_FILLER.length + HOOK_CLICHES.length
    },
    benchmarks: {
      avgWordCharsRef: {
        human: 4.9,
        aiRange: [5.2, 5.7],
        source: "Graphite Research — AI Tells (2026), article prose; info-only (0 penalty)"
      }
    },
    analyze
  };
});
