/** The pages a student sees while connecting an app. The rest of the website is in /public. */
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

/** App names and addresses are chosen by whoever made the app, so they are never trusted as HTML. */
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function consentPage(app: ConsentDescription, handle: string): string {
  const name = escape(app.clientName);
  const origin = app.clientDomain
    ? `This request comes from <strong>${escape(app.clientDomain)}</strong>.`
    : 'The app chose this name itself, and it has not been verified.';
  const destination = app.redirectIsLoopback
    ? 'Access goes to an app on this computer. Only continue if you just started connecting it.'
    : `Access goes to <strong>${escape(app.redirectHost)}</strong>.`;

  return page(
    `Connect ${name}`,
    `<h1>Connect ${name} to Google Classroom?</h1>
    <p>It will be able to read your classes, coursework, grades and announcements. It cannot submit, post or change anything.</p>
    <p class="note">${origin} ${destination}</p>
    <h2>On the next page</h2>
    <ol>
      <li>Pick the Google account you use for Classroom.</li>
      <li>If Google says it hasn't verified this app, choose <strong>Advanced</strong>, then the <strong>Go to</strong> link.</li>
      <li>Leave every box ticked.</li>
    </ol>
    <form method="post">
      <input type="hidden" name="handle" value="${escape(handle)}">
      <input type="hidden" name="timeZone">
      <button name="decision" value="allow">Continue to Google</button>
      <button name="decision" value="deny" class="quiet">Cancel</button>
    </form>
    <script>document.forms[0].timeZone.value = Intl.DateTimeFormat().resolvedOptions().timeZone</script>`,
  );
}

export function missingPermissionsPage(missing: string[], retryUrl: string): string {
  return page(
    'Tick every box',
    `<h1>One more try</h1>
    <p>These boxes were left unticked on Google's page:</p>
    <ul>${missing.map((permission) => `<li>${escape(permission)}</li>`).join('')}</ul>
    <p>Classroom can't be read without them. Access is still read-only.</p>
    <p><a class="button" href="${escape(retryUrl)}">Try again</a></p>`,
  );
}

export function problemPage(reason: string): string {
  return page(
    'Sign-in stopped',
    `<h1>Sign-in stopped</h1>
    <p>${escape(reason)}</p>
    <p>Close this tab and connect again from your AI app.</p>`,
  );
}

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body><main>${body}</main></body>
</html>`;
