# Putting the app live

About 30 minutes, once. You need a Cloudflare account (free plan is fine) and a Google account.

## 1. Cloudflare
1. Sign in at dash.cloudflare.com. Copy your **Account ID** (right side of the Workers & Pages page).
2. Turn on R2 (photo storage): R2 > Get started. The free tier covers 10 GB.
3. Make an API token: My Profile > API Tokens > Create Token > "Edit Cloudflare Workers" template. Add **D1: Edit** and **Workers R2 Storage: Edit**. Copy the token.
4. In GitHub, open this project > Settings > Secrets and variables > Actions, and add:
   - `CLOUDFLARE_API_TOKEN` = the token
   - `CLOUDFLARE_ACCOUNT_ID` = the account ID
5. Push to `main` (or Actions > Test and deploy > Run workflow). The first run makes the database and photo storage and puts the app live at `https://greenhaven-shop.<your-subdomain>.workers.dev`.

## 1b. Your own address (app.greenhavenstudios.com)
1. In Cloudflare: Add a domain > `greenhavenstudios.com` > Free plan. Cloudflare shows two **nameservers**.
2. Where you bought the domain, replace its nameservers with those two. This can take up to a day to switch over.
3. When Cloudflare says the domain is active: Workers & Pages > greenhaven-shop > Settings > Domains & Routes > Add > Custom domain > `app.greenhavenstudios.com`.
4. The main `greenhavenstudios.com` stays free for a public website later.
5. Visits to the old `workers.dev` address are sent to `CANONICAL_HOST` (set in `wrangler.jsonc`). Clear it to turn that off.

## 2. Google sign-in
1. Go to console.cloud.google.com, make a project called "Greenhaven Shop".
2. APIs & Services > OAuth consent screen: User type **External**, app name "Greenhaven Studios", your email. Publish the app (no Google review is needed for name and email only).
3. APIs & Services > Credentials > Create credentials > OAuth client ID > **Web application**.
   - Authorized redirect URI: `https://app.greenhavenstudios.com/auth/google/callback` (add the workers.dev one too if you use it before the domain is ready)
4. Copy the **Client ID** and **Client secret**.

## 3. Secrets in Cloudflare
Workers & Pages > greenhaven-shop > Settings > Variables and Secrets. Add these as **Secret**:
- `SESSION_SECRET`: any long random text (40+ characters)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: from step 2

Owners are listed in `ADMIN_EMAILS` in `wrangler.jsonc`: they become owners on their first sign-in.

## 4. First sign-in
Open the app, sign in with Google, go to **Team** and add your workers' Google emails and their cost per hour.

## Connect an AI (Claude, Muse...)

Owners can let an AI assistant work in the app for them. **CONNECTOR.md** has the full details to hand to an AI app.

1. In the app, open **Team** and copy the address under **AI connections** (it ends in `/mcp`).
2. In the AI app (for Claude: **Settings → Connectors → Add custom connector**), add a connector with that address.
3. Press **Connect**. Sign in with Google if asked, then press **Allow**. Untick **Let it add and change things** to let it only look.

It can't delete anything or change the team. Turn a connection off any time under **Team → AI connections**.
If the app's address changes (for example to app.greenhavenstudios.com), remove the connector in the AI app and add it again with the new address.
Nothing to set up in Cloudflare: the connector has no secrets of its own (only hashes of its tokens are kept in the database).
