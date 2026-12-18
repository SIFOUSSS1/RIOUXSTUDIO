# RIOUX DEVELOPER V14.1 — Test Report

**Result: PASS — automated checks completed locally.**

| Test | Result |
|---|---|
| `node --check server.js` | PASS |
| Inline JavaScript: index.html | PASS |
| Inline JavaScript: showcase.html | PASS |
| Inline JavaScript: admin.html | PASS |
| Server startup and public status API | PASS |
| Public pages and logo asset HTTP delivery | PASS |
| Admin API rejects unauthenticated access | PASS |
| Admin login and authenticated data access | PASS |
| Client registration and session | PASS |
| Legacy JSON to SQLite migration | PASS |
| Legacy order status normalization | PASS |
| Legacy data retained after migration | PASS |
| Admin session remains valid after process restart | PASS |
| PWA manifest and branding asset references | PASS |
| Project create endpoint | PASS |
| ZIP integrity | PASS |

SQLite uses Node.js built-in `node:sqlite`; no third-party npm dependencies are required. Tests use temporary test data and credentials, not production data.

**Not externally verified:** real AI-provider connectivity (requires a valid API key), production hosting persistence, email delivery, payment gateway processing, and browser-based visual QA across physical devices. These are not claimed as tested.
