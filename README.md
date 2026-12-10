# Habits (v1)

Offline-first habit tracker PWA. Local only in v1: no account, no network calls.
Stack: Vite + TypeScript + Preact, Dexie (IndexedDB), vite-plugin-pwa, hash routing, Vitest.

## Run locally

Requirements: Node 22+ and npm.

```powershell
cd C:\Users\scofi\Desktop\HabitTracker
npm install
npm run dev
```

Open the URL Vite prints. With the default base it is `http://localhost:5173/HabitTracker/`.
For a root URL during development, set `VITE_BASE=/` first:

```powershell
$env:VITE_BASE="/"; npm run dev
```

## Tests

```powershell
npm test
```

Unit tests (Vitest) cover streak rules, day boundary and day-start hour, the check-in UUIDv5 id,
repo writes and outbox rows, and the JSON export/import round trip.

## Build

Local build (base `/`):

```powershell
npm run build
```

Build for GitHub Pages at `https://<user>.github.io/<repo-name>/` (repo name = `HabitTracker` here):

```powershell
$env:VITE_BASE="/HabitTracker/"; npm run build
```

The output goes to `dist/`. Preview it with `npm run preview` (serves on port 4173).

## Deploy to GitHub Pages (CEO steps)

The workflow file `.github/workflows/deploy.yml` builds and deploys on every push to `main`.

1. Create the repo on GitHub (for example `HabitTracker`) and push this folder to it. Do not push `node_modules` or `dist` (already in `.gitignore`).
2. In the repo, go to **Settings -> Pages**.
3. Under **Build and deployment -> Source**, choose **GitHub Actions**.
4. Push to `main` (or run the **Deploy to GitHub Pages** workflow from the **Actions** tab).
5. When the run is green, the app is at `https://<your-user>.github.io/<repo-name>/`.

The workflow sets `VITE_BASE` from the repo name automatically, so the subpath matches.
If the repo name changes, nothing else needs editing.

Install on Android (Chrome): open the URL, then menu -> **Install app** (or **Add to Home screen**).
Install on Windows (Chrome or Edge): address bar install icon, or menu -> **Install Habits**.

## Data

All data lives in this browser's IndexedDB (`habits-db`). Use **Settings -> Export backup** regularly.
The app asks the browser for persistent storage after the first check-in.
Import never deletes data; for the same record the newer copy wins.

## Layout

- `src/db/` schema (Dexie, all v1 tables and fields), `repo.ts` (the only write path), export/import.
- `src/domain/` pure logic: day boundary, schedule, streaks, stats (unit tested).
- `src/ui/` screens, components, hooks. UI never writes to Dexie directly.
- `tests/unit/` Vitest suites.
