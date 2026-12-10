import { useEffect } from 'preact/hooks';
import { db } from './db/schema';
import { initRepo } from './db/repo';
import { startSync } from './sync';
import { go, parentHash, useRoute, type Route } from './router';
import { Icon, type IconName } from './ui/components/Icon';
import { Toast, showToast } from './ui/components/Toast';
import { TodayScreen } from './ui/screens/today';
import { DetailScreen } from './ui/screens/detail';
import { HabitFormScreen } from './ui/screens/habit-form-screen';
import { StatsScreen } from './ui/screens/stats';
import { SettingsScreen } from './ui/screens/settings';
import { useLiveQuery } from './ui/hooks/useLiveQuery';
import { useMediaQuery } from './ui/hooks/useEnv';

const DESKTOP = '(min-width: 900px)';

const NAV: { name: 'today' | 'stats' | 'settings'; label: string; icon: IconName; hash: string }[] = [
  { name: 'today', label: 'Today', icon: 'today', hash: '#/today' },
  { name: 'stats', label: 'Stats', icon: 'stats', hash: '#/stats' },
  { name: 'settings', label: 'Settings', icon: 'settings', hash: '#/settings' },
];

export function App() {
  const route = useRoute();
  const desktop = useMediaQuery(DESKTOP);
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);

  useEffect(() => {
    initRepo()
      .then(() => startSync())
      .catch((e) => showToast(e instanceof Error ? e.message : 'Could not open local data.'));
  }, []);

  const theme = settings?.theme;
  useEffect(() => {
    if (!theme) return; // keep the value set by index.html until settings load
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('habits-theme', theme);
    } catch {
      // storage unavailable (private mode): theme still applies for this session
    }
  }, [theme]);

  const navActive = route.name === 'stats' ? 'stats' : route.name === 'settings' ? 'settings' : 'today';
  const isForm = route.name === 'new' || route.name === 'edit';

  if (!desktop) {
    const hideTabs = route.name === 'detail' || isForm;
    return (
      <div class="app">
        <main class={`main${hideTabs ? ' no-tabs' : ''}`} id="main">
          <MainScreen route={route} desktop={false} />
        </main>
        {!hideTabs && <TabBar active={navActive} />}
        <Toast />
      </div>
    );
  }

  // Desktop: sidebar + two columns; Add/Edit is a centred dialog over Today.
  const rightPane = route.name === 'detail' || route.name === 'edit' ? <DetailScreen id={route.id} desktop /> : <EmptyPane />;
  return (
    <div class="app desktop">
      <Sidebar active={navActive} />
      <main class="main" id="main">
        {route.name === 'stats' || route.name === 'settings' ? (
          <MainScreen route={route} desktop />
        ) : (
          <div class="two-pane">
            <TodayScreen desktop />
            <div class="pane-right">{rightPane}</div>
          </div>
        )}
      </main>
      {isForm && <FormDialog route={route} />}
      <Toast />
    </div>
  );
}

function MainScreen({ route, desktop }: { route: Route; desktop: boolean }) {
  switch (route.name) {
    case 'stats':
      return <StatsScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'detail':
      return <DetailScreen id={route.id} desktop={desktop} />;
    case 'new':
    case 'edit':
      return <HabitFormScreen route={route} />;
    default:
      return <TodayScreen desktop={desktop} />;
  }
}

function FormDialog({ route }: { route: Route }) {
  return (
    <dialog class="dialog" onClose={() => go(parentHash(route))} ref={openModal}>
      <div class="dialog-body">
        <HabitFormScreen route={route} />
      </div>
    </dialog>
  );
}

function openModal(el: HTMLDialogElement | null): void {
  if (el && !el.open) el.showModal();
}

function TabBar({ active }: { active: string }) {
  return (
    <nav class="tabbar" aria-label="Main">
      {NAV.map((n) => (
        <a key={n.name} href={n.hash} class={`tab${active === n.name ? ' active' : ''}`} aria-current={active === n.name ? 'page' : undefined}>
          <Icon name={n.icon} />
          <span>{n.label}</span>
        </a>
      ))}
    </nav>
  );
}

function Sidebar({ active }: { active: string }) {
  return (
    <nav class="sidebar" aria-label="Main">
      <div class="brand">Habits</div>
      {NAV.map((n) => (
        <a key={n.name} href={n.hash} class={`side-link${active === n.name ? ' active' : ''}`} aria-current={active === n.name ? 'page' : undefined}>
          <Icon name={n.icon} />
          <span>{n.label}</span>
        </a>
      ))}
    </nav>
  );
}

function EmptyPane() {
  return (
    <div class="empty-pane">
      <p>Select a habit to see its streak and last 30 days.</p>
    </div>
  );
}
