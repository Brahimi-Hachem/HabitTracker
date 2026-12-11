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
import { HabitsScreen } from './ui/screens/habits';
import { PlanScreen } from './ui/screens/plan';
import { EventFormScreen } from './ui/screens/event-form';
import { LogScreen } from './ui/screens/log';
import { NotesScreen } from './ui/screens/notes';
import { NoteEditor } from './ui/screens/note-editor';
import { useLiveQuery } from './ui/hooks/useLiveQuery';
import { useMediaQuery } from './ui/hooks/useEnv';
import { NextUp } from './ui/planner/next-up';

// Tablets (768-1023) keep the bottom bar but get wider columns; the sidebar starts at 1024.
const DESKTOP = '(min-width: 1024px)';

type TabName = 'today' | 'habits' | 'plan' | 'log' | 'notes';

// Bottom bar (mobile) and sidebar (desktop) share these five. Stats and Settings sit in the header / sidebar foot.
const TABS: { name: TabName; label: string; icon: IconName; hash: string }[] = [
  { name: 'today', label: 'Today', icon: 'sun', hash: '#/today' },
  { name: 'habits', label: 'Habits', icon: 'list', hash: '#/habits' },
  { name: 'plan', label: 'Plan', icon: 'today', hash: '#/plan' },
  { name: 'log', label: 'Log', icon: 'log', hash: '#/log' },
  { name: 'notes', label: 'Notes', icon: 'note', hash: '#/notes' },
];

const UTILITY: { name: 'stats' | 'settings'; label: string; icon: IconName; hash: string }[] = [
  { name: 'stats', label: 'Stats', icon: 'stats', hash: '#/stats' },
  { name: 'settings', label: 'Settings', icon: 'settings', hash: '#/settings' },
];

/** Which tab (or utility) the current route belongs to, for aria-current. */
function activeKey(route: Route): TabName | 'stats' | 'settings' {
  switch (route.name) {
    case 'habits':
      return 'habits';
    case 'plan':
    case 'event':
      return 'plan';
    case 'log':
      return 'log';
    case 'notes':
    case 'note':
      return 'notes';
    case 'stats':
    case 'settings':
      return route.name;
    default:
      return 'today';
  }
}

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

  const active = activeKey(route);
  const isForm = route.name === 'new' || route.name === 'edit' || route.name === 'event';

  if (!desktop) {
    const hideChrome = route.name === 'detail' || route.name === 'note' || isForm;
    return (
      <div class="app">
        {!hideChrome && <TopBar active={active} />}
        <main class={`main${hideChrome ? ' no-tabs' : ''}`} id="main">
          <MainScreen route={route} desktop={false} />
        </main>
        {!hideChrome && <TabBar active={active} />}
        <Toast />
      </div>
    );
  }

  // Desktop: sidebar + two columns on Today and Notes; Add/Edit habit and Add/Edit event are centred dialogs.
  const notesPane = route.name === 'notes' || route.name === 'note';
  const twoPane = route.name === 'today' || route.name === 'new' || route.name === 'detail' || route.name === 'edit' || notesPane;
  const leftPane = notesPane ? <NotesScreen /> : <TodayScreen desktop />;
  const rightPane = notesPane ? (
    route.name === 'note' ? <NoteEditor id={route.id} /> : <EmptyPane text="Pick a note to read or edit it." />
  ) : route.name === 'detail' || route.name === 'edit' ? (
    <DetailScreen id={route.id} desktop />
  ) : (
    <>
      <NextUp tz={settings?.timezone} />
      <EmptyPane />
    </>
  );
  const wide = route.name === 'plan' || route.name === 'event' || route.name === 'habits' || route.name === 'log' || route.name === 'notes' || route.name === 'note' || route.name === 'stats' || route.name === 'settings';
  return (
    <div class="app desktop">
      <Sidebar active={active} />
      <main class={`main${wide ? ' wide' : ''}`} id="main">
        {!twoPane ? (
          <MainScreen route={route} desktop />
        ) : (
          <div class={`two-pane${notesPane ? ' split-notes' : ''}${route.name === 'detail' ? ' detail-focus' : ''}`}>
            {leftPane}
            <div class="pane-right">{rightPane}</div>
          </div>
        )}
      </main>
      {isForm && <FormDialog route={route} />}
      <Toast />
    </div>
  );
}

const PLAN_DEFAULT = { view: 'day' as const, date: null };

function MainScreen({ route, desktop }: { route: Route; desktop: boolean }) {
  switch (route.name) {
    case 'habits':
      return <HabitsScreen />;
    case 'plan':
      return <PlanScreen view={route.view} date={route.date} />;
    case 'event':
      // Desktop shows the Plan behind the event dialog; mobile shows the form as a page.
      return desktop ? <PlanScreen view={PLAN_DEFAULT.view} date={route.date} /> : <EventFormScreen route={route} />;
    case 'log':
      return <LogScreen tab={route.tab} date={route.date} />;
    case 'notes':
      return <NotesScreen />;
    case 'note':
      return <NoteEditor id={route.id} />;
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
        {route.name === 'event' ? <EventFormScreen route={route} /> : <HabitFormScreen route={route} />}
      </div>
    </dialog>
  );
}

function openModal(el: HTMLDialogElement | null): void {
  if (el && !el.open) el.showModal();
}

/** Mobile header: app name left, Stats and Settings icon buttons right. */
function TopBar({ active }: { active: string }) {
  return (
    <header class="topbar">
      <span class="topbar-title">Habits</span>
      <nav class="topbar-actions" aria-label="Stats and settings">
        {UTILITY.map((u) => (
          <a
            key={u.name}
            href={u.hash}
            class="icon-btn"
            aria-label={u.label}
            aria-current={active === u.name ? "page" : undefined}
          >
            <Icon name={u.icon} />
          </a>
        ))}
      </nav>
    </header>
  );
}

function TabBar({ active }: { active: string }) {
  return (
    <nav class="tabbar" aria-label="Main">
      {TABS.map((n) => (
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
      {TABS.map((n) => (
        <a key={n.name} href={n.hash} class={`side-link${active === n.name ? ' active' : ''}`} aria-current={active === n.name ? 'page' : undefined}>
          <Icon name={n.icon} />
          <span>{n.label}</span>
        </a>
      ))}
      <div class="sidebar-foot">
        {UTILITY.map((u) => (
          <a key={u.name} href={u.hash} class={`side-link${active === u.name ? ' active' : ''}`} aria-current={active === u.name ? 'page' : undefined}>
            <Icon name={u.icon} />
            <span>{u.label}</span>
          </a>
        ))}
      </div>
    </nav>
  );
}

function EmptyPane({ text = 'Select a habit to see its streak and last 30 days.' }: { text?: string }) {
  return (
    <div class="empty-pane">
      <p>{text}</p>
    </div>
  );
}
