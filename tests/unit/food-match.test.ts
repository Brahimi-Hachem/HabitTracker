import { describe, expect, it } from 'vitest';
import { BUILTIN_FOODS, builtinFoodId } from '../../src/data/builtin-foods';
import { matchFoodText, normalizeText, parseFoodText, stem, type FoodPoolItem } from '../../src/domain/food-match';

const NOW = Date.parse('2026-12-10T12:00:00Z');

const builtinPool: FoodPoolItem[] = BUILTIN_FOODS.map((b) => ({
  id: builtinFoodId(b.slug),
  name: b.name,
  aliases: b.aliases,
  kcal_per_serving: b.kcal,
  serving_label: b.serving,
  is_builtin: true,
  favorite: false,
  last_used_at: null,
}));

const idOf = (slug: string) => builtinFoodId(slug);
const top = (text: string, pool = builtinPool) => matchFoodText(text, pool, NOW);

describe('built-in list', () => {
  it('has about 150 foods with unique slugs and ids', () => {
    expect(BUILTIN_FOODS.length).toBeGreaterThanOrEqual(140);
    expect(BUILTIN_FOODS.length).toBeLessThanOrEqual(160);
    expect(new Set(BUILTIN_FOODS.map((b) => b.slug)).size).toBe(BUILTIN_FOODS.length);
    expect(new Set(BUILTIN_FOODS.map((b) => builtinFoodId(b.slug))).size).toBe(BUILTIN_FOODS.length);
  });

  it('has at least 40 Maghreb and Algerian entries, all present', () => {
    const maghreb = ['couscous-plain', 'couscous-lamb', 'couscous-chicken', 'chorba-frik', 'harira', 'rechta',
      'chakhchoukha', 'tajine-zitoune', 'tajine', 'loubia', 'adas-soup', 'lentils', 'mhadjeb', 'msemen', 'baghrir',
      'kesra', 'khobz-eddar', 'bourek', 'dolma-mhacha', 'merguez', 'merguez-sandwich', 'fricasse', 'makrout',
      'zlabia', 'kalb-el-louz', 'chebakia', 'corne-gazelle', 'ghriba', 'mlaoui', 'seffa', 'bsissa', 'chakchouka',
      'berber-omelette', 'brochettes', 'kefta', 'mechoui', 'mechouia', 'zaalouk', 'hummus', 'sfenj', 'maakouda',
      'karantika', 'dates', 'medjool-dates', 'prickly-pear', 'olives', 'harissa', 'mint-tea', 'lben', 'yogurt-plain', 'labneh'];
    const slugs = new Set(BUILTIN_FOODS.map((b) => b.slug));
    for (const slug of maghreb) expect(slugs.has(slug), slug).toBe(true);
    expect(maghreb.length).toBeGreaterThanOrEqual(40);
  });

  it('every row has sane values', () => {
    for (const b of BUILTIN_FOODS) {
      expect(b.kcal).toBeGreaterThanOrEqual(0);
      expect(b.protein_g).toBeGreaterThanOrEqual(0);
      expect(b.carbs_g).toBeGreaterThanOrEqual(0);
      expect(b.fat_g).toBeGreaterThanOrEqual(0);
      expect(b.name.length).toBeLessThanOrEqual(80);
      expect(b.serving.length).toBeLessThanOrEqual(40);
    }
  });
});

describe('normalisation', () => {
  it('strips accents, apostrophes and case', () => {
    expect(normalizeText("Œufs, Pâtes d'Olive")).toBe('oeufs pates d olive');
  });

  it('stems plurals across EN and FR', () => {
    expect(stem('eggs')).toBe(stem('egg'));
    expect(stem('oeufs')).toBe(stem('oeuf'));
    expect(stem('pommes')).toBe(stem('pomme'));
    expect(stem('tomatoes')).toBe(stem('tomato'));
  });
});

describe('parsing quantities', () => {
  it('reads digits, French decimals and fractions', () => {
    expect(parseFoodText('2 oeufs')).toMatchObject([{ servings: 2, name: 'oeufs' }]);
    expect(parseFoodText('2,5 bananes')).toMatchObject([{ servings: 2.5, name: 'bananes' }]);
    expect(parseFoodText('1/2 avocado')).toMatchObject([{ servings: 0.5, name: 'avocado' }]);
  });

  it('reads English number words', () => {
    expect(parseFoodText('two eggs')).toMatchObject([{ servings: 2, name: 'eggs' }]);
    expect(parseFoodText('twelve dates')).toMatchObject([{ servings: 12, name: 'dates' }]);
    expect(parseFoodText('half a kesra')).toMatchObject([{ servings: 0.5, name: 'kesra' }]);
    expect(parseFoodText('one and a half pitas')).toMatchObject([{ servings: 1.5, name: 'pitas' }]);
    expect(parseFoodText('a dozen eggs')).toMatchObject([{ servings: 12, name: 'eggs' }]);
    expect(parseFoodText('two dozen dates')).toMatchObject([{ servings: 24, name: 'dates' }]);
    expect(parseFoodText('a couple of apples')).toMatchObject([{ servings: 2, name: 'apples' }]);
  });

  it('reads French number words, articles and "de"', () => {
    expect(parseFoodText('trois dattes')).toMatchObject([{ servings: 3, name: 'dattes' }]);
    expect(parseFoodText('un demi pain')).toMatchObject([{ servings: 0.5, name: 'pain' }]);
    expect(parseFoodText('une douzaine d oeufs')).toMatchObject([{ servings: 12, name: 'oeufs' }]);
    expect(parseFoodText('une part de tajine')).toMatchObject([{ servings: 1, name: 'tajine' }]);
  });

  it('defaults to one serving and strips unit words', () => {
    expect(parseFoodText('a piece of bread')).toMatchObject([{ servings: 1, name: 'bread' }]);
    expect(parseFoodText('2 cups of tea')).toMatchObject([{ servings: 2, name: 'tea' }]);
    expect(parseFoodText('I ate two eggs')).toMatchObject([{ servings: 2, name: 'eggs' }]);
  });

  it('splits on commas, and, et, w, plus and newlines', () => {
    expect(parseFoodText('two eggs and a piece of bread and tea').map((i) => i.name)).toEqual(['eggs', 'bread', 'tea']);
    expect(parseFoodText('2 oeufs, pain et thé').map((i) => i.name)).toEqual(['oeufs', 'pain', 'the']);
    expect(parseFoodText('khobz w lben').map((i) => i.name)).toEqual(['khobz', 'lben']);
    expect(parseFoodText('rice + chicken\nsalad').map((i) => i.name)).toEqual(['rice', 'chicken', 'salad']);
  });

  it('drops empty segments and clamps absurd quantities to 1', () => {
    expect(parseFoodText(' , and , ')).toEqual([]);
    expect(parseFoodText('500 kesra')[0].servings).toBe(1);
  });
});

describe('matching against built-in foods', () => {
  it('matches the spoken example to eggs, bread and tea with quantities', () => {
    const items = top('two eggs and a piece of bread and tea');
    expect(items.map((i) => i.servings)).toEqual([2, 1, 1]);
    expect(items[0].candidates[0].foodId).toBe(idOf('egg'));
    expect(items[1].candidates[0].foodId).toBe(idOf('bread-white'));
    expect(items[2].candidates[0].foodId).toBe(idOf('tea'));
    expect(items.every((i) => i.status === 'exact' || i.status === 'likely')).toBe(true);
  });

  it('matches French typing "2 oeufs, pain"', () => {
    const items = top('2 oeufs, pain');
    expect(items[0]).toMatchObject({ servings: 2, status: 'exact' });
    expect(items[0].candidates[0].foodId).toBe(idOf('egg'));
    expect(items[1].candidates[0].foodId).toBe(idOf('bread-white'));
  });

  it('matches Algerian and Maghreb names and aliases', () => {
    expect(top('kesra')[0].candidates[0].foodId).toBe(idOf('kesra'));
    expect(top('chorba')[0].candidates[0].foodId).toBe(idOf('chorba-frik'));
    expect(top('m hadjeb')[0].candidates[0].foodId).toBe(idOf('mhadjeb'));
    expect(top('mhadjeb')[0].candidates[0].foodId).toBe(idOf('mhadjeb'));
    expect(top('lben')[0].candidates[0].foodId).toBe(idOf('lben'));
    expect(top('atay')[0].candidates[0].foodId).toBe(idOf('mint-tea'));
    expect(top('msemen')[0].candidates[0].foodId).toBe(idOf('msemen'));
    expect(top('zlabia')[0].candidates[0].foodId).toBe(idOf('zlabia'));
    expect(top('merguez')[0].candidates[0].foodId).toBe(idOf('merguez'));
  });

  it('plural and singular both match', () => {
    expect(top('3 dates')[0].candidates[0].foodId).toBe(idOf('dates'));
    expect(top('3 dattes')[0].candidates[0].foodId).toBe(idOf('dates'));
    expect(top('2 tomatoes')[0].candidates[0].foodId).toBe(idOf('tomato'));
  });

  it('accent-insensitive: "thé", "pâtes" and "cafe" style inputs match', () => {
    expect(top('pâtes')[0].candidates[0].foodId).toBe(idOf('pasta'));
    expect(top('café')[0].candidates[0].foodId).toBe(idOf('coffee-sugar'));
  });

  it('matches a stem-based French phrase: "une part de tajine" -> tajine', () => {
    expect(top('une part de tajine')[0].candidates[0].foodId).toBe(idOf('tajine'));
  });

  it('typos land as uncertain so the UI asks for confirmation', () => {
    const [item] = top('couscus');
    expect(item.candidates[0].foodId).toBe(idOf('couscous-plain'));
    expect(item.status).toBe('uncertain');
  });

  it('unknown food gives status none and no candidates', () => {
    const [item] = top('xyzzyqwerty');
    expect(item.status).toBe('none');
    expect(item.candidates).toEqual([]);
  });

  it('returns at most three candidates, best first', () => {
    const [item] = top('chicken');
    expect(item.candidates.length).toBeGreaterThan(0);
    expect(item.candidates.length).toBeLessThanOrEqual(3);
    const scores = item.candidates.map((c) => c.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });
});

describe('preference for own foods and recents', () => {
  it('a user food with the same name beats the built-in one', () => {
    const own: FoodPoolItem = {
      id: 'user-pain',
      name: 'Pain',
      aliases: [],
      kcal_per_serving: 150,
      serving_label: '1 piece',
      is_builtin: false,
      favorite: false,
      last_used_at: null,
    };
    const [item] = top('pain', [...builtinPool, own]);
    expect(item.candidates[0].foodId).toBe('user-pain');
    expect(item.candidates[0].isBuiltin).toBe(false);
  });

  it('a recently used food wins over an equal match', () => {
    const a: FoodPoolItem = { id: 'a', name: 'Rice bowl', aliases: [], kcal_per_serving: 1, serving_label: 'x', is_builtin: true, favorite: false, last_used_at: null };
    const b: FoodPoolItem = { ...a, id: 'b', name: 'Rice bowl', last_used_at: '2026-12-08T10:00:00Z' };
    const [item] = top('rice bowl', [a, b]);
    expect(item.candidates[0].foodId).toBe('b');
  });

  it('a custom food matches its own name exactly', () => {
    const own: FoodPoolItem = {
      id: 'mine', name: 'Mom pizza', aliases: ['pizza maison'], kcal_per_serving: 300, serving_label: '1 slice',
      is_builtin: false, favorite: true, last_used_at: null,
    };
    const [item] = top('two mom pizza', [own]);
    expect(item).toMatchObject({ servings: 2, status: 'exact' });
    expect(item.candidates[0]).toMatchObject({ foodId: 'mine', kcalPerServing: 300 });
  });
});
