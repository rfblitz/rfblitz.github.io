# RF Blitz

Quick RF math practice for design reviews and meetings: dBm to watts, voltage swing in 50 Ω, gain chains, noise floor, noise figure, IP3, PA efficiency, EVM, return loss, phase noise, reactance, RC bandwidth and array EIRP.

- **Blitz:** 60 seconds. The clock stops while you read the shortcut for a missed answer.
- **Practice:** no timer.
- Missed questions come back a few questions later, and topics you miss or answer slowly come up more often.
- **Levels:** right answers earn points, points unlock harder topics, and a daily goal builds a streak. Weekends never break it.
- Close answers count: within 0.5 dB or 10% for most questions. The game shows the limit under each one.

Progress is saved in your browser only, and you can save it to a backup file and restore it on any device. There are no accounts and no tracking. After the first visit it also works offline.

## Files

No build step: open `index.html`, or serve the folder.

| File | What it holds |
|---|---|
| `questions.js` | Topics, question generators, shortcuts and grading |
| `progress.js` | Levels, daily streak, topic mastery and backup files |
| `app.js` | Screens, timer and saved progress |
| `style.css` | Layout and colours |
| `sw.js` | Offline copy |
| `tests/` | Recomputes every answer from first principles, and checks the level rules |

Run the tests with `node tests/questions.test.js` and `node tests/progress.test.js`.

To add a topic, add an entry to `TOPICS` and a generator with the same id to `GEN` in `questions.js`, add its formula to `TRUTH` in the question tests, and list the id under a level in `LEVELS` in `progress.js`.
