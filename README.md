# Brain set

A five-minute brain workout, once a day, run like Work it: short timed rounds that adapt to you. Everyone gets the same puzzles each day, so you can challenge friends with a link and compare scores. Same look and setup as Habito, Work it and Pomo: black and white, no account, works offline.

## Use it

```sh
npm start          # http://localhost:8080
npm test           # engine tests
```

No dependencies and no build step. To put it on your iPhone, host the folder on any static host (GitHub Pages works: Settings → Pages → deploy from this branch), open it in Safari, then Share → Add to Home Screen. It runs full-screen and offline. Data stays on the device; use ⋯ → Export backup to keep a copy.

## The daily set

| # | Round | Skill | Time |
|---|---|---|---|
| 1 | **Study** | Memory | 0:15 |
| 2 | **Quick math** (warm-up) | Arithmetic | 0:45 |
| 3–5 | Three of the five skills below, rotating by day | | 1:00 each |
| 6 | **Recall** | Memory | 0:30 |

About 5 minutes with the intro cards. Every skill comes up 3 days in 5.

| Skill round | What you do | Gets harder by |
|---|---|---|
| **Grid** (working memory) | Squares light up, then you tap them | More squares, bigger board |
| **Arrows** (focus) | Tap the way the middle arrow points | From level 4, hollow arrows mean the opposite way; more arrows; random flankers |
| **Sequence** (logic) | Pick the next number | +k → ×k → alternating steps → squares → Fibonacci-like → two sequences interleaved |
| **Odd one** (visual speed) | Tap the one character that differs | Look-alikes (b/d, 6/9, 5/S) on a bigger grid |
| **Turn** (spatial) | Which option is the shape, turned? | From level 3 the wrong ones are mirror images; bigger shapes |

**Study** shows 6 words. **Recall** asks you to pick them from 12 at the end, after the other rounds have done their best to push them out of your head.

## Why it's built this way

| Rule | Why |
|---|---|
| **Same puzzles for everyone each day.** The date is the seed for every puzzle. | Friends can compare scores fairly with no server and no accounts. |
| **Each round adapts.** Everyone starts at level 2. Right answers in a row move you up a level; a miss moves you down one. Points = level × the round's weight. | It stays hard enough to be work, and better players score more because they reach higher levels, not because they got easier puzzles. |
| **A puzzle comes from (date, round, puzzle number, level).** | Two players who answer the same way see exactly the same puzzles. |
| **Your score counts once a day.** Ending early keeps what you finished. | A daily score you can't reroll is worth comparing. |
| **Rounds rotate.** | Variety and novelty matter more than grinding one game. |
| **Streak and shields, like Habito.** Every 7 days played earns a shield (up to 3); a shield covers a missed day. | One missed day shouldn't wipe out a month. |
| **Practice any skill**, starting just below your usual level. | Practice doesn't count toward the streak or duels, so it can't be used to rehearse the daily set. |

An honest note: research shows brain games mostly make you better at the games themselves. Broader benefits come more from steady challenge, variety and learning new things. Brain set is built as a daily workout around those, not as an IQ test.

## Duels

After your set, **Challenge a friend** shares a message with your score and a link:

```
Brain set · Thu, Nov 26
742 points · 9-day streak

■■□□□ Quick math · level 4 · 90
■■■□□ Grid · level 5 · 240
...
Recall 5 of 6 · 100

Your turn: https://…/#duel=eyJ2Ijo…
```

The link carries the date, your name and your score (nothing else). Your friend opens it, gets a banner on Today, and plays the same set; for an earlier day it counts as a duel, not as their daily. Their **Send your score back** link shows both scores on your phone. Live head-to-head would need a server, so duels are taken in turns.

## How it works

- `engine.js` is pure logic with tests: a seeded random generator (FNV-1a hash + mulberry32), the plan for a seed, the six puzzle generators, the level staircase and scoring, streaks and shields, skill levels, duel links (base64url JSON) and checking saved data.
- `app.js` handles the UI and saves to `localStorage` (`brainset:v1`). A 50 ms wall-clock loop runs the intro cards, the round timer and the short pause after each answer, so pausing stops everything at once. Leaving the app pauses; a reload resumes at the start of the round you were on. Game buttons answer on touch-down for speed; keyboard works too (← →, 1–4, Esc).
- `sw.js` caches the app for offline use.
- `PUZZLES` in `engine.js` is the puzzle version. Bump it only when a generator changes, because old duel links would then make different puzzles.

Releases: bump `VERSION` in `engine.js`, `version` in `package.json`, `CACHE` in `sw.js` and add a line to `CHANGELOG.md`. A test checks they agree.
