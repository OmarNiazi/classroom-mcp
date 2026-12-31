# Security

Report vulnerabilities privately via GitHub's **Security -> Report a vulnerability** tab on <https://github.com/OmarNiazi/classroom-mcp> (do not open public issues), especially token leaks, OAuth hijack, or cross-account exposure.

## Intentional Design
- `src/classroom_mcp/client_config.json` holds a Desktop OAuth client secret that is public by design (Google treats Desktop client secrets as non-confidential; user data is protected by each user's token).
- Browser sign-in opens a transient loopback-only (`127.0.0.1`, random port) listener using PKCE and `state`, closing after completion or 5 minutes.
- Saved tokens live in the user config dir (`0600` on macOS/Linux).
