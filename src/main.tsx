import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { App } from './app';
import './styles/theme.css';
import './styles/planner.css';
import './styles/responsive.css';

// autoUpdate: new builds replace the cached app; all assets are precached for offline use.
registerSW({ immediate: true });

const root = document.getElementById('app');
if (root) render(<App />, root);
