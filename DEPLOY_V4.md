# CumBear v4 Deployment Guide (Shorts-Only Liquid Glass Edition)

This guide explains how to cleanly replace the old v3 frontend and backend with v4 while keeping your existing database, Redis, domain, and ad accounts intact.

## 1. Keep These Existing Services Untouched
- **MongoDB Atlas** (`MONGO_URI`, `DB_NAME`) — all 50k+ videos stay untouched.
- **Upstash Redis** (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) — reused for the new 10→100 shared batch cache.
- **Environment variables on Vercel** — keep all existing values.
- **Domain & Support Worker** (`cumbear.in`, `support.cumbear.in`) — no changes needed.

## 2. Update Backend (`cumbear-backend-v4.zip` → Vercel)
1. Back up your old `cumbear-backend` folder (or create a git branch `backup-v3`).
2. Delete the old code files inside your `cumbear-backend` repo (**keep** `.env` if local and keep `.git`).
3. Extract `cumbear-backend-v4.zip` into the repo root so `server.js`, `config.js`, `routes/`, `services/`, and `vercel.json` are in place.
4. Push to GitHub (Vercel auto-redeploys):
   ```bash
   git add -A
   git commit -m "v4: shared 10-to-100 shorts batch cache (30m TTL)"
   git push origin main
   ```
5. Verify in browser:
   - `https://cumbear-backend.vercel.app/api/health` → `200 OK`
   - `https://cumbear-backend.vercel.app/api/videos/batch?batch=0&seed=test1` → returns 10 videos + `meta.poolSize: 10`

*Note: Legacy `/api/videos` and `/api/videos/:id` continue to work unchanged.*

## 3. Replace Frontend (`cumbear-frontend-v4.zip` → Cloudflare Workers)
1. Back up your old `cumbear-frontend` folder (or create a git branch `backup-v3`).
2. Delete the old files inside `cumbear-frontend/public/` (**keep** `.git`).
3. Extract `cumbear-frontend-v4.zip` into the repo root (so `wrangler.toml` and `public/` match).
4. Deploy:
   - **Via GitHub auto-deploy**:
     ```bash
     git add -A
     git commit -m "v4: Shorts-only liquid glass UI + crypto tip + 20/50/30 preload"
     git push origin main
     ```
   - **Or direct via Wrangler (Termux / PC)**:
     ```bash
     npx wrangler deploy
     ```
5. Open `https://cumbear.in` in incognito / hard-refresh (`Ctrl+Shift+R`) to confirm you see the new Shorts-only liquid glass UI immediately.
