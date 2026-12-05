# Working on this repository

- Commit and push every new version directly on `master` (no feature branches):
  the history is the design history.
- UI text in French; code, comments and docs in English.
- **README stays current with every commit.** Any change that adds or changes a
  feature, or changes what a screen looks like, updates in the same commit:
  - the screenshots: `bash scripts/screenshots.sh`, then look at the images in
    `docs/screenshots/`; a new screen gets a step in `tests/e2e/screenshots.mjs`
    and an image in the README;
  - the README: the functional part (« What it does ») and the technical part
    (« How it works »), the test counts;
  - `docs/architecture.md`, `ISSUES.md`, `INSTALL.md` when concerned.
- Run `bash tests/run-tests.sh` before pushing; add a behaviour test for each
  new behaviour or fixed bug.
- Never touch `.env` or `data/` (real keys and the user's data live on the Pi).
