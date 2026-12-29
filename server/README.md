# שרת המותג של Textura

שרת MCP קטן על Cloudflare Workers. הוא מחזיק לכל עסק את חומרי המותג, את המשוב של מנהלת התוכן ואת יומן העריכה. כל משתמש מתחבר עם חשבון גוגל ורואה רק את העסקים שהוזמן אליהם. הפלאגין מתחבר אליו דרך `plugins/textura/.mcp.json`, כמחבר בשם brand.

## ההתקנה הנוכחית

- **כתובת:** `https://brand-server.textura.workers.dev`. ה-MCP נמצא ב-`/mcp`, וההפניה של גוגל ב-`/callback`.
- **Cloudflare (תוכנית חינמית):** ה-Worker ‏`brand-server`, מסד הנתונים `brand-server` ואחסון ההתחברויות `brand-server-OAUTH_KV`. המזהים שלהם ב-`wrangler.jsonc`.
- **העלאה לאוויר:** דרך Workers Builds, בכל דחיפה ל-`main` של הריפו הזה, מהתיקייה `/server`, עם הפקודה `npx wrangler deploy`.
- **גוגל:** לקוח OAuth בפרויקט brand-server ב-Google Cloud. הסודות `GOOGLE_CLIENT_ID` ו-`GOOGLE_CLIENT_SECRET` שמורים רק בלוח של Cloudflare, תחת ה-Worker, ‏Settings, ‏Variables and Secrets. האפליקציה במצב Testing, ולכן רק test users יכולים להתחבר, עד 100 משתמשים.

## פעולות שוטפות

- **עסק חדש:** מנהל פלטפורמה (כתובת בטבלת `admins`) כותב ל-Claude שהוא רוצה לפתוח עסק, והסקיל setup-brand פותח אותו ומזמין את הבעלים הראשון.
- **משתמש חדש:** שני צעדים. מוסיפים את כתובת הגוגל כ-test user ב-Google Auth Platform, תחת Audience, ובעלים של העסק מזמין אותה מ-Claude. בלי הצעד הראשון גוגל חוסם את ההתחברות, ובלי השני השרת חוסם.
- **ייבוא ראשון מתיקיית מותג:** ראו `docs/brand-folders.md`.
- **שינוי בסכימה:** קובץ חדש ב-`migrations/` לא מוחל לבד בהעלאה. מחילים אותו על מסד הנתונים המרוחק (`npx wrangler d1 migrations apply brand-server --remote`, או דרך Claude עם החיבור של Cloudflare), לפני שהקוד שתלוי בו עולה.

## Development (English, for maintainers)

```
npm ci
npm test            # vitest in the Workers runtime: tools, tenancy, full Google sign-in with a mocked Google
npm run typecheck
npm run dev         # local server on http://localhost:8787 (needs a .dev.vars with the Google values and PUBLIC_URL)
```

- `src/index.ts`: `OAuthProvider` from `@cloudflare/workers-oauth-provider`. `/mcp` is the protected MCP endpoint (stateless Streamable HTTP); everything else is the auth handler.
- `src/auth.ts`: consent page, then Google sign-in (PKCE). Only a verified Google email with an invite gets a grant. DCR and CIMD are both enabled, so Claude can register either way.
- `src/tools.ts`: the MCP tools. The business is always resolved from the signed-in user's memberships, never trusted from an argument. `create_business` checks the `admins` table; `save_brand_doc` and `invite_member` need the owner role.
- `src/web.ts`: a read-only web view under `/app` (GET only). Sign-in reuses the Google client and its one redirect URI, `/callback`: a web sign-in's state starts with `web.`, so `auth.ts` hands it to the web view. The web session is its own HttpOnly cookie, stored hashed in `OAUTH_KV` for 12 hours, separate from MCP tokens. `/app` lists the account's brands; `/app/b/<id>` shows one, and a brand the account isn't a member of is a 404. Scores stay hidden until they have data (`scoresSection` is the placeholder).
- `src/db.ts`: all SQL. `migrations/`: the D1 schema.
- `scripts/build-seed.mjs`: turns a brand folder (`docs/brand-folders.md`) into SQL that adds only what is missing. After the first import the server is the source of truth.

Free-plan limits to watch: 10 ms CPU per request, 1,000 KV writes a day (sign-ins and token refreshes), 100,000 requests a day. See `docs/architecture.md`.
