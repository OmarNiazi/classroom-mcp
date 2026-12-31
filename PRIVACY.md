# Privacy Policy

_Last updated: 2026-10-03_

`classroom-mcp` is open-source software that runs entirely on your own computer with no project-run servers, analytics, telemetry, or logs.

## Data Accessed (Read-Only)
- `classroom.courses.readonly` — your enrolled classes and assignments.
- `classroom.announcements.readonly` — teacher announcements.
- `classroom.student-submissions.me.readonly` — your own submission status and grades (never classmates').

## Storage & Limited Use
- Your OAuth token is stored only in your local user config directory and is never sent to the authors or third parties.
- Classroom data is fetched directly from Google and passed only to the AI app you connected (governed by that app's privacy policy).
- Use of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements: data is used solely to answer your requests, and is never transferred, used for advertising, or used to train AI models by this project.

## Revoking Access & Contact
Run `uvx --managed-python classroom-mcp logout` or remove access at <https://myaccount.google.com/permissions>. Questions: <https://github.com/OmarNiazi/classroom-mcp/issues>.
