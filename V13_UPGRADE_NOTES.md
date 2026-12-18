# RIOUX DEVELOPER V13 — INSANE EDITION

## Kept from V12
- Main marketing website and all existing sections.
- Client registration/login, client dashboard, orders, invoices and manual payment notices.
- Admin control center, orders, tickets, portfolio, pricing, settings, reports and backup export.
- Public order tracking and support tickets.
- 3D Playground and the separate four-model 3D Showcase.
- Existing RIOUX logo and original assets.

## Added / improved in V13
- PWA manifest with correctly sized 192px and 512px app icons.
- Service worker with network-first caching for public pages and static assets; API calls are never cached.
- Persistent local assistant chat history (browser-local only), clear-chat action, status label, typing state and better error handling.
- Public `/api/public/status` endpoint reports version, feature availability and whether an AI API key is configured; it never exposes the key.
- Rate limiting for client registration and public order submissions.
- Removed duplicate scroll-progress and canvas elements from the homepage.
- Improved glass, hover, focus, toast and motion-reduction styling.
- Root-level `package.json` in the delivered archive so `npm start` works directly after extraction.

## Important operational notes
- A real generative AI model still requires `AI_API_KEY` on the server. Without it, the assistant intentionally falls back to built-in site help. This is not represented as ChatGPT-level AI when no provider is configured.
- Payments remain manual transfer notices; no card processor or automatic payment gateway was added.
- Use a persistent `DATA_DIR` on hosting. Session tokens are in-memory and users may need to sign in again after a server restart.
- Use HTTPS and set a strong `ADMIN_PASSWORD` before public deployment.
- PWA offline support is for public pages/assets only; all authenticated and API actions require a live connection.
