# Greenhaven Studios shop app: notes for Claude

- Read README.md and design.md first. Follow design.md on every screen.
- Work on a branch and open a pull request. Merging to `main` puts the app live.
- Never commit secrets or `.dev.vars`. Never run `wrangler deploy`, `wrangler secret`, or `wrangler d1 ... --remote`.
- Never edit an existing file in `migrations/`; add a new numbered one.
- Money is stored in cents. Times are stored in UTC and shown in the browser's own time.
- Workers must never see money: prices, costs, bills, quotes, suppliers' prices. Check both the API and the screen.
- Test locally: `npm install`, `cp .dev.vars.example .dev.vars`, `npx vite build`, `bash test/start.sh`, `node test/e2e.mjs`. Add tests to `test/e2e.mjs` for new features. Check screens on desktop and at 390px.
- No screen may refresh itself more often than every 30 seconds, and never while the tab is hidden.
