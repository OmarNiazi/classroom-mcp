# Security

Please report problems privately through **Security > Report a vulnerability** on [GitHub](https://github.com/OmarNiazi/classroom-mcp), and don't open a public issue. Anything that lets one person see another's Classroom matters most.

## How sign-in is protected

- The server gives each app its own token and never hands out Google's. A token from anywhere else is refused.
- Google's tokens are encrypted with a key that only the connected app holds. Someone who copied the storage could not read them.
- You approve each app on our page before Google is involved. A sign-in can only be finished in the browser that started it, once, within ten minutes.
- Google access is read-only, and covers only your own work.
- Logs contain error types and status codes. They leave out names, questions and Classroom content.
