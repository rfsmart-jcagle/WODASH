import type { Lane, WorkItem } from "./types";

export interface DescriptionSnippet {
  text: string;
  matchStart: number;
  matchEnd: number;
}

export interface SearchResult {
  item: WorkItem;
  score: number;
  matchedIn: "id" | "title" | "description";
  snippet: DescriptionSnippet | null;
}

interface TextMatch {
  score: number;
  start: number;
  end: number;
}

const LANE_PRIORITY: Record<Lane, number> = {
  in_progress: 0,
  waiting: 1,
  not_started: 2,
  done: 3,
};

function isWordBoundary(text: string, idx: number): boolean {
  if (idx === 0) return true;
  const prev = text[idx - 1];
  return (
    prev === " " ||
    prev === "-" ||
    prev === "_" ||
    prev === "/" ||
    prev === "#" ||
    prev === ":" ||
    prev === "." ||
    prev === "(" ||
    prev === "["
  );
}

/**
 * Score a single query token against a candidate string.
 * Returns null if there is no match.
 * If `tightFuzzyOnly` is true (used for long descriptions), only allows contiguous
 * substring matches or tight subsequence matches within a small window to prevent
 * noisy scattered matches across thousands of characters.
 */
function matchText(
  haystackRaw: string,
  needleRaw: string,
  opts: { tightFuzzyOnly?: boolean } = {}
): TextMatch | null {
  const haystack = haystackRaw.toLowerCase();
  const needle = needleRaw.toLowerCase();
  if (!needle || !haystack) return null;

  // 1. Exact match
  if (haystack === needle) {
    return { score: 120, start: 0, end: haystack.length };
  }

  // 2. Contiguous substring match
  const subIdx = haystack.indexOf(needle);
  if (subIdx !== -1) {
    let score = 90;
    if (subIdx === 0) score += 18;
    else if (isWordBoundary(haystack, subIdx)) score += 12;
    // Slight preference for shorter / tighter fields
    score -= Math.min(10, Math.floor(subIdx / 25));
    return { score, start: subIdx, end: subIdx + needle.length };
  }

  // 3. Fuzzy subsequence match
  if (opts.tightFuzzyOnly && needle.length < 3) {
    return null;
  }

  // For long text with tightFuzzyOnly, try matching within individual words first
  if (opts.tightFuzzyOnly) {
    const wordRe = /[a-z0-9_#-]+/g;
    let bestWord: TextMatch | null = null;
    let m: RegExpExecArray | null;
    while ((m = wordRe.exec(haystack)) !== null) {
      const word = m[0];
      if (word.length < needle.length) continue;
      const sub = fuzzySubsequence(word, needle);
      if (sub && (!bestWord || sub.score > bestWord.score)) {
        bestWord = {
          score: sub.score,
          start: m.index + sub.start,
          end: m.index + sub.end,
        };
      }
    }
    return bestWord;
  }

  return fuzzySubsequence(haystack, needle);
}

function fuzzySubsequence(haystack: string, needle: string): TextMatch | null {
  let hi = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  let prevIdx = -2;
  let consecutive = 0;
  let maxConsecutive = 0;
  let boundaryHits = 0;

  for (let ni = 0; ni < needle.length; ni++) {
    const ch = needle[ni];
    const found = haystack.indexOf(ch, hi);
    if (found === -1) return null;
    if (firstIdx === -1) firstIdx = found;
    if (found === prevIdx + 1) {
      consecutive += 1;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 1;
    }
    if (isWordBoundary(haystack, found)) {
      boundaryHits += 1;
    }
    prevIdx = found;
    lastIdx = found;
    hi = found + 1;
  }

  const span = lastIdx - firstIdx + 1;
  const density = needle.length / span;
  // Reject very sparse accidental matches for longer tokens
  if (needle.length >= 3 && density < 0.25 && boundaryHits < 2) {
    return null;
  }

  let score = 35;
  score += Math.round(density * 25);
  score += Math.min(18, maxConsecutive * 4);
  score += Math.min(16, boundaryHits * 5);
  if (firstIdx === 0) score += 8;

  return { score, start: firstIdx, end: lastIdx + 1 };
}

function getIdentifiers(item: WorkItem): string[] {
  const ids: string[] = [];
  if (item.key) ids.push(item.key);
  if (item.jira_key && item.jira_key !== item.key) ids.push(item.jira_key);

  const prNumber = item.metadata.number;
  if (typeof prNumber === "number" || typeof prNumber === "string") {
    const numStr = String(prNumber);
    ids.push(numStr, `#${numStr}`);
    const repo = typeof item.metadata.repo === "string" ? item.metadata.repo : "";
    const repoShort =
      typeof item.metadata.repo_short === "string" ? item.metadata.repo_short : "";
    if (repoShort) ids.push(`${repoShort}#${numStr}`);
    if (repo) ids.push(`${repo}#${numStr}`);
  }

  // Also include numeric suffix of Jira key (e.g., "123" for "ADR-123")
  const jiraKey = item.jira_key || (item.source === "jira" ? item.key : null);
  if (jiraKey) {
    const dashIdx = jiraKey.indexOf("-");
    if (dashIdx !== -1 && dashIdx + 1 < jiraKey.length) {
      ids.push(jiraKey.slice(dashIdx + 1));
    }
  }

  return ids;
}

function getDescription(item: WorkItem): string {
  if (typeof item.description === "string" && item.description.trim()) {
    return item.description;
  }
  if (typeof item.metadata.notes === "string" && item.metadata.notes.trim()) {
    return item.metadata.notes;
  }
  return "";
}

function normalizeForSnippet(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function buildSnippet(
  descriptionRaw: string,
  matchStart: number,
  matchEnd: number,
  maxChars = 130
): DescriptionSnippet | null {
  const text = normalizeForSnippet(descriptionRaw);
  if (!text) return null;

  const clampedStart = Math.max(0, Math.min(matchStart, text.length));
  const clampedEnd = Math.max(clampedStart, Math.min(matchEnd, text.length));

  const half = Math.floor((maxChars - (clampedEnd - clampedStart)) / 2);
  let sliceStart = Math.max(0, clampedStart - Math.max(24, half));
  let sliceEnd = Math.min(text.length, sliceStart + maxChars);

  if (sliceEnd - sliceStart < maxChars && sliceStart > 0) {
    sliceStart = Math.max(0, sliceEnd - maxChars);
  }

  // Snap to word boundaries when trimming
  if (sliceStart > 0) {
    const nextSpace = text.indexOf(" ", sliceStart);
    if (nextSpace !== -1 && nextSpace < clampedStart - 4) {
      sliceStart = nextSpace + 1;
    }
  }
  if (sliceEnd < text.length) {
    const lastSpace = text.lastIndexOf(" ", sliceEnd);
    if (lastSpace > clampedEnd + 4) {
      sliceEnd = lastSpace;
    }
  }

  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < text.length ? "…" : "";
  const body = text.slice(sliceStart, sliceEnd);

  return {
    text: `${prefix}${body}${suffix}`,
    matchStart: prefix.length + (clampedStart - sliceStart),
    matchEnd: prefix.length + (clampedEnd - sliceStart),
  };
}

interface TokenFieldScore {
  field: "id" | "title" | "description";
  score: number;
  descMatch: TextMatch | null;
}

function scoreTokenAgainstItem(
  token: string,
  identifiers: string[],
  title: string,
  normalizedDesc: string
): TokenFieldScore | null {
  let best: TokenFieldScore | null = null;

  // 1. Identifiers (highest weight: 10x)
  for (const id of identifiers) {
    const m = matchText(id, token);
    if (m) {
      const weighted = 600 + m.score * 4;
      if (!best || weighted > best.score) {
        best = { field: "id", score: weighted, descMatch: null };
      }
    }
  }

  // 2. Title (high weight)
  const titleMatch = matchText(title, token);
  if (titleMatch) {
    const weighted = 300 + titleMatch.score * 3;
    if (!best || weighted > best.score) {
      best = { field: "title", score: weighted, descMatch: null };
    }
  }

  // 3. Description (medium weight)
  if (normalizedDesc) {
    const descMatch = matchText(normalizedDesc, token, { tightFuzzyOnly: true });
    if (descMatch) {
      const weighted = 80 + descMatch.score * 1.5;
      if (!best || weighted > best.score) {
        best = { field: "description", score: weighted, descMatch };
      }
    }
  }

  return best;
}

function defaultSortItems(items: WorkItem[]): SearchResult[] {
  return [...items]
    .sort((a, b) => {
      if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
      const laneDiff = LANE_PRIORITY[a.lane] - LANE_PRIORITY[b.lane];
      if (laneDiff !== 0) return laneDiff;
      const ta = a.updated_at ? Date.parse(a.updated_at) : 0;
      const tb = b.updated_at ? Date.parse(b.updated_at) : 0;
      return tb - ta;
    })
    .map((item) => ({
      item,
      score: 0,
      matchedIn: "title",
      snippet: null,
    }));
}

export function searchWorkItems(items: WorkItem[], rawQuery: string): SearchResult[] {
  const query = rawQuery.trim();
  if (!query) {
    return defaultSortItems(items);
  }

  const tokens = query.split(/\s+/).filter(Boolean);
  const results: SearchResult[] = [];

  for (const item of items) {
    const identifiers = getIdentifiers(item);
    const title = item.title || "";
    const normalizedDesc = normalizeForSnippet(getDescription(item));

    // Try multi-token AND match first
    let allTokensMatched = true;
    let totalScore = 0;
    let bestDescMatch: TextMatch | null = null;
    let matchedId = false;
    let matchedTitle = false;
    let matchedDescOnlyToken = false;

    for (const token of tokens) {
      const hit = scoreTokenAgainstItem(token, identifiers, title, normalizedDesc);
      if (!hit) {
        allTokensMatched = false;
        break;
      }
      totalScore += hit.score;
      if (hit.field === "id") matchedId = true;
      else if (hit.field === "title") matchedTitle = true;
      else if (hit.field === "description") {
        matchedDescOnlyToken = true;
        if (hit.descMatch && (!bestDescMatch || hit.descMatch.score > bestDescMatch.score)) {
          bestDescMatch = hit.descMatch;
        }
      }
    }

    // Also allow full-string fuzzy/substring match if multi-token failed (e.g. spacing differences)
    let fullMatchHit: TokenFieldScore | null = null;
    if (!allTokensMatched && tokens.length > 1) {
      fullMatchHit = scoreTokenAgainstItem(query, identifiers, title, normalizedDesc);
      if (!fullMatchHit) continue;
      totalScore = fullMatchHit.score;
      matchedId = fullMatchHit.field === "id";
      matchedTitle = fullMatchHit.field === "title";
      matchedDescOnlyToken = fullMatchHit.field === "description";
      bestDescMatch = fullMatchHit.descMatch;
    } else if (!allTokensMatched) {
      continue;
    } else if (tokens.length > 1) {
      // Bonus if the full phrase also appears contiguously
      const phraseHit = scoreTokenAgainstItem(query, identifiers, title, normalizedDesc);
      if (phraseHit) {
        totalScore += Math.round(phraseHit.score * 0.35);
        if (phraseHit.field === "description" && phraseHit.descMatch) {
          bestDescMatch = phraseHit.descMatch;
        }
      }
    }

    // Small tie-breaker for urgent & active items
    if (item.urgent) totalScore += 12;
    totalScore += (3 - LANE_PRIORITY[item.lane]) * 2;

    const matchedIn: SearchResult["matchedIn"] = matchedId
      ? "id"
      : matchedTitle
        ? "title"
        : "description";

    // Show snippet whenever a token matched in description (so users immediately see why it matched)
    const snippet =
      matchedDescOnlyToken && bestDescMatch
        ? buildSnippet(normalizedDesc, bestDescMatch.start, bestDescMatch.end)
        : null;

    results.push({
      item,
      score: totalScore,
      matchedIn,
      snippet,
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ta = a.item.updated_at ? Date.parse(a.item.updated_at) : 0;
    const tb = b.item.updated_at ? Date.parse(b.item.updated_at) : 0;
    return tb - ta;
  });

  return results;
}
