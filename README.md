# Greenhaven Studios shop app

The shop's own web app. People sign in with Google.

**Owner** sees everything:
- **Quotes**: build a quote line by line (labor, material, sent-out work). Track it as draft, sent, won or lost. A won quote becomes a project, and its labor and sent-out lines become tasks.
- **Projects**: tasks (done in the shop or sent out to another shop), time, parts, photos, and what the job has really cost next to its price.
- **Bills**: bills from suppliers. Each line can go to a project (or shop stock) or pay for a sent-out task. Add a picture of the bill.
- **Suppliers**: who you buy from and who you send work to, each part and its price, price history, and a "Compare prices" search.
- **Team**: who can sign in, owner or worker, and what an hour of their time costs.

**Workers** see Time and Projects only, with no money:
- Start and stop a timer on a project and task, or add time afterwards.
- Add parts taken from shop stock, and photos (measurements, sketches, reference) from a phone camera.

## How the cost of a project is worked out
- **Labor**: hours logged × each person's cost per hour.
- **Parts**: bill lines for that project + parts taken from stock.
- **Sent out**: the outside shop's bill for that task, or the expected cost until the bill comes in.

## Built with
Cloudflare Workers (the app), D1 (the database), R2 (photos), React (the screens). Setup: [docs/SETUP.md](docs/SETUP.md).

## AI connector
Claude, Meta's Muse and other AI apps can connect (MCP server at `/mcp`, REST at `/v1`, OAuth sign-in). See [CONNECTOR.md](CONNECTOR.md).

## Working on it
```
npm install
cp .dev.vars.example .dev.vars
npx vite build
bash test/start.sh     # starts the app at http://127.0.0.1:8787 with a fake Google sign-in
node test/e2e.mjs      # end-to-end tests
```
Locally you can also skip Google: http://127.0.0.1:8787/auth/dev?email=owner@example.com
