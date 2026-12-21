# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

The toolchain is [Vite+](https://viteplus.dev) — one `vp` CLI in place of the old
split of Vite, ESLint, oxlint and Prettier. See `AGENTS.md` for the generated
Vite+ notes; `vp help` and `vp <command> --help` list everything.

```bash
vp dev               # dev server with hot-reload
vp build             # production build (pnpm run build adds type-check in parallel)
vp check             # fmt + lint + type check — the validation loop, --fix to apply
vp fmt               # format (oxfmt); vp lint --fix lints (oxlint)
pnpm run type-check  # vue-tsc --build type checking
pnpm run test        # Playwright end-to-end tests (vp run test)
pnpm run test:unit   # Vitest unit tests (vp test run), CI runs these in the check job
pnpm run knip        # find unused files, exports and dependencies
```

`vp <name>` runs a Vite+ built-in, `vp run <name>` runs a `package.json` script —
`vp test` is the Vitest built-in, `vp run test` is Playwright.

The Node version is pinned in `.nvmrc` (read by `nvm use` and the CI `setup-vp` step)
and in `engines.node` in `package.json`, which is what `vp` resolves — vp checks
`engines.node` before `.nvmrc`. Bump both together, and keep `engines.node` as
narrow as the pin (`^26.0.0`, not `>=26`), or vp silently picks a different Node
than nvm and CI. There is deliberately no `.node-version`: vp would read it first,
so it would just be a third copy to keep in sync.

The package manager is **pnpm**, declared in `devEngines.packageManager` (which is
also what makes `npm install` refuse to run here). pnpm 11+ reads nothing but
auth/registry from `.npmrc` and ignores `package.json#pnpm`, so every install
setting lives in `pnpm-workspace.yaml`: the `vite@*` → vite-plus-core override
(bump it together with `vite-plus`, or `vp dev` fails on a core mismatch), the
3-day `minimumReleaseAge` cooldown, and `allowBuilds`, where every dependency
build script is denied. A new dependency that wants one fails the install until
it is listed there.

Playwright tests live in `e2e/` and run against the **Firebase Local Emulator Suite** (Auth + Firestore), never a real project. `playwright.config.ts` starts two web servers itself: `pnpm run emulators` (project `demo-football-stats`, Firestore on **8180**, Auth on **9099**, set in the `emulators` block of `firebase.json`) and a preview build on port **4174** (`pnpm run build:e2e && pnpm run preview`). `build:e2e` builds with `--mode emulator`, so `.env.emulator` (committed, no secrets) overrides `.env` and sets `VITE_FIREBASE_EMULATOR=true`, which makes `src/firebase/index.ts` connect to the emulators. A `demo-` project ID has no real backend at all, so nothing in a test run can reach staging or production. Run a single spec/test:

```bash
pnpm exec playwright test e2e/home.spec.ts            # one file
pnpm exec playwright test -g "shows top scorers"      # by test title
```

The emulator needs **Java 21+** (`brew install openjdk@21`, then put `/opt/homebrew/opt/openjdk@21/bin` on `PATH`); CI installs it with `actions/setup-java`. Two startup details in `playwright.config.ts` matter. The readiness URL is Auth's (9099), because the CLI brings Firestore up first. And `gracefulShutdown` sends `SIGINT`: a hard kill stops the Node CLI but orphans the Java Firestore process on 8180, which the next run then reuses without Auth beside it. With `reuseExistingServer` you can keep `pnpm run emulators` running between runs locally.

`e2e/global-setup.ts` wipes both emulators through their REST endpoints at the start of every run, creates the test user (`E2E_EMAIL`/`E2E_PASSWORD` in `e2e/helpers/app.ts`, which exist only there), and seeds:

- **The active season** `2026-2027` (team `JO9-1`) with six players, Anna to Fenna. This is where the write specs work, so its contents change during a run.
- **An archived season** `ARCHIVED_SEASON` (`2025-2026`, inactive) with two finished matches played by Anna, Bram and Cees: Oude Rivaal 3-1 at home in March (Anna 2, Bram 1) and Verre Rivaal 0-2 away in April, with Cees in goal both times. Nothing can edit an inactive season, so the read-only specs open it with `viewArchivedSeason(page)` (which presets the `selectedSeason` localStorage key) and assert **exact** figures — no `card.or(empty)` hedging. Point any new read-only spec at it.
- **`settings/app`** with driving and regulations switched on (washing is on by default).

Because the data is known, specs **assert** on it instead of skipping when it is missing. The only skip left is date-driven (`training.spec.ts` needs a past day in the current month, so it skips on the 1st). Seed anything a new spec needs in `global-setup.ts` rather than creating it through the UI.

Write specs still create their own matches/trainings with a `uniqueLabel()` name and delete them in `afterEach`, because the database is shared across parallel workers within a run. That sharing sets a few rules:

- **Shared switches run last.** `settings.spec.ts` turns washing, driving and regulations off, which every spec using those pages needs on, so `playwright.config.ts` gives it a project of its own (`settings`) that depends on `chromium` and starts once the rest has finished. Its tests run serially (the dialog saves every switch at once) and switch everything back on in `afterEach`. Running the file on its own triggers the whole suite first; add `--no-deps` to skip that. Anything else that flips club-wide state belongs in that project too. Because `chromium` is a dependency, Playwright runs it once like a setup project and `--repeat-each` only repeats `settings`: hunt flakes with `--project=chromium --repeat-each=N`.
- **Don't change what other specs count.** Players added to the active season must be **guests** (`players.spec.ts` does this): guests stay out of default match squads, training lists and washing options. Season-wide settings (periods, team name) are edited on the archived season (`seasons.spec.ts`), never the active one, whose header every spec reads.
- **One run at a time.** Every run wipes the emulators in global setup, and `reuseExistingServer` means a second run (or an open `--ui` session) shares the first one's emulators. Two at once trample each other's data; the symptom is `auth/email-already-in-use` from global setup.
- **Don't rely on being the only writer of a day.** Other specs add matches for **today**, so pick a day of your own with `createMatch(page, name, { date, away })`: `knvb-import` uses tomorrow, `driving` the day after, `washing` yesterday (under the "Afgelopen" filter, so its row can't be paged out).
- **Read the result back from a fresh client.** `visitorPage(browser)` opens a signed-out browser context, which checks persistence and the public view in one go. Use `page.context().newPage()` instead when the thing to check is admin-only.

`pickDate(page, trigger, 'YYYY-MM-DD')` drives any `DatePicker` whose calendar opens on the current month, turning months as needed.

Security rules live in `firestore.rules` (anyone reads, any signed-in user writes) and are wired up through the `firestore` block in `firebase.json`. That means the emulator enforces them during e2e runs, so the seed in `global-setup.ts` has to sign in before it writes. It also means **`firebase deploy` publishes them alongside Hosting**, so edit rules here, never in the console, or the next release overwrites the console version. `e2e/rules.spec.ts` checks them straight through the Firebase SDK (`emulatorClient()` in `e2e/helpers/app.ts`), since the UI hides edit controls when signed out and can never show a write being refused.

**Never assert persistence with `page.reload()`.** Firestore applies writes to its local cache first and this app configures no offline persistence, so reloading straight after a click silently drops the mutation and the assertion passes or fails for the wrong reason. Waiting for the write to leave the browser is no good either: mutations go over `POST …Firestore/Write/channel`, but so does the channel handshake, so `waitForResponse` resolves too early. Instead open a second tab (`page.context().newPage()`) — it runs its own Firestore client, so whatever it renders came back from the server, which is also a truer test of the real-time sync the app relies on.

Selectors lean on roles and labels, with a `data-testid` where nothing else fits — prefer adding one over reaching into Reka/Nuxt UI internals, which is what made the old PrimeVue selectors brittle. Four Nuxt UI traps worth knowing:

- `UTable` sets `role="button"` on a row whenever `@select` is bound, which replaces the implicit `role="row"`. Match `tbody tr` directly rather than `getByRole('row')` for data rows.
- `UTabs` (used as a segmented control for the attendance period) is `role="tab"` with `aria-selected`, not a pressed button.
- Dates go through `src/components/ui/DatePicker.vue` (a `UPopover` + `UCalendar`), not `UInputDate` — the segmented spinbutton field reads nothing like the rest of the forms. Every calendar cell carries an exact `data-value="YYYY-MM-DD"`; use `pickDate()` rather than clicking cells by hand. It scopes to the open calendar (`UCalendar` labels itself `Evenementdatum, <month>`) and first waits for the previous one to finish closing, because two pickers in a row otherwise leave two calendars in the DOM.
- `role="alertdialog"` cannot be set as a plain attribute on `UModal`; Reka hardcodes `role="dialog"` on the content element. Pass it through the `content` prop (`:content="{ role: 'alertdialog' }"`), which is how `acceptConfirm()` still finds the confirm dialog without colliding with the dialog underneath.

The global test timeout is 60s. Against the local emulators an authenticated spec reaches its feature within a second or two; the headroom is for the real timers in specs such as `goal-banner` (which also calls `test.slow()`).

Knip (`knip.json`) runs on its auto-detected defaults — it picks up the Vite, Playwright, ESLint and Prettier configs on its own, and follows `src/styles/main.css` for CSS-only dependencies like `tailwindcss`. Only `public/**` is ignored, because those assets are referenced by absolute URL from `index.html` and can't be resolved statically. `@iconify-json/lucide` is in `ignoreDependencies`: the icon set is read by the `@nuxt/ui` Vite plugin's scanner, never imported, so knip cannot see it. Don't narrow `project` to `.ts`/`.vue` — that drops the CSS graph and produces false "unused dependency" hits.

Config comes from `VITE_*` env vars (see `.env.example`): Firebase credentials plus `VITE_CLUBNAME`. There is no hardcoded config in source. `.env` points at the **staging** project and `.env.production` at production; the e2e build ignores both in favour of `.env.emulator`, so the Playwright CI job needs no secrets.

`pnpm run type-check` covers `e2e/**` too (it is in `tsconfig.node.json`), so spec type errors surface before the suite runs. `vp fmt` formats the whole repo — `src/`, `e2e/` and the root configs alike — so e2e specs are held to the same style as source.

CI (`.github/workflows/`) runs `check` (`vp check`: format, lint and type check, followed by `pnpm run type-check` — vp check only type-checks `.ts` files, so vue-tsc is what checks `.vue` files), `knip`, and the Playwright suite on every push/PR to `main` — run `vp check --fix` before handing work off, or CI will fail on formatting alone. A `vp staged` pre-commit hook (`.vite-hooks/pre-commit`, installed by the `prepare` script) runs `vp check --fix` on staged files, so most of this is caught before the push. `knip` currently passes clean and exits non-zero on any finding, so don't leave unused files or exports behind — an internal e2e helper should stay unexported rather than become an unused export.

### Home screen install

`public/manifest.webmanifest` plus the `apple-*` tags in `index.html` make the app installable from iOS Share → "Zet op beginscherm": a club icon and a standalone launch, no service worker and no offline support. `theme-color` is `#f2f5fb`, the same `--color-primary-50` that `html, body` paints, so the standalone status bar blends into the page. The home screen label comes from `apple-mobile-web-app-title`, which reads `%VITE_CLUBNAME%` through Vite's HTML env replacement; the manifest's own `name`/`short_name` are static, since `public/` is copied verbatim and gets no substitution.

`public/icons/*` are committed build artefacts, generated once from `public/images/logo.webp` with a throwaway `sharp` script. The crest is blue line art on solid white with no alpha, so the icons are made by using the logo's inverted (and normalised) luminance as an alpha mask over a `#27428a` field — that is what turns it into a white crest on club blue. Regenerate at 180 (`apple-touch-icon.png`), 192 and 512 px, with the artwork at 64% of the canvas so it stays inside the Android maskable safe zone.

Releases go through the `deploy` skill (`.claude/skills/deploy/SKILL.md`): bump semver → tag → GitHub release → `pnpm run build` → `firebase deploy`. Don't run a bare `firebase deploy` for a production release.

## Architecture

Vue 3 SPA (Composition API + `<script setup>`) for tracking football match stats for a youth team (Apollo '69 JO9). TypeScript throughout with `@` aliased to `src/`.

### Firestore data model

```
seasons/{seasonId}                         # { active, teamname?, trainingDays?: number[], halfDurationMinutes?, periods?: { start, end }[] }
players/{playerId}                         # { ..., seasons: { [seasonId]: { active, guestPlayer } } }
seasons/{seasonId}/matches/{matchId}
seasons/{seasonId}/matches/{matchId}/appearances/{appearanceId}
seasons/{seasonId}/trainings/{trainingId}  # { date, presentPlayerIds: string[], cancelled? }
settings/app                               # { sportlinkClientId?, regulationsEnabled?, washingEnabled?, drivingEnabled?, playersPerCar? } — club-wide, edited via "Instellingen"
seasons/{seasonId}/general/regulations     # { content, updatedAt, updatedBy: { id, email } } — markdown for "Regels & afspraken", per season, admin-editable
```

Matches imported by the KNVB sync ("Wedstrijdschema synchroniseren") carry a `knvbCode` (Sportlink `wedstrijdcode`) and a real kickoff in `date`; hand-entered matches sit at midnight, which `hasKickoffTime()` in `src/utils/date.ts` reads as "no kickoff". The sync calls Sportlink Club.Dataservice (`data.sportlink.com`, open CORS) straight from the browser via `src/services/knvbService.ts`, resolves the teamcode from the season `teamname`, and only ever adds matches — the matching and mismatch warnings live in the pure `reconcileKnvbMatches()` in `src/utils/knvb.ts`. It is hidden while `sportlinkClientId` is empty.

Season-level settings (team name, half duration, training days) live on the season doc, so per-season behaviour is configurable rather than hardcoded — read them via `seasonStore` getters (`currentTeamName`, `currentHalfDuration`), which fall back to `src/constants`. Document shapes are typed in `src/types/index.ts` (`Season` lives in `seasonStore.ts`).

Periods (`periods`, `YYYY-MM-DD` ranges, both ends inclusive, sorted by start) split a season; a match belongs to a period by its date, nothing is stored on the match. The header's period select sets `seasonStore.currentPeriod` (1-based, 0 = whole season, reset on season switch), and stats views read `matchStore.periodMatches`/`endedAppearances` (which only covers matches that have ended) instead of the raw arrays. Schedules (next match, live match, washing) deliberately stay unfiltered.

Seasons are dynamic Firestore documents, not a constant. `seasonStore` fetches the season list and tracks `currentSeason`, persisted to `localStorage` (`selectedSeason`) and reconciled on startup against the `active` season doc (falling back to the newest by id). Match/appearance queries are scoped by passing `seasonStore.currentSeason` into store actions — components read it and `watch(() => seasonStore.currentSeason)` to refetch when the user switches seasons.

Players are a single top-level collection but carry a per-season `seasons` map (roster membership, guest/active status per season). Use the helpers in `src/utils/playerSeason.ts` (`isActiveInSeason`, `isGuestInSeason`) and `playerStore.playersInSeason(seasonId)` rather than reading the map directly.

### Two Firebase access patterns

- **Stores** (`src/stores/`) use `onSnapshot` for real-time reactive data. Stores hold `matches`, `appearances`, and `players` arrays with a `*Loaded` boolean flag.
- **Services** (`src/services/`) use one-shot `getDocs`/`addDoc` for write operations or non-reactive reads (e.g. fetching appearances per player for the player detail view).

### State management (Pinia)

Seven stores: `authStore`, `matchStore`, `playerStore`, `regulationsStore`, `seasonStore`, `settingsStore`, `trainingStore`. All use the **options** form of `defineStore` (`state`/`getters`/`actions` object), not setup stores — match that shape when adding one. `onSnapshot` unsubscribe handles are kept in module-level `let _unsubscribe*` variables and called before re-subscribing, so refetching on a season switch doesn't leak listeners.

Naming gotcha: `authStore.ts` exports `useStoreAuth` (store id `storeAuth`), not `useAuthStore` like the other six.

The router is injected into every store via a Pinia plugin in `main.ts`, so stores can navigate with `this.router.push(...)`.

`matchStore` also drives the live match timer, which mutates the match doc directly so every viewer stays in sync: `startMatch` → `endFirstHalf` → `startSecondHalf` → `endMatch`, plus `pauseMatch`/`resumeMatch`. The doc stores raw timestamps (`startTime`, `pausedAt`, `pausedDuration`, `half`, `halfTime`) — never a running counter — and all clock math is done by the pure helpers in `src/utils/match.ts` (`getElapsedMs`, `getDisplaySeconds`, `isInOvertime`, `formatMatchTime`), which take `halfDurationMinutes` and `now` as arguments. Put new timer logic there, not in components.

`trainingStore` follows the same reactive-store shape (`trainings`/`selectedTraining` with `*Loaded` flags), scoped by `seasonId`; training presence is a `presentPlayerIds` array on each training doc, updated with `arrayUnion`/`arrayRemove`.

`authStore.init()` is called once in `App.vue` `onMounted` to subscribe to Firebase auth state — unauthenticated users are not redirected from most routes, but write operations require auth. Use the `useCanEdit()` composable (`src/composables/`) to gate edit UI — it is true only when a user is authenticated *and* the currently selected season is active.

### Routing & UI layer

Routes are defined manually in `src/router/index.ts` (not file-system auto-routing) but point at page components under `src/pages/` that follow a file-based naming convention: `pages/<domain>/index.vue` for list/index routes and `pages/<domain>/[id].vue` for detail routes. Route `meta` is typed (`title`, `layout`, `heading`, `breadcrumb`) and drives the page header and breadcrumbs. `DefaultLayout` puts an empty `#page-actions` element opposite the `meta.heading` title; a page fills it with `<Teleport defer to="#page-actions">` (the `defer` is required, the layout is not in the DOM yet when the page mounts on first load) — see the edit button in `pages/regulations/index.vue`.

Each page keeps its own private sub-components in a co-located `_components/` folder (e.g. `pages/matches/_components/MatchTimer.vue`). Truly shared components live under `src/components/` (`ui/`, `layout/`, `dialogs/`). Domains: home, matches, players, regulations (regels & afspraken), topscorers, training, washing (wasschema), login.

[Nuxt UI v4](https://ui.nuxt.com) handles UI components — it works in plain Vue via `@nuxt/ui/vue-plugin`, with the `ui()` Vite plugin registered in `vite.config.ts`. Components are auto-imported under the `U` prefix (`UButton`, `UModal`, …) and need no import statement; composable auto-import is deliberately **off** (`autoImport: false`) so `useToast`/`useOverlay` are imported explicitly like everything else in this repo.

`<UApp>` in `App.vue` provides the toast, tooltip and overlay outlets and carries the `nl` locale (which is what makes calendars start on Monday). Semantic colours are mapped in `vite.config.ts`: `primary` points at the project's own `--color-primary-*` scale from `@theme`, so `bg-primary` and friends keep working unchanged.

Icons are Lucide via `@iconify-json/lucide`, referenced as `i-lucide-*`. `icon.clientBundle.scan` bundles only the icons actually used in source, so nothing is fetched from the Iconify API at runtime — an icon added by string interpolation would not be found by the scanner.

Two composables replace PrimeVue services: `useAppToast()` (`success`/`warn`/`error`, supplying the heading and `TOAST_LIFE`) and `useConfirmDialog()`, which wraps `useOverlay()` and resolves to a boolean so call sites read `if (await confirm({ … }))`. An overlay component must declare `open` and forward it to its `UModal` — `OverlayProvider` binds `v-model:open` on the component, and without it the modal keeps its own state and stays on screen after a choice.

Tables are `UTable` (TanStack Table). Shared bits live in `src/utils/table.ts`: `TABLE_UI` carries the gradient header and striped/hover rows, and `sortableHeader()` renders the sort toggle that `<Column sortable>` used to give for free. Dates go through `src/utils/date.ts`, which bridges plain `Date` and `@internationalized/date`'s `CalendarDate` — hold a `CalendarDate` in `shallowRef`, never `ref`, or Vue's deep unwrapping strips its private field and the type stops matching.

### i18n

All UI strings are in Dutch (`nl`), split by domain under `src/lang/nl/`. The `$t()` helper is globally injected (`globalInjection: true`, non-legacy) — use it in every component for any user-facing text; `useI18n()` in `<script setup>` when you need `t` in TS. Pluralized keys use vue-i18n pipe syntax (`game: 'Wedstrijd | Wedstrijden'`) and are called with a count — which is what the `count` field in route `meta.heading`/`meta.breadcrumb` feeds.

## Styling

Tailwind v4 via `@tailwindcss/vite` — **there is no `tailwind.config.js`**; the theme is an `@theme { … }` block in `src/styles/main.css`. A `tailwind` skill (`.claude/skills/tailwind/SKILL.md`) documents the available tokens and conventions; consult it before writing classes.

- **Always use Tailwind CSS.** Never use `<style>` blocks, CSS modules, or CSS-in-JS.
- Use the existing `@theme` tokens (`primary-*` scale, `shadow-card`, `text-xxs`, `tracking-label`, …) and scale utilities instead of arbitrary `[Npx]` or hex values. Add a new token to `@theme` if nothing fits.
- **Dialog width is set exactly one way:** a Tailwind container width class through `UModal`'s `ui` prop — `:ui="{ content: 'w-md' }"` (the `w-3xs … w-7xl` scale). Never `style="width: 450px"`, `:style="{ width: … }"`, `w-96`, or `w-[400px]`. The `max-w-[calc(100vw-2rem)]` cap for small screens is set once in `vite.config.ts` under `ui.modal.variants.fullscreen.false.content`, so no responsive variant is needed — it has to sit on that variant rather than on `slots.content`, because the theme's own `max-w-lg` lives there and tailwind-merge lets the later class win.
- Dark mode is not enabled: `colorMode: false` in `vite.config.ts` stops Nuxt UI registering the plugin that calls VueUse's `useDark()`. Leave it off — with it on, `.dark` lands on `<html>` from the OS preference and every Nuxt UI component goes dark while the page keeps the light background from `main.css`. Don't add `dark:` variants either; they have no effect. Revisit both together only if dark mode is actually wanted.
- Use Tailwind breakpoints (`sm`, `md`, `lg`, `xl`) for responsive layout.
- Nuxt UI components are restyled through their own `ui` prop (per component) or `ui.<component>` in `vite.config.ts` (app-wide) — not global CSS. This is why `main.css` no longer carries component overrides and nothing needs `!important` any more. Reusable slot overrides belong next to the component that uses them, like `TABLE_UI` in `src/utils/table.ts`.

## Formatting

Formatting is oxfmt via `vp fmt`, configured in the `fmt` block of `vite.config.ts` (there is no `.prettierrc.json` any more). CI fails on it, and the config carries real conventions: 4-space indent, single quotes, 80 print width, and `vueIndentScriptAndStyle: true` (so `<script setup>` bodies are indented one level). `sortImports` keeps the old grouping (third-party → `@/**/*.vue` → the rest of `@/` → relative, blank line between groups) and `sortTailwindcss` sorts class lists — don't hand-order imports or classes, write them and run `vp fmt`.

Vue **attribute ordering is no longer automated**: oxfmt has no equivalent of `prettier-plugin-organize-attributes`, which the Vite+ migration dropped. Match the ordering of the surrounding templates by hand (structural directives → `id`/`key`/`ref` → slots → `v-model` → other directives → `class` → plain attributes → `data-*` → `v-bind` → listeners → `v-html`/`v-text`).
