# Dotex

A private web workspace for chatting with an agent, organizing requests, and reading the results in one place. Dotex keeps projects and chats separate; each chat has its own history and context note. Pin or drag chats and projects, and use the work log to record progress with the actual answer and source links.

## Set up with your Dot

Paste this into your Dot chat:

```text
Use https://github.com/Riyoway/Dotex to set up my own private Dotex in your Dot cloud workspace. Publish it as a ChatGPT Site that only I can access. Adapt the queue to private persistent storage and use this Dot to check requests and write replies back to the same web chat. Verify one test request and reply, then give me the Site link. Don’t use my PC or start a separate Work/Codex task. If private hosting, storage, or scheduling isn’t available, tell me what’s missing.
```

This asks your Dot to adapt and deploy the source using its own available tools. It is not a one-click installer and does not sync existing chats. The instructions below are for the separate standalone version.

## Run locally

Install Node.js 24 or later, then run from the repository root:

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4317>. The app binds to loopback only and starts with an empty SQLite database at `.dotex/desk.sqlite`. Set `DOTEX_PORT` or `DOTEX_DB` to override these defaults. The local app is single-owner by design: do not put it behind a public proxy or expose it to a network. Other users and processes on your computer are not isolated by an account login. Stop the server before taking a file-level backup of your data directory.

## Give an agent access

Dotex is a workspace and queue, not a model or a ChatGPT account integration. It does not read or sync existing ChatGPT conversations. The optional model and effort selections are preferences for your runner to honor only if supported. No agent is running until you connect one.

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

For multiline Markdown, pipe the result to `finish` on stdin. The browser refreshes receipts automatically. The same workflow works manually or from an agent or scheduled job with shell access on this computer; a cloud agent cannot reach your computer’s loopback address. See [Runner guide](docs/runner.md) for queue behavior, context scoping, and work-log entries.

## Verify

```sh
npm test
npm run test:local
```

## License

MIT. Retained third-party notices for [shadcn/ui](public/shadcn-license.txt) and [OpenMotion](public/open-motion-license.txt). Dotex is an independent project and is not affiliated with OpenAI.
