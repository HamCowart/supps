# Supps: private supplement log

A web app for iPhone (add it to the Home Screen from Safari) to log supplements in a few taps and see how much of each ingredient you actually take.

**Your data stays on your phone.** There is no server and no account. Label photos are read on the phone (Tesseract OCR running in the browser); nothing is uploaded. Files leave the phone only when you share them.

## Install on iPhone

1. Open the app's address in **Safari**.
2. Tap **Share** (on iOS 26: tap **•••**, then **Share**), then **Add to Home Screen**. Keep **Open as Web App** on, then tap **Add**.
3. Open **Supps** from the Home Screen icon and add your data there. Safari and the Home Screen app keep separate data, so install first.

## What it does

- **Add a supplement** by scanning two photos (the front of the bottle for the name, brand, count and list icon, then the Supplement Facts for the ingredients, plus an optional third photo when the Supplement Facts wrap around the bottle), pasting text from iPhone Live Text, or typing it in. Amounts are checked against the label's %DV and likely misreads are flagged for review. If a photo can't be read, the app says which step failed, offers a quick reader test (Share › More › Check the label reader), and keeps your photos if you paste the label with Live Text instead. A label that doesn't fit in one photo or one Scan Text can be added in two parts ("Rest of the Supplement Facts" photo, or "Scan the rest of the label"); rows seen in both parts are kept once (`combineLabels` in core.js), and a row the two parts read with different amounts is kept once and marked to check.
- **Log in one tap:** tap a routine (Morning, Evening) to log all of it, with Undo, or its pencil to change amounts first. Or tap a name for your usual amount and use +/−. Change the time if you took them earlier.
- **Today stays short:** one card per routine, items you usually take first, the rest under "Show more". Arrange it yourself, or tuck items away. The Log button appears when you pick something.
- **Stats** in four sections (Overview, Ingredients, Products, Feel): average daily intake of every ingredient across all products, % Daily Value, days above the adult upper limit (UL), ingredient groups (vitamins, minerals, enzymes...), sorting, and a filter for your own groups (Sleep, Joints...).
- **Compare anything:** up to three supplements, ingredients, ratings, symptoms or labs on one timeline, each on its own scale. **Compare two periods:** this month and last, or before and after a date.
- **More:** symptoms (time, severity 1 to 10), lab results charted against what you took (with the range from your own report), one-change trials compared with the same length of time before, cost per day and a reorder list, text size. These show patterns, never causes or diagnoses.
- **How you feel:** quick 1 to 5 check-ins (energy, mood, sleep, digestion, pain, or your own measures) and a simple comparison of ratings on days with and without each supplement.
- **History** (calendar button on Today, or More): calendar, edit or delete entries, ingredient totals for any day.
- **Share:** PDF report for a healthcare provider, CSV spreadsheets (log, daily totals, averages, regimen, check-ins), a text summary to paste into a patient portal, and a full JSON backup with restore.
- **Reminders:** set a time per routine and add it to the iPhone's Calendar as a daily alert. The calendar file holds only the routine's name. (A web app can't schedule its own alerts without a server.) The installed app opens Safari for this, with the names and times after the `#` of the address, which is never sent.
- **Medications:** their own page, and their own blue section on Today, logged like supplements and usable in routines. They are never counted in supplement totals, and appear in reports with the strength in use at the time. Published spacing rules against your supplements are shown with their sources, and Today notes when it is too close to a logged or usual dose. It is a short list, not a full interaction check.
- **Recovery copies:** automatic copies on the phone (latest, one a day for 7 days, one before each deletion or restore). If the saved data is ever damaged or missing, the app sets the damaged file aside and offers the newest copy. Photos are not included, and a lost phone loses them, so backups still matter.
- Works offline after the first visit. Bottle counts warn you when a supplement is running low. Formula changes can apply to past logs or only from today.

Reference values: FDA Daily Values (2016 label rule) and National Academies upper limits for adults (via NIH Office of Dietary Supplements). The app compares numbers; it does not give medical advice.

## Development

No build step. The app is plain HTML, CSS and JavaScript modules in `docs/` (served by GitHub Pages).

```sh
node --test test/*.test.mjs                 # parser, Live Text layouts, camera-text repair, photo clean-up, stats, exports, PDF
(cd docs && python3 -m http.server 8080) &  # serve locally
node test/e2e-safety.mjs                    # data protection, reminders, medicines, long names
node test/e2e-pages.mjs                     # Today, Stats sections, comparisons, symptoms, labs, trials, cost
node test/e2e.mjs                           # full run in headless Chrome at iPhone size (needs Playwright)
```

- `docs/js/core.js`: label parser, units, reference values, statistics, CSV/text exports (no DOM)
- `docs/js/health.js`: ingredient groups, comparisons, symptoms, labs, trials, cost (no DOM)
- `docs/js/pages.js`: Stats, More and the screens under it; `app.js`: everything else on screen; `ui.js`: sheets, dialogs, icons, charts; `store.js`: localStorage and IndexedDB (photos, recovery copies), backup/restore
- `docs/js/prep.js`: photo clean-up before reading (no DOM): finds the white Supplement Facts panel, evens out the light, finds the printed lines between rows, straightens the rows along them (tilted and curved labels, such as tubs) and erases the lines and the panel border.
- `docs/js/ocr.js`: on-device label reading. The cleaned-up panel is read up to three times (grey, grey at 3/4 size, black and white) until a reading is clean, and the readings are combined row by row (`mergeReads` in core.js); the whole photo is read as before when no panel is found. `docs/ocr/`: tesseract.js 7.0.0 and the English model (Apache-2.0). iPhones start with the basic engine build (the SIMD builds have failed on iPhones in other apps); every engine start reads a test label, and a build that fails switches to the other one.
- `docs/js/plan.js`: calendar reminders and medicine spacing rules with their sources (no DOM)
- `docs/js/pdf.js`: dependency-free PDF report writer
- `docs/sw.js`: offline cache. When you change files, bump to the same value: `VERSION` here, `APP_VERSION` in `docs/js/core.js`, `BUILD` in `docs/js/app.js`, and every `?v=` in `docs/index.html` (its import map gives each module an address that names its version, because Safari can keep an old module in memory across reloads). An update installs only when the downloaded files say so, and the app reloads fresh if it ever meets two versions. A unit test checks they all match.
