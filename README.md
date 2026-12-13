# B-App

Personal budgeting app. Mobile-first web app (installable to your phone's home screen) with an Azure Cosmos DB backend.

## What's where

| Path | What it is |
|---|---|
| `app/index.html` | The whole app, a single file. Open it in a browser to use it. |
| `app/manifest.webmanifest`, `app/sw.js`, `app/icons/` | Lets phones install it to the home screen and open it offline. |
| `data/` | Azure Function: a generic, reusable data API (`/api/data/{app}/{key}`) backed by Cosmos DB. Other apps can share it by using a different `{app}` name. |
| `budget-api/`, `index.html` (root) | The earlier version, left untouched. |

## Use it on your phone

1. Open **https://rohcrow.github.io/B-App/app/** on your phone.
2. Install it:
   - **iPhone (Safari):** Share button → **Add to Home Screen**.
   - **Android (Chrome):** ⋮ menu → **Install app** (or **Add to Home screen**).
3. Open **Settings** (gear icon): set your weekly savings amount, savings goal, loan and any category limits.

If that link shows a 404: in GitHub go to **Settings → Pages** and set **Source: Deploy from a branch**, **Branch: main / (root)**.

## Turn on permanent cloud storage (Azure Cosmos DB)

Until you do this, data is saved only in that phone's browser. Export a backup now and then from **Settings → Export JSON**.

1. Merging to `main` deploys the new `data` function to your existing Function App (`my-app-function`) through the existing GitHub Action.
2. In the Azure portal open **my-app-function → Settings → Environment variables** and add:
   - `APP_SECRET`: a long random password you make up (this is your access key).
   - `COSMOS_URI` and `COSMOS_KEY` are already there for the old API. The new one reuses them.
   Click **Apply**. The `appdata` container is created automatically on first use.
3. In **my-app-function → API → CORS**, add `https://rohcrow.github.io` (keep any existing entries) and save.
4. In the app, go to **Settings → Cloud sync** and enter:
   - API address: `https://my-app-function.azurewebsites.net/api`
   - Access key: the `APP_SECRET` value.
   Tap **Save & sync now**. The dot next to the gear turns green when synced.

Do step 4 on each device. Everything syncs both ways, and the newest change wins.

## Reusing the backend for another app

Call the same API with a different app name, e.g. `/api/data/recipes/settings`. Each app's data is kept in its own partition. Endpoints:

- `GET /api/data/{app}`: every record for that app
- `GET /api/data/{app}/{key}`: one record
- `PUT /api/data/{app}/{key}` with body `{ "value": ..., "updatedAt": <ms> }`
- `DELETE /api/data/{app}/{key}`

All requests need the header `x-api-key: <APP_SECRET>`.

## Turning it into a native app later

The app has no build step and keeps storage behind one `Store` object (section 3 of `app/index.html`), so it can be wrapped with [Capacitor](https://capacitorjs.com) for the App Store and Google Play using the same `app/` folder. Only the storage adapter would change.
