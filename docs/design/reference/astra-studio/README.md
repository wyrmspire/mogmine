# Astra MogCraft Studio — reference images (staged, not committed)

Collected 2026-12-13 (CST, late evening) from Eiren for staging into the repo.
Nothing here has been committed or pushed.

## Provenance

- Author / source: Astra, MogCraft Studio prototype (dropped reference set)
- Nature: **Synthetic only.** Synthetic MES, 5-min, dated in-image 21 Apr 2026.
  Footer on every image: "Private teaching example · Synthetic only ·
  Mech 38f1162 / Mine a07747d · UNTESTED". Lesson JSON: `visibility: private`,
  `grade: UNTESTED`, id `studio-short-0-2-8-2-2-plan`,
  title "Sweep & reclaim / short".
- Source machine: Eiren (wyrms), over SSH/SCP via Tailscale proxy
- Source root:
  `C:\Users\wyrms\Documents\Codex\2026-12-13\files-pasted-by-the-user-you\`
  - `outputs\MogCraft-Lesson.png` / `.svg` / `.json` (2026-12-13 21:19)
  - `work\studio\browser-checks\studio-long-2-5-10-2-2-plan.png` (21:18)
  - `work\studio\browser-checks\studio-short-0-2-8-2-2-plan.png` (21:19)
  - `work\studio\result.png` (21:20)
  - `work\studio\sample.png` (21:19)

Only two browser-check PNGs exist on Eiren (long + short); both are included.
`MogCraft-Lesson.json` and `sample.png` are included as provenance extras
beyond the minimum curated set (Lesson png+svg, browser-checks, result).

## Files

| File | Bytes | Dimensions | SHA-256 |
|---|---:|---|---|
| MogCraft-Lesson.png | 403131 | 2160×1948 | `9041c44575278d9c011da9f7e0fca6e17719dad4279a0cb2d8db691f7c667afc` |
| MogCraft-Lesson.svg | 24154 | 1080×974 viewBox | `3fe6d1c82fcc45ca84634ced7f38a2abe8ab0f401eefc707ce28f5d961c05c91` |
| MogCraft-Lesson.json | 41501 | — | `59e75e195f6e6ee10385bc11353f370c1399fc9186ea0e5b39090989e6b08df6` |
| studio-long-2-5-10-2-2-plan.png | 355264 | 2160×1692 | `e2953e2c615ba2d6fa1d80d512f3c26dbe281dd83e68ad66f4603f7db67d5d09` |
| studio-short-0-2-8-2-2-plan.png | 403131 | 2160×1948 | `9041c44575278d9c011da9f7e0fca6e17719dad4279a0cb2d8db691f7c667afc` |
| result.png | 167137 | 756×682 | `c3587358dec1262c470eba322489269a4332c0896d03f95503233cd954ff300c` |
| sample.png | 131667 | 1080×974 | `cac2a3750aef4d27c410c57b7b12ba889e53d5b618f596f9fcd69afff39f51ff` |

## Duplicates (verified by hash / viewing)

- `studio-short-0-2-8-2-2-plan.png` is **byte-identical** to
  `MogCraft-Lesson.png` (same SHA-256). Keep one in the repo.
- `sample.png` (1080×974, 1×) and `result.png` (756×682) are the same
  "Sweep & reclaim / short" lesson at smaller render sizes — no new content.
- The only distinct second image is the long variant:
  `studio-long-2-5-10-2-2-plan.png` ("Sweep & reclaim / long").

Suggested minimal repo set: `MogCraft-Lesson.png`, `MogCraft-Lesson.svg`,
`MogCraft-Lesson.json`, `studio-long-2-5-10-2-2-plan.png`, this README.

## Visual language (from viewing Lesson + long + result + sample)

- Dark navy ground (`#101622` in the SVG), amber eyebrow
  "MOGCRAFT / STUDIO • SYNTHETIC MES / 5 MIN / 21 APR 2026",
  "DECISION / HIDDEN" top-right, large white title
  ("Sweep & reclaim / short|long"), decision time + PDH→PDL (or PDL→PDH)
  top-right under it. Reads as a trade at a glance.
- Candles teal-green / coral-red, no outline, on faint grid; muted
  volume bars below in matching dark teal/maroon; time axis 08:30–11:00,
  price axis right with mono numerals.
- Prior level as hairline dashed blue line with a small left pill
  (`PDH 6000.00` / `PDL 5990.00`) at origin — label left, not right-edge.
- Decision moment: amber dashed vertical + "11:05 CT · decision",
  future side blanked with "HIDDEN" (answer-before-reveal honesty).
- Right-edge pills only for the plan geometry: `STOP 6002.00` (red wash
  above REF), `REF 5999.00`, `PDL 5990.00` (teal wash below) — i.e. a
  position-box-style risk/target wash extending into the hidden future,
  behind/above the blanked area, candles on top.
- Lettered anchors A/B/C in circles pinned to the exact wick/swing/
  extreme with a hairline stem and dot on the candle; chosen anchor
  amber-filled, others grey outline. Below-chart three columns repeat
  A Sweep wick / B Confirmed swing / C Session extreme with
  price, event time, **known-at time**, stop and risk in points —
  causal honesty is printed, not implied.
- One-line dial readout: "Reclaim 1.00 pt / Min 0.50 pt / Cap 2.00 pt /
  Buffer 2 ticks / PASS", then an amber diff line vs default
  ("vs. default A / Same decision · passes · same stop"; long variant:
  "Decision +5 min · passes · stop -5.25") — behavioral diff as a
  first-class line.
- Short lesson adds the six-chip pipeline Find → Measure → Place
  (amber-highlighted) → Filter → Replay → Explain, each chip carrying
  its value (PDH 6000.00 / 1.00 pt / A 6002.00 / Pass / Hidden /
  Retained); long variant instead ends with the teaching question
  "Which anchor would invalidate your premise? …".
- Closing plain sentence states the arithmetic
  ("6001.50 + 0.50 = 6002.00. The opposite prior level stays fixed.").
- Type: Segoe UI/Arial sans (per SVG), mono for prices; generous
  whitespace, hairline section rules, almost no other text.
  Aligns with Chris's chart grammar (opaque flat washes, hairline
  dashed levels, tiny left labels, candles atop fills) except the
  right-edge STOP/REF/PDL pills, which are large and loud by design
  as the plan readout.
