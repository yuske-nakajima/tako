# tako-plugin-kit

[日本語](./README.ja.md)

Types, declaration validation, the server runtime, and theme tokens for building [tako](https://github.com/yuske-nakajima/tako) plugins.

```bash
npm install @yuske-nakajima/tako-plugin-kit
```

```ts
import {
  PLUGIN_CONTRACT_VERSION,
  type PluginManifest,
} from "@yuske-nakajima/tako-plugin-kit";

const manifest: PluginManifest = {
  contract: PLUGIN_CONTRACT_VERSION,
  access: "read",
  views: [{ path: "/", title: "Sample" }],
};
```

`PluginManifest` describes the contents of `.tako-plugin/plugin.json`.
`validateManifest()` checks a declaration and returns the reasons when it is wrong. tako uses it before adding a plugin.

## Publishing a plugin

`tako plugin add <git URL>` fetches the repository, shows what the declaration asks for, and installs it after the user confirms.

- Tag releases as `1.2.0` or `v1.2.0`. tako installs and updates to the newest one, skips prereleases, and uses the default branch if there is no such tag
- If the server and every MCP server run a published package with `npx`, tako only downloads the package before the first start. Write the exact version, as in `npx -y <package>@1.2.0`. The user confirms the command again when it changes. tako runs the plugin's own package outside the plugin's directory, because `npx` would otherwise pick the local copy. It turns arguments such as `./config.json` into absolute paths and passes the plugin's directory in `CLAUDE_PLUGIN_ROOT`. Other commands run in the plugin's directory
- tako also shows the hooks, LSP servers, and monitors that Claude Code runs automatically. It refuses declarations it cannot read, such as `.mcpb` bundles
- Otherwise, if there is a `package.json`, tako runs `pnpm install --frozen-lockfile` when `pnpm-lock.yaml` exists, `npm ci` when `package-lock.json` or `npm-shrinkwrap.json` exists, and `npm install` in other cases. Then it runs the `build` script if there is one
- The build must not change what the declaration asks for

## Checking a plugin

`tako-plugin-check` starts a plugin the way tako does and checks that it keeps the rules on this page. Build the plugin first. It runs the commands in the declaration, so use it only on plugins you trust.

```bash
npx -p @yuske-nakajima/tako-plugin-kit tako-plugin-check .
```

| Check | What it looks at |
| --- | --- |
| Declarations | `.tako-plugin/plugin.json`, the name in `.claude-plugin/plugin.json`, and whether tako can read the MCP servers, hooks, LSP servers, and monitors |
| Server start | The runtime file and `/.tako/health` are ready within 10 seconds, and only you can read the file |
| Requests | Calls to `/.tako/health` without the right token are refused, and the server listens only on `127.0.0.1` |
| Views | The pages in `views` and `renderers` return HTML that can be shown in an iframe. With `frame-ancestors` in the CSP, allow both `http://127.0.0.1:*` and `http://localhost:*` |
| Events | A sample of each kind in `events` is accepted, and events without the right token are refused |
| Server stop | Every process ends within 5 seconds after SIGTERM, and the runtime file is gone. Skipped on Windows |
| MCP | `tako-<name>` in `.mcp.json` lists its tools, and their `ui://` views can be read. No tool is called |

- The exit code is `0` when everything passes, `1` when something does not, and `2` for a wrong argument. Things the plugin does not declare are skipped
- `TAKO_PLUGIN_DATA` is a temporary directory that is deleted at the end
- When the declaration runs the plugin's own package with `npx`, the check runs the local file in `bin` of `package.json` instead of the published version, so you can check before publishing
- `checkPlugin()` in `@yuske-nakajima/tako-plugin-kit/check` returns the same results for use in your tests
- Published packages that the declaration runs with `npx` are downloaded before the start, as tako does when it adds a plugin
- Commands in the plugin's own `node_modules/.bin` are not on `PATH`, because tako does not add them either. When the declaration runs the plugin's own package with `npx`, they are, because npx adds them
- To check the Claude Code side of the plugin, use `claude plugin validate`

## Plugin server

`@yuske-nakajima/tako-plugin-kit/runtime` runs a plugin's server the way tako expects (Node.js only).

```ts
import { createServer } from "node:http";
import { createPluginRuntime } from "@yuske-nakajima/tako-plugin-kit/runtime";

const runtime = createPluginRuntime({ version: "1.0.0" });
const server = createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  response.end("hello");
});
await runtime.listen(server);
```

tako starts the server with `--port 0 --runtime-file <file> --instance-id <id>`.
`listen()` listens on `127.0.0.1`, then writes the version, the instance ID, the process ID, the port, and a token made at each start to the runtime file, readable only by you.
tako waits for that file and for `/.tako/health`, called with the token, to return the instance ID.
On SIGTERM or SIGINT, the runtime removes the file and closes the server.
A plugin whose declaration sets `data: true` gets its data directory in the `TAKO_PLUGIN_DATA` environment variable.

## Session events

List kinds in `events` of the declaration to receive what happens in the sessions tako runs, on the plugin's server. It needs `server`.

```json
{ "events": ["session", "turn", "tool"] }
```

| Kind | What arrives |
| --- | --- |
| `session` | Start (`started`), resume (`resumed`), and end (`ended`), the working directory, the ID of the session it was forked from (`null` when unknown), and whether it is a scheduled run |
| `turn` | Start and end of a turn, and the times of each stretch of thinking and answering (`section`) |
| `tool` | The tool name, the call ID, start, waiting for permission or an answer (`waiting`), continuing after the user allows it or answers (`allowed`), and end with the result (`success`, `error`, or `denied`) |
| `tool-input` | The tool's arguments, with the same call ID as `tool` |
| `message` | The user's messages and Claude's finished answers. Images arrive only as a count |

- Only the kinds you declare, and the user confirmed before adding the plugin, arrive. `!` commands and their output, and the messages and tools inside subagents, do not
- tako sends JSON-RPC notifications with the token to `/.tako/events`, one at a time. `handleEvents()` checks the token and calls your handler after answering. When your handler returns a promise, the runtime waits for it, up to 3 seconds, before the server stops
- Every event has the ID of the tako start (`takoInstanceId`), the session ID, a number (`seq`), and the time (`at`). The number counts only the events for this plugin, from 1 in each session. When tako restarts, it goes back to 1 and earlier events can no longer be read
- The conversation does not wait for plugins. Events that happen while your server is down arrive after it restarts, from where it left off. tako skips an event that gets no answer for 10 seconds, or whose connection closes without an answer 3 times in a row. The same number can arrive twice
- When a number is skipped, `readEvents()` reads the events after the last number you received. tako keeps the latest 1000 for each session, and for ended sessions, those of the latest 50 sessions. `missed` is `true` when some events in the range you asked for are gone. When tako has restarted since the event, the list is empty and `missed` is `true`
- A scheduled run that is no longer in the schedule's history, or a closed fork, loses the scheduled mark or the ID it was forked from when it is reopened after tako restarts
- A plugin added in the middle of a conversation gets only the events after that

This example drops duplicates, reads skipped events, and records them in a file. It also reads the last numbers from the file, so that it does not record the same events twice after a restart. It needs `data: true` in the declaration. `PluginEvent` is a type in `@yuske-nakajima/tako-plugin-kit`.

```ts
const file = path.join(process.env.TAKO_PLUGIN_DATA!, "events.jsonl");
const keyOf = (event: PluginEvent) =>
  `${event.takoInstanceId}:${event.sessionId}`;
const last = new Map<string, number>();
if (existsSync(file))
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const event: PluginEvent = JSON.parse(line);
    last.set(keyOf(event), event.seq);
  }
let queue = Promise.resolve();

async function receive(event: PluginEvent) {
  const seen = last.get(keyOf(event)) ?? 0;
  if (event.seq <= seen) return;
  let events = [event];
  if (event.seq > seen + 1) {
    const backlog = await runtime.readEvents(event, seen);
    if (backlog.events.length > 0) events = backlog.events;
  }
  await appendFile(
    file,
    events.map((item) => `${JSON.stringify(item)}\n`).join(""),
  );
  last.set(keyOf(event), events.at(-1)!.seq);
}

const server = createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  const received = runtime.handleEvents(request, response, (event) => {
    queue = queue.then(() => receive(event)).catch(console.error);
    return queue;
  });
  if (!received) response.writeHead(404).end();
});
```

## Plugin views

The paths a plugin declares in `views` are pages of its server. tako shows each of them in an iframe, as a tab at the top of the window.
On each page, `listenTakoInit()` receives `tako:init` from tako: the light or dark theme, the reduce motion setting, the `--tako-` CSS variables, and the ID of the session open in tako (`sessionId`): the one in the main view, or the chat's when none is open there, and `null` without either. The `views` of a plugin that declares `session` in `events` also receive the session's working directory (`sessionCwd`): `null` when unknown, and `undefined` while tako is looking it up or from a tako that does not send it. Pages in `renderers` do not receive it.
It accepts messages only from the parent window with tako's origin (`http://127.0.0.1:<port>` or `http://localhost:<port>`), writes the variables to `:root`, and tells tako it is ready with `tako:ready`.
It does not compare the port, so a page of another plugin or of another local server that frames yours can still send it `tako:init`.
Every plugin server listens on `127.0.0.1`, and cookies are not separated by port, so all plugin pages see the same cookies. The port changes at every start, so `localStorage` and other storage for the page's origin are lost when the server restarts, and another plugin that later gets the same port can read them. Keep secrets and data you want to keep on the server, in the data directory, instead.
tako sends `tako:init` again when you open another session or the theme changes.

```ts
import { listenTakoInit } from "@yuske-nakajima/tako-plugin-kit";

listenTakoInit(({ sessionId }) => {
  document.querySelector("#session")!.textContent = sessionId ?? "none";
});
```

`sendTakoMessage()` sends text to Claude in the session of `sessionId`, as the user's message. Call `listenTakoInit()` first: the text goes only to the tako that sent `tako:init`.

- It works only for a few seconds after the user acts on the page, so call it from a click or submit handler
- The text reaches Claude after `<tako-app plugin="<name>">`, and the conversation shows which plugin it came from. While Claude waits for the user to allow a tool, tako holds the text until the user answers
- It returns `true` when the text was sent. It returns `false` when no session is open, the session has stopped, or the version of tako does not support it

```ts
import { sendTakoMessage } from "@yuske-nakajima/tako-plugin-kit";

button.addEventListener("click", async () => {
  if (!(await sendTakoMessage("Summarize this note."))) showNotSent();
});
```

`sendTakoConversation()` sends text to a conversation your plugin keeps for each `key`, such as one per note, whichever session is open in tako. tako starts the conversation on the first message, and continues it if it has stopped or been closed. If Claude Code's record of the conversation or its directory is gone, tako starts a new one.

- `cwd` (an absolute path) and `title` (cut to 200 characters) are used only when the conversation starts. It starts with the user's default permission mode and appears in the session list
- It returns the session's ID, or `null` when the text was not sent. The other rules are the same as `sendTakoMessage()`
- When the user removes the plugin, tako forgets which conversations it kept. The sessions stay in the list
- To show the progress and the reply on your page, declare `events` and pick out the events with that session ID
- `openTakoSession()` opens a session in tako's main view, for example when Claude waits for the user to allow a tool. It also works only right after the user acts

```ts
import {
  openTakoSession,
  sendTakoConversation,
} from "@yuske-nakajima/tako-plugin-kit";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const sessionId = await sendTakoConversation(input.value, {
    key: note.path,
    cwd: note.directory,
    title: note.title,
  });
  if (sessionId === null) showNotSent();
  else openButton.onclick = () => openTakoSession(sessionId);
});
```

`reportTakoViewing()` tells tako which directory the page shows and what the user selected in it. tako starts new chats in that directory, and shows the selection as a chip above the chat's message box. Claude gets the selection only when the user sends a message with the chip. Call `listenTakoInit()` or `listenTakoLocation()` too, and call `reportTakoViewing()` with the whole state each time it changes.

- `cwd` is an absolute path, or `null`. `selection` is `null` when nothing is selected
- `label` is the name on the chip, up to 200 characters. `attributes` say where the selection is, such as the commit, file, and lines: up to 20, each value up to 1,000 characters. Names use `a-z`, `0-9`, and `-`, start with a letter, and cannot be `plugin`. If the label or any attribute breaks these rules, tako ignores the whole selection
- `text` is cut at 20,000 characters, and the cut is marked. `TAKO_REFERENCE_LIMIT` has these limits
- `copyTakoReference()` copies a selection in the same form that tako gives Claude, so that the user can paste it into any Claude session. Call it from a click handler. `formatTakoReference()` returns the text, and `splitTakoReference()` reads it back. `copyTakoReference()` and `formatTakoReference()` throw when the plugin name or an attribute breaks the rules
- A version of tako without the chat ignores `reportTakoViewing()`. Copying still works

```ts
import {
  copyTakoReference,
  reportTakoViewing,
} from "@yuske-nakajima/tako-plugin-kit";

const attributes = { file: "notes/today.md", lines: "3-5" };
reportTakoViewing({
  cwd: "/srv/projects/example",
  selection: { label: "today.md 3-5", attributes, text: selectedText },
});
copyButton.addEventListener("click", () =>
  copyTakoReference({ plugin: "notes", attributes, text: selectedText }),
);
```

```text
<tako plugin="notes" file="notes/today.md" lines="3-5">
The selected text
</tako>
```

A page can open links the user clicks in a new tab.

`setTakoLocation()` writes the page's own location, such as the open note, to the URL of tako. The browser's back and forward buttons then move between the locations, and reloading tako restores the last one. Do not use `history` inside the page: its entries stop working when tako is reloaded.

- `listenTakoLocation()` passes the location in the URL once at the start (`null` if there is none), and again each time the user goes back or forward
- You choose the format of the text. tako ignores text longer than 4096 characters after URL encoding
- `{ replace: true }` rewrites the current location without adding to the history. Use it for changes the user did not make
- Another site can open a tako URL with any location, so check the text before you use it

```ts
import {
  listenTakoLocation,
  setTakoLocation,
} from "@yuske-nakajima/tako-plugin-kit";

listenTakoLocation((location) => showNote(location));
link.addEventListener("click", () => {
  showNote("note-2");
  setTakoLocation("note-2");
});
```

## Views in the conversation

A tool of the plugin's MCP server can have an [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) view. tako shows it below the tool call in the conversation.
tako reads the tools of the stdio server named `tako-<name>` in the plugin's `.mcp.json`. It starts its own copy of that server, separate from the one Claude Code starts, so do not keep state that both share in the process; keep it in files, for example. Neither copy gets `TAKO_PLUGIN_DATA`.

- Set `_meta.ui.resourceUri` of the tool to a `ui://` resource whose MIME type is `text/html;profile=mcp-app`
- The view may call only tools whose `_meta.ui.visibility` includes `app`. A tool without `visibility` can be called from both Claude and the view
- In a plugin that declares `access: "write"`, tako asks the user before a view calls a tool without `annotations.readOnlyHint: true`. Claude Code's permission settings (`permissions.allow` and `deny`) do not apply to calls from a view
- tako opens the view only after the user allows Claude's call to the tool
- The view runs in a frame on another port, with no origin of its own, so it cannot use cookies or `localStorage`. Requests from the view, such as `fetch` and images, reach only the domains in the resource's `_meta.ui.csp`, and forms cannot be sent. tako cannot stop the view from moving its own frame to another page; after it does, tako stops passing messages to it. tako gives no camera, microphone, or location permission
- tako passes its own environment to the server and expands `${VAR}` and `${VAR:-default}` in `.mcp.json`, as Claude Code does
- tako sends the view the tool input and result, the theme, and the standard MCP Apps CSS variables (`--color-background-primary` and others)
- A `ui/message` from the view reaches Claude as `<tako-app plugin="<name>" tool="<tool>">` followed by the text

## Drawing tool and command output

With `renderers` in the declaration, a page of the plugin server can draw the output of Claude's tools and of commands the user runs with `!`. tako shows the page in an iframe below that call in the conversation.

```json
{ "renderers": [{ "tool": "Bash", "command": "git", "path": "/render/git" }] }
```

- `tool` is the tool name. tako treats `!` commands as `Bash`
- `command` is allowed only when `tool` is `Bash`, and holds just a program name such as `git`. With it, the page draws only commands whose first word has that name. Leading `NAME=value` words are skipped, and `/usr/bin/git` is compared as `git`. A command line containing `;`, `&`, `|`, a newline, `` ` ``, `$(`, `<(`, or `>(`, or with quotes or `\` before the program name, is not drawn by a declaration with `command`
- When several plugins match, tako uses the one that comes first in its plugin list. When the server is not running, or the tool call was denied or is waiting for permission, tako shows its usual output
- On the page, `listenTakoRender()` receives `tako:render`: the tool name, whether Claude or the user ran it (`source`), the input, the command, the status (`running`, `success`, `error`, or `done` when the result is unknown, as for a `!` command in a reopened conversation), the output, the standard error, and the exit code. tako sends it again in the same form whenever the output grows. It accepts messages and sends `tako:ready` the same way as `listenTakoInit()`, and you can use both
- `reportTakoSize()` tells tako the page height whenever it changes, and tako sizes the frame to it between 48 and 720 px. Without it, the frame is 160 px tall
- The original tool output is still shown when you open the tool row. tako keeps the original `!` output collapsed
- tako shows the tools and commands in `renderers` in the confirmation before adding a plugin. If you add more after confirming, tako does not load the plugin until you confirm again

```ts
import {
  listenTakoInit,
  listenTakoRender,
  reportTakoSize,
} from "@yuske-nakajima/tako-plugin-kit";

listenTakoInit(() => {});
listenTakoRender(({ output, status }) => {
  document.querySelector("#log")!.textContent = `${status}: ${output}`;
});
reportTakoSize();
```

## Scheduled runs

With `schedules` in the declaration, a plugin adds prompts to tako's **Scheduled runs**.

```json
{
  "schedules": [
    {
      "name": "Morning review",
      "prompt": "Review the open notes and list what needs an answer today.",
      "tools": ["Read"]
    }
  ]
}
```

- `name` has up to 80 characters and is unique in the declaration. tako finds the same schedule by it after an update, so a new name makes a new schedule
- `tools` lists the built-in tools the run can use; an empty list allows none. The tools of your MCP server can be used without listing them, and go through Claude Code's permission check
- tako adds the schedule turned off, daily at 09:00, with no directory. The user chooses the directory, the time, and the permission mode, and turns it on. It cannot run until the user chooses a directory. An update keeps these choices. Adding a plugin with the same name from another repository or directory does not: its schedules start turned off again
- tako shows the name, prompt, and tools in the confirmation before adding a plugin. If you add a schedule, or change its prompt or tools, the user confirms again
- A schedule you take out of the declaration is deleted, and so are all of them when the user removes the plugin. While tako cannot load the plugin, its schedules are skipped

## Pointing

Claude can point the user at something in a plugin's view with tako's `mcp__tako__point` tool. It passes the plugin name, a target, a style (`pulse`, `trace`, or `zoom`), and an optional explanation. Document the form of your targets in the plugin's skills or tool descriptions so that Claude knows what to pass.

```json
{
  "navigate": { "method": "notes.navigate", "styles": ["pulse"] },
  "highlight": { "method": "notes.highlight", "styles": ["pulse", "trace", "zoom"] }
}
```

- tako brings the plugin's view to the front. It uses the view already in front, then the plugin's first tab, then the first view in `views`
- tako sends `tako:point` to the view for `navigate` and then for `highlight`, skipping the one you do not declare. `method` is the name of the handler that receives it
- tako sends only styles you declare in `highlight.styles` (`navigate.styles` without `highlight`). When Claude asks for another style, or for none, tako sends `pulse`, or your first style when you do not declare `pulse`
- On the page, `listenTakoPoint()` calls the handler for the `method` with the kind, the target, the style, and the explanation. Return `true` when you found the target and `false` when you did not. It answers to the origin the request came from, and accepts requests and sends `tako:ready` the same way as `listenTakoInit()`
- `showTakoHighlight()` draws a glowing frame around an element, with the explanation in a bubble, scrolls it into view, and removes both after 4 seconds. `pulse` blinks, `trace` draws the outline, and `zoom` grows in. With reduce motion on, it shows them without moving
- Claude gets back whether the target was shown, was not found, or the view could not be shown: when no tako page has the session open in the main view or the chat, when the plugin's server is not running, or when the view does not answer within 6 seconds for each step

```ts
import {
  listenTakoPoint,
  showTakoHighlight,
} from "@yuske-nakajima/tako-plugin-kit";

listenTakoPoint({
  "notes.navigate": ({ target }) => openNote(target),
  "notes.highlight": ({ target, style, message }) => {
    const element = document.getElementById(target);
    if (!element) return false;
    showTakoHighlight(element, { style, message });
    return true;
  },
});
```

## Theme

`themes`, `typography`, `space`, `radius`, and `motion` hold the values tako uses for its screens.
`themeCss()` turns them into CSS variables that start with `--tako-`.
Use `--tako-radius-button` for buttons. On tako's screens, only buttons have rounded corners.
The colors follow the light or dark setting of the OS. Set `data-tako-theme="light"` or `"dark"` on an element to fix them.
With the reduce motion setting, the duration variables become `0ms`.

```ts
import { themeCss } from "@yuske-nakajima/tako-plugin-kit";

const style = document.createElement("style");
style.textContent = themeCss();
document.head.append(style);
```

```css
.card {
  background: var(--tako-color-surface);
  transition: opacity var(--tako-duration-short) var(--tako-easing-standard);
}

.card button {
  border-radius: var(--tako-radius-button);
}
```

tako-plugin-kit is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE)
