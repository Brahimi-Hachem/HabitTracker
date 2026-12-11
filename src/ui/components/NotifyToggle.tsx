// Settings row: turn Web Push reminders on or off for this device. Mount it in the Settings screen.
import { useEffect, useState } from 'preact/hooks';
import { disablePush, enablePush, pushState, type PushState } from '../../sync/push';

export function NotifyToggle() {
  const [state, setState] = useState<PushState>('off');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pushState().then(setState).catch(() => setState('off'));
  }, []);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      if (state === 'on') {
        await disablePush();
        setState('off');
      } else {
        await enablePush();
        setState('on');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change notifications.');
      setState(await pushState().catch(() => 'off' as PushState));
    } finally {
      setBusy(false);
    }
  }

  if (state === 'unsupported') return <p class="hint">Reminders need the app installed on your phone or a supported browser.</p>;
  if (state === 'denied') return <p class="hint">Notifications are blocked for this site. Allow them in browser settings.</p>;

  return (
    <div class="row">
      <label>
        <input type="checkbox" checked={state === 'on'} disabled={busy} onChange={toggle} />
        {' '}Reminders on this device
      </label>
      {error && <p class="hint" role="alert">{error}</p>}
    </div>
  );
}
