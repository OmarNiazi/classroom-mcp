# Decisions

Why things are the way they are. ADR-001 to ADR-010 were about the version that ran on the student's computer. They are in this file's git history.

- **Hosted, one address (ADR-011, replaces ADR-001, 007, 008 and 010):** The local version needed an installer, a config file for each app, and restarts. AI apps now accept a remote MCP server by address, so that is the only way in.
- **Cloudflare Worker in TypeScript (ADR-012):** The OAuth and MCP libraries for Workers are TypeScript only. The server keeps no state between requests, so it needs no sessions or database.
- **Google's tokens live inside the app's grant (ADR-013, replaces ADR-009):** The OAuth library encrypts them with a key derived from the app's own token. Our token expires a minute before Google's, so renewing one renews the other and tool calls never deal with expiry. If Google says access was removed, the grant is deleted and the app asks the student to sign in again.
- **Partial permission is retried and never revoked (ADR-014):** Google may treat revoking one token as removing the app from the whole account, which would disconnect the student's other AI apps.
- **Names in, short text out (ADR-015, replaces ADR-004):** Tools take course names and titles, and cover every course in one call. They return plain text with no output schema, because the MCP spec asks servers that return structured data to send it as text too. When something is left out, the answer says so.
- **At most 20 courses per call (ADR-016):** Cloudflare's free plan allows 50 outgoing requests per call and coursework needs two per course.
- **Time zone from the student's browser (ADR-017):** The server runs in UTC and MCP has no time zone field, so the sign-in page records it.
- **Failures are text the assistant can act on (ADR-006, kept):** Each message says what to do next. One unreadable course is mentioned and does not hide the others.
- **Lists stay light (ADR-018):** The free plan allows 10 ms of processing per request, and the first live test used up to 78 ms. Lists now leave out instructions and attachments, and each call shares one date formatter. That cut the work about fifteenfold for announcements.
- **Sections are read from titles (ADR-019):** Many classes are shared by several sections, and Classroom does not say which one an item is for. Teachers put it in the title, so `list_work` takes a section letter and hides titles that name only other sections. It errs towards showing too much.
- **"Past due, not turned in", never "overdue" (ADR-020):** Classroom reports only the student's own account, so group work handed in by a teammate looks missing. The list says what is known and why it may be wrong.
- **Its own domain (ADR-021):** Google only shows an app's name and logo if the app owns its domain, and a `workers.dev` address can't be proven to be ours. The server moved to classroom-mcp.dev, and the old address redirects there.
