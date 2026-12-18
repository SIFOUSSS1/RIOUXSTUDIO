# RIOUX V13 Test Report

## Static checks
- `node --check server.js` passed.
- Inline JavaScript syntax parsing passed for `index.html`, `admin.html`, and `showcase.html`.
- Verified unique homepage IDs for scroll progress, canvas, assistant panel/messages and V13 toast.
- PWA manifest JSON parsed and app icons generated at exact 192x192 and 512x512 sizes.

## Local HTTP checks
- `/api/public/status` returns HTTP 200 and reports version 13.0.0.
- `/` returns HTTP 200.
- `/showcase.html` returns HTTP 200.
- `/manifest.webmanifest` returns HTTP 200 with manifest content type.
- `/sw.js` returns HTTP 200.
- `/server.js` remains blocked with HTTP 404.
- `/api/assistant/chat` returns a valid built-in site-help response when no AI key is configured.

## Known limits
- AI provider integration requires a valid operator-supplied API key and model access; no key is bundled.
- Browser-based visual QA on physical desktop/tablet/mobile devices remains recommended.
- Payment workflow is manual; no payment gateway, mail delivery provider, or Discord integration is configured in this project.
