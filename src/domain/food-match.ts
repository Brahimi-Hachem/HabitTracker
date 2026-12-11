// Free-text food parsing + fuzzy matching (voice or typing). Pure: no DB, no network.
// Input like "two eggs and a piece of bread and tea" or "2 oeufs, pain" becomes items,
// each with candidate foods and a confidence so the UI can ask the user to confirm.

export interface FoodPoolItem {
  id: string;
  name: string;
  aliases: string[];
  kcal_per_serving: number;
  serving_label: string;
  is_builtin: boolean;
  favorite: boolean;
  last_used_at: string | null;
}

export interface FoodCandidate {
  foodId: string;
  name: string;
  servingLabel: string;
  kcalPerServing: number;
  isBuiltin: boolean;
  score: number; // 0..1+, higher is better (bonuses for own/favourite/recent foods)
}

export type MatchStatus = 'exact' | 'likely' | 'uncertain' | 'none';

export interface ParsedFoodItem {
  raw: string;
  name: string; // cleaned, lower-case name used for matching or for a new custom food
  servings: number;
  candidates: FoodCandidate[]; // best first, max 3
  status: MatchStatus; // from the best candidate; 'none' = no candidate, ask to create a food
}

const MAX_CANDIDATES = 3;
const MIN_SCORE = 0.7;
const RECENT_DAYS = 30;

// Number words (EN + FR). Algerian [CHECK]: wahed, zouj, tnin, tlata, arbaa, khamsa are common spoken forms.
const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30,
  half: 0.5, demi: 0.5, demie: 0.5, moitie: 0.5,
  wahed: 1, wehda: 1, zouj: 2, tnin: 2, tlata: 3, arbaa: 4, khamsa: 5,
};
const MULTI_WORDS: Record<string, number> = { dozen: 12, douzaine: 12, couple: 2, paire: 2 };

// Leading words that carry no food meaning (articles, "of", "I ate", unit words).
const FILLER = new Set([
  'a', 'an', 'some', 'of', 'de', 'du', 'des', 'd', 'un', 'une', 'la', 'le', 'les', 'l',
  'my', 'i', 'ate', 'had', 'have', 'eat', 'j', 'ai', 'mange', 'bu', 'eu', 'and', 'et', 'w',
  'piece', 'pieces', 'slice', 'slices', 'glass', 'glasses', 'cup', 'cups', 'bowl', 'bowls',
  'plate', 'plates', 'bottle', 'bottles', 'can', 'cans', 'morceau', 'morceaux', 'part', 'parts',
  'verre', 'verres', 'tasse', 'tasses', 'bol', 'bols', 'assiette', 'assiettes', 'bouteille',
  'canette', 'tranche', 'tranches', 'tbsp', 'tsp', 'spoon', 'spoons', 'cuillere', 'cuilleres',
  'portion', 'portions', 'serving', 'servings', 'boite',
]);

/** Lower-case, strip accents and punctuation, keep letters, digits, spaces. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/½/g, ' 1/2 ')
    .replace(/¼/g, ' 1/4 ')
    .replace(/(\d),(\d)/g, '$1.$2') // French decimal comma: "2,5" -> "2.5"
    .replace(/['’`]/g, ' ')
    .replace(/[^\p{L}\p{N}.\/\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Crude singular form, applied to both sides: oeufs/oeuf, pommes/pomme, tomatoes/tomato, eggs/egg. */
export function stem(token: string): string {
  let t = token;
  if (t.length > 3 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && t.endsWith('oes')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  if (t.length > 3 && t.endsWith('e')) t = t.slice(0, -1);
  return t;
}

function stemTokens(normalized: string): string[] {
  return normalized.split(' ').filter(Boolean).map(stem);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Score of query tokens vs one term (both stemmed). 1 = identical, 0 = no match. */
function scoreTerm(q: string[], t: string[]): number {
  if (q.length === 0 || t.length === 0) return 0;
  const qs = q.join(' ');
  const ts = t.join(' ');
  if (qs === ts) return 1;
  if (q.every((w) => t.includes(w))) return 0.8 + 0.1 * (q.length / t.length); // "tea" in "mint tea with sugar"
  if (t.every((w) => q.includes(w))) return 0.7 + 0.1 * (t.length / q.length); // "mint tea with sugar" has "tea"
  const max = Math.max(qs.length, ts.length);
  if (max >= 4) {
    const sim = 1 - levenshtein(qs, ts) / max;
    if (sim >= 0.75) return sim * 0.9; // typo tolerance, always lands below "likely"
  }
  return 0;
}

/** Split free text into raw segments (commas, "and", "et", "w", "+", "&", newlines, "avec", "puis", "then"). */
export function splitSegments(text: string): string[] {
  // accents and apostrophes are handled per segment; split on the raw separators first
  const pre = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
  return pre
    // "and a half" / "et demi" stay inside one item ("one and a half pitas")
    .split(/\s*(?:,|;|\n|\+|&|\band\b(?!\s+(?:an?\s+)?half\b)|\bet\b(?!\s+(?:une?\s+)?demi\b)|\bw\b|\bavec\b|\bpuis\b|\bthen\b)\s*/)
    .map((s) => normalizeText(s))
    .filter(Boolean);
}

/** Read a leading quantity; returns servings (default 1) and the rest of the tokens. */
function readQuantity(tokens: string[]): { servings: number; rest: string[] } {
  let i = 0;
  let n: number | null = null;
  const first = tokens[0] ?? '';
  if (/^\d+(\.\d+)?$/.test(first)) {
    n = Number(first);
    i = 1;
  } else if (/^\d+\/\d+$/.test(first)) {
    const [a, b] = first.split('/').map(Number);
    n = b ? a / b : null;
    i = 1;
  } else if (first in NUMBER_WORDS) {
    n = NUMBER_WORDS[first];
    i = 1;
  } else if (first in MULTI_WORDS) {
    n = MULTI_WORDS[first]; // "a dozen eggs", "une douzaine", "a couple of"
    i = 1;
  }
  if (n === null) return { servings: 1, rest: tokens };
  // "one and a half", "un et demi" (the article is already stripped by the caller)
  if ((tokens[i] === 'and' || tokens[i] === 'et')) {
    const j = tokens[i + 1] === 'a' || tokens[i + 1] === 'un' || tokens[i + 1] === 'une' ? i + 2 : i + 1;
    if (tokens[j] === 'half' || tokens[j] === 'demi') {
      n += 0.5;
      i = j + 1;
    }
  }
  // "two dozen"
  if (tokens[i] !== undefined && tokens[i] in MULTI_WORDS) {
    n *= MULTI_WORDS[tokens[i]];
    i += 1;
  }
  if (!(n > 0 && n <= 100)) n = 1;
  return { servings: n, rest: tokens.slice(i) };
}

/** Parse one normalised segment into quantity + cleaned name. */
export function parseSegment(segment: string): { servings: number; name: string } {
  const strip = (ts: string[]) => {
    let k = 0;
    while (k < ts.length && FILLER.has(ts[k])) k += 1;
    return ts.slice(k);
  };
  // leading fillers, then quantity, then fillers again ("une douzaine d oeufs")
  const q = readQuantity(strip(segment.split(' ').filter(Boolean)));
  return { servings: q.servings, name: strip(q.rest).join(' ').trim() };
}

function sanitizeName(name: string): string {
  return name.replace(/\b(\d+)\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** Parse free text into items (no matching). */
export function parseFoodText(text: string): { raw: string; name: string; servings: number }[] {
  const out: { raw: string; name: string; servings: number }[] = [];
  for (const seg of splitSegments(text)) {
    const { servings, name } = parseSegment(seg);
    const clean = sanitizeName(name);
    if (!clean) continue;
    out.push({ raw: seg, name: clean, servings: Math.round(servings * 100) / 100 });
  }
  return out;
}

function ageDays(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : (now - t) / 86_400_000;
}

interface PreparedFood {
  food: FoodPoolItem;
  terms: string[][]; // stemmed tokens per name/alias
  bonus: number;
}

function prepare(pool: FoodPoolItem[], now: number): PreparedFood[] {
  return pool.map((food) => {
    const terms = [food.name, ...food.aliases].map((t) => stemTokens(normalizeText(t))).filter((t) => t.length);
    let bonus = 0;
    if (!food.is_builtin) bonus += 0.03; // own foods first
    if (food.favorite) bonus += 0.01;
    const age = ageDays(food.last_used_at, now);
    if (age !== null && age <= RECENT_DAYS) bonus += 0.01;
    return { food, terms, bonus };
  });
}

function matchOne(query: string, prepared: PreparedFood[]): { candidates: FoodCandidate[]; status: MatchStatus } {
  const q = stemTokens(normalizeText(query));
  const scored: { p: PreparedFood; base: number }[] = [];
  for (const p of prepared) {
    let base = 0;
    for (const t of p.terms) base = Math.max(base, scoreTerm(q, t));
    if (base >= MIN_SCORE) scored.push({ p, base });
  }
  scored.sort((a, b) => b.base + b.p.bonus - (a.base + a.p.bonus));
  const top = scored.slice(0, MAX_CANDIDATES);
  const candidates: FoodCandidate[] = top.map(({ p, base }) => ({
    foodId: p.food.id,
    name: p.food.name,
    servingLabel: p.food.serving_label,
    kcalPerServing: p.food.kcal_per_serving,
    isBuiltin: p.food.is_builtin,
    score: Math.round((base + p.bonus) * 1000) / 1000,
  }));
  if (top.length === 0) return { candidates, status: 'none' };
  const topBase = top[0].base;
  const status: MatchStatus = topBase >= 0.95 ? 'exact' : topBase >= 0.8 ? 'likely' : 'uncertain';
  return { candidates, status };
}

/**
 * Parse free text and match each item against the pool (built-in + user foods).
 * Pool items need aliases (built-in aliases come from data/builtin-foods.ts).
 * `now` is injectable for tests.
 */
export function matchFoodText(text: string, pool: FoodPoolItem[], now: number = Date.now()): ParsedFoodItem[] {
  const prepared = prepare(pool, now);
  return parseFoodText(text).map((item) => {
    let { candidates, status } = matchOne(item.name, prepared);
    // retry without a leading article/unit word left in the name (e.g. "bowl of chorba")
    if (status === 'none') {
      const retry = matchOne(item.name.split(' ').filter((w) => !FILLER.has(w)).join(' '), prepared);
      if (retry.status !== 'none') ({ candidates, status } = retry);
    }
    return { raw: item.raw, name: item.name, servings: item.servings, candidates, status };
  });
}
