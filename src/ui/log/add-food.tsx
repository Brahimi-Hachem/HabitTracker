// Add food sheet: type or speak a meal ("2 eggs and toast"), pick matches, log. Create a custom food when nothing fits.
// Nothing is saved until the user taps Add. No AI estimate.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createFood, foodMatchPool, listFavoriteFoods, listRecentFoods, logFoodEntry, setFoodFavorite, ValidationError } from '../../db/repo';
import type { Food, FoodSource, MealSlot } from '../../db/schema';
import { matchFoodText, type FoodPoolItem, type ParsedFoodItem } from '../../domain/food-match';
import { showToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { MEAL_LABEL } from './food-tab';

const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

interface SpeechLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function speechCtor(): (new () => SpeechLike) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechLike; webkitSpeechRecognition?: new () => SpeechLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function AddFoodDialog({ date, meal, onClose }: { date: string; meal: MealSlot; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [slot, setSlot] = useState<MealSlot>(meal);
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<FoodSource>('manual');
  const [listening, setListening] = useState(false);
  const [custom, setCustom] = useState<{ name: string; kcal: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Food reads go through repo helpers that may seed built-ins (a write), so they load on demand, not in liveQuery.
  const [pool, setPool] = useState<FoodPoolItem[] | undefined>(undefined);
  const [recents, setRecents] = useState<Food[]>([]);
  const [favs, setFavs] = useState<Food[]>([]);
  const reload = () =>
    Promise.all([foodMatchPool(), listRecentFoods(6), listFavoriteFoods()])
      .then(([p, r, f]) => {
        setPool(p);
        setRecents(r);
        setFavs(f);
      })
      .catch(() => showToast('Could not load foods.'));
  useEffect(() => {
    void reload();
  }, []);
  const recognizer = useRef<SpeechLike | null>(null);
  const Speech = speechCtor();

  useEffect(() => {
    dialog.current?.showModal();
    return () => recognizer.current?.stop();
  }, []);

  const close = () => dialog.current?.close();

  const logOne = async (foodId: string | null, servings: number) => {
    try {
      await logFoodEntry({ date, meal: slot, foodId, servings, source });
      showToast('Added to ' + MEAL_LABEL[slot].toLowerCase() + '.');
      void reload();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the food.');
    }
  };

  const items: ParsedFoodItem[] = query.trim() && pool ? matchFoodText(query, pool) : [];

  const toggleVoice = () => {
    if (!Speech) return;
    if (listening) {
      recognizer.current?.stop();
      setListening(false);
      return;
    }
    const r = new Speech();
    // [CHECK] Darija speech recognition is unreliable; French is the default language here.
    r.lang = 'fr-FR';
    r.interimResults = false;
    r.onresult = (e) => {
      const text = Array.from(e.results).map((res) => res[0].transcript).join(' ');
      setQuery(text);
      setSource('voice');
    };
    r.onend = () => setListening(false);
    recognizer.current = r;
    setListening(true);
    r.start();
  };

  const saveCustom = async () => {
    if (!custom) return;
    try {
      const food = await createFood({
        name: custom.name,
        kcal_per_serving: Number(custom.kcal),
        serving_label: custom.label || '1 serving',
        protein_g: null,
        carbs_g: null,
        fat_g: null,
      });
      setCustom(null);
      await logOne(food.id, 1);
      void reload();
    } catch (e) {
      setError(e instanceof ValidationError ? Object.values(e.fields)[0] : 'Could not save the food.');
    }
  };

  const row = (f: Food | { id: string; name: string; kcal_per_serving: number; serving_label: string; favorite: boolean }) => (
    <li key={f.id} class="food-row">
      <span class="food-name">{f.name}</span>
      <span class="muted tabular">{f.kcal_per_serving} kcal · {f.serving_label}</span>
      <button type="button" class="round-btn small" aria-label={`Add ${f.name}`} onClick={() => void logOne(f.id, 1)}>
        <Icon name="plus" size={18} />
      </button>
      <button type="button" class="round-btn small" aria-pressed={f.favorite} aria-label={`Favourite ${f.name}`}
        onClick={() => void setFoodFavorite(f.id, !f.favorite).then(reload).catch(() => showToast('Could not update favourites.'))}>
        <Icon name="star" size={18} />
      </button>
    </li>
  );

  return (
    <dialog class="dialog food-dialog" ref={dialog} aria-labelledby="add-food-title" onClose={onClose}>
      <div class="dialog-body">
        <div class="row-end">
          <h2 id="add-food-title">Add food</h2>
          <button type="button" class="btn ghost" onClick={close}>Done</button>
        </div>

        <div class="field">
          <label for="meal-slot">Meal</label>
          <select id="meal-slot" value={slot} onChange={(e) => setSlot((e.target as HTMLSelectElement).value as MealSlot)}>
            {MEALS.map((m) => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
          </select>
        </div>

        <div class="field">
          <label for="food-search">Search or describe what you ate</label>
          <div class="field-row">
            <input id="food-search" type="search" placeholder="e.g. 2 eggs and bread" value={query}
              onInput={(e) => { setQuery((e.target as HTMLInputElement).value); setSource('manual'); }} />
            {Speech && (
              <button type="button" class={`btn ghost${listening ? ' is-recording' : ''}`} aria-pressed={listening} onClick={toggleVoice}>
                {listening ? 'Stop voice' : 'Voice'}
              </button>
            )}
          </div>
          {listening && <p class="hint" role="status">Listening. Say the meal, then stop.</p>}
        </div>

        {error && <p class="field-error" role="alert">{error}</p>}

        {query.trim() ? (
          <div class="match-list">
            {items.map((it, i) => (
              <div key={i} class="match">
                <p class="match-raw">"{it.raw}" {it.servings !== 1 && <span class="muted">× {it.servings}</span>}</p>
                {it.status === 'uncertain' && <p class="hint">Not sure. Pick one, or create a custom food.</p>}
                {it.candidates.length > 0 ? (
                  <ul class="food-list">
                    {it.candidates.slice(0, 3).map((c) => (
                      <li key={c.foodId} class="food-row">
                        <span class="food-name">{c.name}</span>
                        <span class="muted tabular">{c.kcalPerServing} kcal · {c.servingLabel}</span>
                        <button type="button" class="btn primary" onClick={() => void logOne(c.foodId, it.servings)}>
                          Add {it.servings !== 1 ? `× ${it.servings}` : ''}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p class="muted">Not in your list yet.</p>
                )}
                <button type="button" class="btn ghost" onClick={() => setCustom({ name: it.name, kcal: '', label: '1 serving' })}>
                  Create "{it.name}" as a custom food
                </button>
              </div>
            ))}
          </div>
        ) : (
          <>
            {(favs?.length ?? 0) > 0 && (
              <>
                <h3 class="review-sub">Favourites</h3>
                <ul class="food-list">{favs!.map(row)}</ul>
              </>
            )}
            {(recents?.length ?? 0) > 0 && (
              <>
                <h3 class="review-sub">Recent</h3>
                <ul class="food-list">{recents!.map(row)}</ul>
              </>
            )}
            {!favs?.length && !recents?.length && <p class="muted">Search above, or create a custom food.</p>}
          </>
        )}

        {custom ? (
          <form class="form custom-food" noValidate onSubmit={(e) => { e.preventDefault(); void saveCustom(); }}>
            <h3 class="review-sub">Custom food</h3>
            <div class="field">
              <label for="cf-name">Name</label>
              <input id="cf-name" type="text" maxLength={80} value={custom.name} onInput={(e) => setCustom({ ...custom, name: (e.target as HTMLInputElement).value })} />
            </div>
            <div class="field-row">
              <div class="field grow">
                <label for="cf-kcal">kcal per serving</label>
                <input id="cf-kcal" type="number" inputMode="numeric" min={0} max={5000} value={custom.kcal} onInput={(e) => setCustom({ ...custom, kcal: (e.target as HTMLInputElement).value })} />
              </div>
              <div class="field grow">
                <label for="cf-label">Serving</label>
                <input id="cf-label" type="text" maxLength={40} value={custom.label} onInput={(e) => setCustom({ ...custom, label: (e.target as HTMLInputElement).value })} />
              </div>
            </div>
            <div class="form-actions">
              <button type="button" class="btn ghost" onClick={() => setCustom(null)}>Cancel</button>
              <button type="submit" class="btn primary">Save and add</button>
            </div>
          </form>
        ) : (
          <div class="form-actions">
            <button type="button" class="btn ghost" onClick={() => setCustom({ name: query.trim(), kcal: '', label: '1 serving' })}>
              Create custom food
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
