// Settings card: body profile for the daily energy target (sex, birth year, height, activity, rate, override).
import { useState } from 'preact/hooks';
import { updateBodyProfile, ValidationError } from '../../db/repo';
import { db, type Settings } from '../../db/schema';
import { showToast } from '../components/Toast';
import { useLiveQuery } from '../hooks/useLiveQuery';

export function ProfileCard() {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  if (!settings) return null;
  return <ProfileForm key={settings.updated_at} s={settings} />;
}

function ProfileForm({ s }: { s: Settings }) {
  const [sex, setSex] = useState(s.sex ?? '');
  const [birth, setBirth] = useState(s.birth_year ? String(s.birth_year) : '');
  const [height, setHeight] = useState(s.height_cm ? String(s.height_cm) : '');
  const [activity, setActivity] = useState(s.activity_level ?? '');
  const [rate, setRate] = useState(String(s.target_rate_kg_week ?? 0.5));
  const [override, setOverride] = useState(s.kcal_target_override ? String(s.kcal_target_override) : '');
  const [error, setError] = useState<string | null>(null);

  const num = (v: string) => (v.trim() === '' ? null : Number(v));

  const save = async () => {
    try {
      await updateBodyProfile({
        sex: (sex || null) as Settings['sex'],
        birth_year: num(birth),
        height_cm: num(height),
        activity_level: (activity || null) as Settings['activity_level'],
        target_rate_kg_week: num(rate),
        kcal_target_override: num(override),
      });
      setError(null);
      showToast('Body profile saved.');
    } catch (e) {
      setError(e instanceof ValidationError ? Object.values(e.fields)[0] : 'Could not save the profile.');
    }
  };

  return (
    <form class="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div class="field">
        <label for="pf-sex">Sex</label>
        <select id="pf-sex" value={sex} onChange={(e) => setSex((e.target as HTMLSelectElement).value)}>
          <option value="">Not set</option>
          <option value="female">Female</option>
          <option value="male">Male</option>
        </select>
      </div>
      <div class="field-row">
        <div class="field grow">
          <label for="pf-birth">Birth year</label>
          <input id="pf-birth" type="number" min={1920} max={2020} value={birth} onInput={(e) => setBirth((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field grow">
          <label for="pf-height">Height (cm)</label>
          <input id="pf-height" type="number" min={100} max={250} value={height} onInput={(e) => setHeight((e.target as HTMLInputElement).value)} />
        </div>
      </div>
      <div class="field">
        <label for="pf-activity">Activity</label>
        <select id="pf-activity" value={activity} onChange={(e) => setActivity((e.target as HTMLSelectElement).value)}>
          <option value="">Not set</option>
          <option value="sedentary">Mostly sitting</option>
          <option value="light">Light, 1-3 days a week</option>
          <option value="moderate">Moderate, 3-5 days a week</option>
          <option value="active">Active, 6-7 days a week</option>
        </select>
      </div>
      <div class="field">
        <label for="pf-rate">Goal pace (kg per week)</label>
        <select id="pf-rate" value={rate} onChange={(e) => setRate((e.target as HTMLSelectElement).value)}>
          <option value="0">Maintain</option>
          <option value="0.25">0.25</option>
          <option value="0.5">0.5 (default)</option>
          <option value="0.75">0.75</option>
          <option value="1">1</option>
        </select>
      </div>
      <div class="field">
        <label for="pf-override">My own daily kcal target (optional)</label>
        <input id="pf-override" type="number" min={800} max={6000} value={override} aria-describedby="pf-override-hint" onInput={(e) => setOverride((e.target as HTMLInputElement).value)} />
        <p class="hint" id="pf-override-hint">Overrides the calculated target. Below the safe minimum it is flagged, not blocked.</p>
      </div>
      {error && <p class="field-error" role="alert">{error}</p>}
      <div class="form-actions">
        <button type="submit" class="btn primary">Save profile</button>
      </div>
    </form>
  );
}
