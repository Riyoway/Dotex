<p align="center">
  <img src="./public/dotex-icon-192.png" alt="Dotex icon" width="112" height="112">
</p>
<h1 align="center">Dotex</h1>
<p align="center">A private workspace for your chats, projects, and agent tasks.</p>

Dotex keeps projects and chats separate; each chat has its own history and context note. Pin or drag chats and projects, collapse sidebar sections independently, and review milestones and results in the read-only work log.

## Set up with your Dot

Paste this into your Dot chat:

```text
Use https://github.com/Riyoway/Dotex to set up my own private Dotex in your Dot cloud workspace. Publish it as a ChatGPT Site that only I can access. Adapt the queue to private persistent storage and use this Dot to check requests and write replies back to the same web chat. Use the exact model and effort I choose when native Dot delegation is available. Check whether you can use that exact selection when you receive the request. If you can’t start it, report what you checked and what blocked it in the same web chat instead of leaving it queued indefinitely. Don’t switch models, start Work/Codex, or use an external API without my approval. Verify one test request and reply, then give me the Site link. Don’t use my PC or start a separate Work/Codex task. If private hosting, storage, or scheduling isn’t available, tell me what’s missing.
```

This asks your Dot to adapt and deploy the source using its own available tools. It is not a one-click installer and does not sync existing chats. Model and effort selections travel with each request; they do not change the model of the current Dot chat. The runner may not be able to use the selected pair for every request. The instructions below are for the separate standalone version.

## Run locally

Install Node.js 24 or later, then run from the repository root:

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4317>. The app binds to loopback only and starts with an empty SQLite database at `.dotex/desk.sqlite`. Set `DOTEX_PORT` or `DOTEX_DB` to override these defaults. The local app is single-owner by design: do not put it behind a public proxy or expose it to a network. Other users and processes on your computer are not isolated by an account login. Stop the server before taking a file-level backup of your data directory.

In a browser that supports installation, you can install Dotex from the browser’s app menu. The app is still backed by your local server and is not designed to work offline.

## Give an agent access

Dotex is a workspace and queue, not a model or a ChatGPT account integration. It does not read or sync existing ChatGPT conversations. Model and effort selections are passed to your runner, not used to switch the chat model. Configure your runner to honor non-default selections or ask before proceeding with a different model or effort. Dotex cannot verify which model an external agent uses. No agent is running until you connect one.

New chats inherit the last model and effort you selected in that browser, including Default. If you haven’t chosen anything in that browser, Dotex starts with your latest sent request’s selection. Existing chats retain the setting from their own last request.

Generate a runner token, then set `DOTEX_RUNNER_TOKEN` to the same value in the server and agent shells. Keep it out of browser code and source control. An unset token disables the runner API.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Restart the server with the token set. In the web UI, create a chat and send a request. In the runner shell:

```sh
npm run runner -- list
npm run runner -- claim REQUEST_ID
npm run runner -- context REQUEST_ID
npm run runner -- finish REQUEST_ID done "The result goes here, with useful details and source links."
```

For multiline Markdown, pipe the result to `finish` on stdin. The browser shows “Sent · Waiting for Dot” after saving the request, then shows a separate receipt only once a runner actually claims it. Receipt and answer updates appear in the web chat automatically. The same workflow works manually or from an agent or scheduled job with shell access on this computer; a cloud agent cannot reach your computer’s loopback address. See [Runner guide](docs/runner.md) for queue behavior, context scoping, and work-log entries.

## Verify

```sh
npm test
npm run test:local
```

Dotex is an independent project and is not affiliated with OpenAI.
