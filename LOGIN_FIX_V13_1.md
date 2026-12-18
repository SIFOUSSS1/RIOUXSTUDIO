# RIOUX DEVELOPER V13.1 — Login configuration fix

- The server now loads a local `.env` file automatically without requiring an external package.
- Existing hosting/process environment variables take precedence over `.env` values.
- `ADMIN_USERNAME` is trimmed to avoid accidental leading/trailing spaces.
- No default admin password was added; set your own strong password.

## Local setup
1. Copy `.env.example` to `.env` in the project root (same folder as `server.js`).
2. Set `ADMIN_PASSWORD` in `.env` to a private strong password.
3. Restart with `npm start`.
4. Sign in using the configured `ADMIN_USERNAME` and exact `ADMIN_PASSWORD`.

Never upload or share `.env`.
