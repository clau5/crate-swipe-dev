> **Dev preview.** Production is unchanged at https://clau5.github.io/crate-swipe/.

# Crate Swipe

A little digging. A great discovery.

Swipe through vinyl releases, listen to linked YouTube tracks and keep your guest finds without setup. Add your own Discogs token later to save those records to your wantlist. Reopen **This session** to listen to your finds again or unlike a track. The session stays on this browser until you start a new one.

<p>
  <img src="docs/screenshots/playback-mobile.png" width="200" alt="Playback screen">
  <img src="docs/screenshots/session-mobile.png" width="200" alt="Session discoveries">
  <img src="docs/screenshots/release-mobile.png" width="200" alt="Release details">
</p>

## Run locally

Use Node.js 24 or newer. No dependencies or build step are needed to serve the app:

```sh
node scripts/serve.mjs
```

Open [the local app](http://127.0.0.1:4173/). Guest discovery uses the public throwaway account configured in `config.js`; no signup or backend is required. You can also connect with your own Discogs personal access token. Your personal token stays in localStorage on that browser/origin and is sent only to Discogs. Never commit personal tokens or put them in URLs.

For a deterministic, credential-free local demo, open [the local demo](http://127.0.0.1:4173/?fixture=1). It uses simulated players and Discogs responses; it does not make external requests or play real audio. This mode is disabled on public hosts.

## How it works

- Add genres and styles using the pickers. Mix rotates through selected values. All selected requires every selected tag in that group. Year, country and label still apply. The label picker shows recent entries and Discogs suggestions, with free text available.
- Swipe vertically for another record. Flick the cover sideways to cycle through playable tracks in order. The first track you hear sits upright. Each step turns the record by one full turn divided by the number of playable tracks, so returning to that track restores the upright cover. Each gesture stays on the first clear axis until you lift your finger. Tap the release name above the record for the full tracklist. Tap the cover to pause or play and use the slider to seek.
- As a guest, hearts save individual finds on this browser. Shared-account copies are best effort; removing a guest find never removes a shared want.
- Add your own token from **This session** to merge your guest finds into your own wantlist. Failed saves stay available for retry.
- Open the stack for **Session** and **Shop locally**. Play the session or start at a track. A vertical swipe follows your likes, a sideways swipe previews the record. Back to discovery restores the previous feed and time. Recently played keeps the last 20 distinct tracks in this browser.
- Each heart saves one track. Discogs stores one want per release, so Crate adds a line such as `Crate Swipe ♥ B1 · Geoff White · Second thoughts` to its notes. An uncertain match uses the video title. If a pressing of the same master is already wanted, Crate uses that entry.
- Unliking a track removes its line. Crate only removes a release it added when it can verify the marker and there are no other likes, notes or rating. Existing wants stay in place. Earlier record-only likes cannot identify the original track.
- **Shop locally** combines likes with the connected Discogs wantlist and groups them by record. Tap **Find vinyl** to check one record. Open a result to inspect the tracks, price, snapshot date and shop link.
- A matching Discogs release ID scores 100%. Other pressings earn the percentage of original track positions matched by artist and track version. Two tracks from a ten-track source give 20%, even if the shop's album has extra tracks. A remix or missing tracklist can leave a lead unverified. A track missing from a shop's preview list may still be on the record.
- **Other vinyl** opens from the like confirmation, the Session row or a liked track in a shop detail. A confident like starts one background vinyl search and inspects up to three other tracklists, giving playback priority. The result count only includes matching artists and track versions. For an uncertain video, choose a track first. **Check more releases** checks six more candidates at a time. Results are cached on the device for a day. Discogs price comparisons use the lowest reported EUR listing for each pressing before postage, cached for 30 minutes. Prices can reflect different conditions.
- **Shop locally → By seller** checks the seven indexed Barcelona shops against your session and wantlist. Use **Check other vinyl** for older likes in batches of up to ten. Add other Discogs sellers by username or shop URL. Their public inventories load on demand, five 100-item pages at a time. The list shows partial results until all pages have been checked. The comparison covers these sellers only. Use **Only the original releases** to exclude alternate pressings.
- The seller ranking counts each matched source record once, then compares liked track coverage. A seller can cover some tracks on a release without covering all of them. A compilation can cover multiple wants with one purchase. The suggested basket combines listings in one currency, deduplicates copies and uses a bounded price optimization for small baskets, then a coverage heuristic for large lists. Tap a listing to check availability, delivery and condition. Enter one shipping quote per seller to see a total. This makes no purchases or changes to your Discogs cart.
- **Check all once** checks the list one record at a time. Pause checks to stop after the current record. Closing the sheet also pauses. The app keeps dated results on the device until refreshed, subject to browser storage. Confirm pickup with the shop.
- For iPhone Voice Control, the playback heart is named **Like track** or **Unlike track**. Headphone commands retain their standard meanings where supported. Playback depends on the foreground YouTube player.
- Tap the release metadata to see its tracklist and Discogs link.
- **Start new session** clears the local discoveries view only. Filters and reloads do not clear it, and your remote wantlist is unaffected.
- Keyboard: Space pause/play, L toggle the current track, E release details, M mute. Escape closes a panel; Tab stays inside it.

## Startup and inventory

Crate saves up to eight unplayed tracks as the queue fills. Reopening with the same filters can restore those cards for up to 90 days. If there are no unplayed cards left, reopening resumes the last available track. Changing filters starts a fresh dig. Playback still needs YouTube. On a fresh search, the first cache read has an 80 ms budget and video metadata can hold the first card for at most 110 ms.

Stock loads only on an explicit shop check. Matching runs in the browser. The app uses Dancing Vinyl's online catalogue and Discogs listings from NUT Records, Rhythm Control, Bite It, Daily Records, Pentagram and Ultra-Local. Discogs offers start with release IDs and metadata. To compare alternate editions, a lookup can fetch up to three candidate Discogs tracklists. A compilation needs track credits or another link to the original release to be discoverable.

Opening the app, liking a track, replaying tracks and opening either primary tab make zero seller inventory requests. Only opening a comparison requests marketplace price floors. A check loads the small directory in `stock/v2/` and only relevant pages. A failed check can be retried per record.

Private previews authenticate inventory requests with same-origin cookies. On a user-initiated check, the matcher tries a newer public snapshot if needed and falls back to the packaged one. No personal token, notes or search terms go to the publisher. The listing date shows when the data was collected.

The daily workflow in `.github/workflows/stock.yml` takes effect on the default branch. It uses the existing public catalogue account to read seller inventories. After validating all seven sources it publishes only the generated JSON pages and directory to a separate branch. A failed refresh leaves the previous publication in place.

For a manual rebuild use a fresh temporary directory. Keep raw exports, account credentials and personal lists outside the repository.

```sh
node --input-type=module -e 'import {sharedCatalogueToken} from "./config.js"; process.stdout.write(sharedCatalogueToken)' |
  python3 scripts/stock.py --fetch --sellers "$(mktemp -d)"
node scripts/route-stock.mjs
python3 -B -m unittest discover -s tests -p stock_test.py
node --test tests/vinyl.test.js
```

## Files

| File | Responsibility |
| --- | --- |
| `index.html` | Accessible page shell, forms and panels |
| `styles.css` | Figma-derived layout, responsive rules and Inter typography |
| `app.js` | UI, feed, shared players, seek controls and authentication |
| `core.js` | Original v2.3 discovery, matching, rate-limited API and cache integration |
| `buying-view.js`, `buying.js` | Alternate vinyl, seller inventories, suggested orders and postage |
| `library-view.js`, `shop-lookup.js`, `vinyl.js` | Shared record rows, tracklist lookups, shop matches and scoring |
| `session.js` | Persistent guest/account discoveries and resumable wantlist import |
| `catalogue-client.js`, `config.js` | Public throwaway account client and shared-token configuration |
| `assets/` | Local Figma SVG exports and Inter webfont/license |
| `tests/` | Unit tests, localhost fixture and browser acceptance suite |

Existing `dx_token`, `dx_user`, `dx_opts`, `dx_seen`, `dx_stats` and the IndexedDB release cache remain compatible. New session/remote-state caches are scoped by Discogs username. A complete wantlist refresh is required before mutation controls are enabled; failed reads are shown as unknown, rather than an empty wantlist.

## Test

Syntax and logic checks need no installed dependencies:

```sh
node --check app.js
node --check core.js
node --check session.js
node --test tests/*.test.js
```

For browser checks, install the pinned development dependency with pnpm, then its browsers:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium webkit
```

Keep the local server running in another terminal:

```sh
pnpm test:browser
BROWSER=webkit pnpm test:browser
```

On macOS, you can use an existing Chrome installation instead of downloading Chromium:

```sh
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" pnpm test:browser
```

The browser suite blocks external requests, uses fake wantlist writes and saves screenshots and a JSON report in ignored `test-results/`. WebKit output lives in `test-results/webkit/`. Use `PORT` for the local server and `BASE_URL` for browser checks if another local port is needed.

## Publish on GitHub Pages

This is a static site again, including guest mode. Push the source files to the existing repository and serve its root from the chosen Pages branch. No backend, hosting account, environment secrets or build output are required. Keep `.nojekyll`.

Use `npm exec --package=esbuild@0.28.2 -- node scripts/build-static.mjs` to create the optimized `dist/` directory. Serve that folder as a static site. The app bundle loads the vinyl matcher on demand. The original source also works directly with `stock/v2/` and `assets/`. The gzip exports in `stock/` are build inputs and can stay off the web server. Relative paths work under `/crate-swipe/`. See [guest deployment notes](docs/guest-deployment.md).

The throwaway token in `config.js` is intentionally public with the owner's approval. Anyone can extract and use it; it is not a restricted or private credential. Personal tokens entered by visitors remain browser-local and are never copied into this file. Do not upload `.env` files, `node_modules`, `.browsers` or test output.

See [guest verification](docs/guest-verification.md) and [implementation notes](docs/implementation-notes.md) for validation scope and remaining live-device checks.

## Design and credits

Inter is used throughout as agreed; the design's Aeonik headings are intentionally substituted. SVGs are local exports from the supplied Figma file. The artwork under `tests/` is the supplied reference image for visual testing; production artwork comes from Discogs.

Inter is bundled under its SIL Open Font License, included in `assets/fonts/OFL.txt`. No project-wide license has been added to the upstream repository.
