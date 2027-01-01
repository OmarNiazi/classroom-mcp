# classroom-mcp

This lets an AI app read your Google Classroom, so you can ask what's due instead of opening every class. It works with Claude, ChatGPT, Cursor, VS Code, Codex, Gemini CLI and anything else that supports MCP.

It is read-only. It can't submit, post or change anything.

## Use it

Add this address to your app as a remote MCP server (some apps call it a custom connector), then sign in with Google:

```
https://classroom-mcp.omarniazi.workers.dev/mcp
```

There is nothing to install. The [home page](https://classroom-mcp.omarniazi.workers.dev) has steps for each app.

Then ask something like "What do I still have to hand in this week?"

## What the assistant gets

| Tool | What it does |
| --- | --- |
| `list_work` | Coursework from every class with due date, status and grade. Shows what is still to do unless asked otherwise, and can leave out other sections' work. |
| `read_work` | Full instructions, points, attachments and links for one item. |
| `list_announcements` | What teachers posted, newest first. |
| `list_courses` | Names of your active classes. |

Everything an MCP server returns takes up space in the conversation, so I kept the answers short. Classes and assignments are found by name, which means no IDs. Links and long instructions only appear when the assistant opens an item.

On a made-up semester of 12 classes, answering "What's due?" took my first version 13 tool calls and about 14,000 characters. This one needs one call and about 1,500.

## How it works

It is a small Cloudflare Worker with no database. Your app holds the key to your sign-in, so the server can only read your Classroom while your app is asking it something. Nothing from your classes is stored. The [privacy page](public/privacy.html) lists exactly what is.

| File | What is in it |
| --- | --- |
| [`src/worker.ts`](src/worker.ts) | Entry point and sign-in settings |
| [`src/sign-in.ts`](src/sign-in.ts) | The steps from an app to Google and back |
| [`src/google.ts`](src/google.ts) | Google's sign-in endpoints |
| [`src/pages.ts`](src/pages.ts) | The pages you see while connecting |
| [`src/mcp.ts`](src/mcp.ts) | The tools and their descriptions |
| [`src/coursework.ts`](src/coursework.ts), [`src/announcements.ts`](src/announcements.ts) | What the tools answer |
| [`src/sections.ts`](src/sections.ts) | Telling which section a title is for |
| [`src/courses.ts`](src/courses.ts) | Finding classes by name, and reading several at once |
| [`src/classroom.ts`](src/classroom.ts) | The Google Classroom API |
| [`src/dates.ts`](src/dates.ts) | Due dates in your time zone |

## Run your own

You need Node 24, a Cloudflare account and a Google Cloud project with the Classroom API turned on.

1. In Google Cloud, create an OAuth client of type **Web application**. Add `https://YOUR-ADDRESS/google/callback` as a redirect URI, and `http://localhost:8787/google/callback` if you want to run it locally.
2. Put your address in `PUBLIC_URL` in [`wrangler.jsonc`](wrangler.jsonc).
3. Store the client's ID and secret, then deploy:

```sh
npm install
npx wrangler login
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npm run deploy
```

To run it on your computer, copy `.dev.vars.example` to `.dev.vars`, fill it in and use `npm run dev`. `npm test` runs the tests, which use a made-up Google and need no accounts.

## What isn't good yet

- Google's sign-in page shows the server's address instead of the name classroom-mcp. Changing that needs a domain of my own.
- Some schools block apps like this. Only their IT admin can allow it.
- It checks your 20 newest active classes in one go. You can still ask about an older one by name.
- It can't tell when a teammate has handed in your group's work, because Google only shows your own account. Those items say "past due, not turned in".
- It lists attachments with links but can't open them, because that needs access to your Google Drive.

The first version ran on your own computer. It is still [on PyPI](https://pypi.org/project/classroom-mcp/) as 0.2.1, and its code is in this repository's history.

[MIT license](LICENSE). Notes on the bigger decisions are in [docs/DECISIONS.md](docs/DECISIONS.md).
