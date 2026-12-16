# Putting the app live

About 30 minutes, once. You need a Cloudflare account (free plan is fine) and a Google account.

## 1. Cloudflare
1. Sign in at dash.cloudflare.com. Copy your **Account ID** (right side of the Workers & Pages page).
2. Turn on R2 (photo storage): R2 > Get started. The free tier covers 10 GB.
3. Make an API token: My Profile > API Tokens > Create Token > "Edit Cloudflare Workers" template. Add **D1: Edit** and **Workers R2 Storage: Edit**. Copy the token.
4. In GitHub, open this project > Settings > Secrets and variables > Actions, and add:
   - `CLOUDFLARE_API_TOKEN` = the token
   - `CLOUDFLARE_ACCOUNT_ID` = the account ID
5. Push to `main` (or Actions > Test and deploy > Run workflow). The first run makes the database and photo storage and puts the app live at `https://greenhaven-shop.<your-subdomain>.workers.dev`. You can add your own web address later under the Worker's Settings > Domains.

## 2. Google sign-in
1. Go to console.cloud.google.com, make a project called "Greenhaven Shop".
2. APIs & Services > OAuth consent screen: User type **External**, app name "Greenhaven Studios", your email. Publish the app (no Google review is needed for name and email only).
3. APIs & Services > Credentials > Create credentials > OAuth client ID > **Web application**.
   - Authorized redirect URI: `https://<your app address>/auth/google/callback`
4. Copy the **Client ID** and **Client secret**.

## 3. Secrets in Cloudflare
Workers & Pages > greenhaven-shop > Settings > Variables and Secrets. Add these as **Secret**:
- `SESSION_SECRET`: any long random text (40+ characters)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: from step 2
- `ADMIN_EMAILS`: your Google email (comma-separated for more than one). These people become owners on their first sign-in.

## 4. First sign-in
Open the app, sign in with Google, go to **Team** and add your workers' Google emails and their cost per hour.
