# tako

<img alt="tako" src="https://raw.githubusercontent.com/yuske-nakajima/tako/main/design/readme/header-light.png" width="640">

[日本語](./README.ja.md)

A local host app that runs Claude sessions and adds generative UI through plugins.

## Requirements

tako runs the Claude Code CLI (`claude`) that you installed, and uses its sign-in.
Install Claude Code and sign in from a terminal before you start a session.
tako has no sign-in screen and never reads or stores your credentials.
See [Authentication](https://code.claude.com/docs/en/authentication) for how to set up `claude`.

tako uses the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview).
Anthropic does not allow third-party products built on the Agent SDK to offer claude.ai login or its rate limits unless previously approved, and asks them to use API key authentication.
Use of the Agent SDK is governed by [Anthropic's Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms).

## Usage

```bash
npx -y @yuske-nakajima/tako
```

To install the `tako` command, run `npm install -g @yuske-nakajima/tako`.

tako starts a server in the background and prints the URL to open in your browser.
The server only listens on `127.0.0.1`.

| Option | Description |
| --- | --- |
| `--port <port>` | Port to listen on. `0` picks a free port. Without this option, tako uses `6300`, or a free port if `6300` is taken |
| `--stop` | Stop the running server |
| `mcp` | Run as an MCP server over standard input and output. See [Use tako from Claude Code](#use-tako-from-claude-code) |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show the version |

One server runs per user. If it is already running, `tako` prints its URL.

In the browser, start a session with a directory, or continue a session from the list, including ones started in a terminal.
To start one, choose **+ New session**, or press Option + N (Alt + N) outside a text box. The + button on a group's header starts one in that directory.
Each screen has its own URL, such as `/sessions/<ID>` or `/schedules`, so reloading, the back button, new tabs, and shared links open the same screen. The URL also keeps the selected tab (`?tab=`), the language (`?lang=`), and the session search (`?q=`).
Sessions and conversations are in the **Sessions** tab at the left end of the tab row, with the list in the sidebar.
The band at the bottom shows the connection, and holds **Scheduled runs**, **Plugins**, the language, and the button that switches between the light and dark themes. The theme follows your system until you switch it; the browser then remembers your choice.
Drag the edge of the sidebar to change its width, and double-click the edge to reset it. The browser keeps the width.
The button at the top of the sidebar, or ⌘B (Ctrl+B outside macOS), hides the sidebar and shows it again. The browser remembers your choice.
The first message is optional. If you do not choose a permission mode, Claude Code starts in `permissions.defaultMode` from your settings, and the page shows the mode Claude Code reports, including modes tako does not offer, such as `bypassPermissions`.
Choose the model when you start a session, or next to the message box at any time; the new model answers from the next reply. If you do not choose one, Claude Code uses the model from your settings.
Sessions keep running when you close the page.
The list groups sessions by directory and shows each directory's git branch. Only the group of the open conversation is expanded; select a group's header to expand or collapse it.
The dot before each session shows whether Claude is working, waiting for your answer, done since you last opened it, idle, or stopped. A collapsed group's header shows the most urgent of these.
The search box above the list (⌘K or Ctrl+K) finds sessions by title, path, branch, or session ID, including recently closed ones and ones started in a terminal.
Select ☆ on a session to star it. Starred sessions are listed above the groups as one-line shortcuts, and tako keeps the stars in `~/.tako/`.
Rename a session from the list or the conversation header. Once the session has a message, the new name also shows in `claude --resume`.
The conversation header copies a command that continues the session in a terminal. Type `/status` or choose Status to see the model, mode, account, and that command.
While a session is stopped in tako, the page follows what you do in it from a terminal. Finish in the terminal before you resume it in tako.
Scroll up to read the whole conversation, including what came before Claude Code summarized it. Each summary appears as a divider that opens to show its text.

Enter adds a new line, and ⌘ + Enter (Ctrl + Enter) sends.
Paste or drop PNG, JPEG, GIF or WebP images into the message box to attach up to 5 images of 3.75 MB each (5 MB once encoded, the Claude API's limit). Images that Claude reads are shown in the conversation.
While a permission request is waiting, a message you send denies the request and tells Claude why.
When Claude asks you a question, choose from its options or write your own answer.
Type `/` to list the slash commands Claude Code offers, with descriptions. Arrow keys choose one and Tab or Enter fills it in.
When a reply ends, the tool calls of that turn fold into one line; select it to open them.
Select a diagram or image to enlarge it, and use the corner button of code and tool output to view it full screen.
The page starts in English. Choose another language in the band at the bottom; the browser remembers it.

A message that starts with `!` runs in your shell in the session's directory instead of going to Claude, as in the Claude Code CLI.
Its output is sent to Claude with your next message.
For commands that need input, such as `vim` or `ssh`, open a terminal from the message box.
The terminal needs [node-pty](https://github.com/microsoft/node-pty), an optional dependency. If it cannot be installed on your system, tako runs without the terminal.

Claude can show a line or bar chart, a table, a comparison, a timetable, or buttons for next steps in the conversation, without a plugin. Point at a chart, or focus it and press the arrow keys, to read its values. A button sends its text as your message, and works until the conversation moves on.

### Chat

The octopus button at the bottom right opens a chat beside any screen. The same conversation continues while you move between plugin views.

- A new chat runs in the directory of the view you are looking at. Before you send the first message, you can choose a recent directory, enter a path, or choose **No repository**; tako then uses `~/.tako/chat`. A chat cannot run in your home directory
- When the view is in another repository than the chat, a button to switch appears. The chat does not change until you press it
- What you select in a view that supports it appears as a chip above the message box. tako sends it to Claude only with your next message. Remove the chip to leave it out
- While the chat is closed, the octopus button shows how many chats are waiting for your answer
- **Chats** lists the chats you started here by repository, with git worktrees under their repository. They also appear in the session list
- Drag the edge of the chat, or focus it and press the arrow keys, to change its width, or expand the chat to the whole window. In a narrow window it always covers the other screens. The browser keeps the layout
- `!` commands and the terminal are available only in the main conversation view
- If the directory of a chat is gone, you can read the chat but not continue it

### Use tako from Claude Code

Add one MCP server to use the tools of all your tako plugins from Claude Code in a terminal or the desktop app. You do not need to add the plugins to Claude Code one by one.

```bash
claude mcp add --scope user tako -- npx -y @yuske-nakajima/tako mcp
```

- It starts tako if it is not running, and leaves it running when Claude Code exits
- Each tool is named after its plugin, such as `git-graph_list_commits`. When you add, update, or remove a plugin, the list of tools changes without reconnecting
- Claude can also show a chart, a table, a comparison, or a timetable in tako's chat panel (`show`), ask you a question there (`ask`), and point at something in a plugin's view (`point`). Open tako in a browser to see them. Your answer goes back to Claude as the result of the tool
- These appear at the top of the chat panel with the name of the app and its directory. tako keeps the last 30 in memory, and they are gone when tako stops
- Claude Code asks for permission before it runs these tools, according to your settings
- Only tools are passed on. To use a plugin's skills and hooks in Claude Code, add the plugin to Claude Code as well; its tools are then listed twice
- Sessions that run in tako load the plugins directly, so this server does not list the plugins' tools to them again

### Scheduled runs

Choose **Scheduled runs** in the band at the bottom to run a schedule now, or open its page to add a prompt to run in a directory every N minutes, daily, or weekly, and choose the built-in tools and the permission mode it uses.
At each time, tako starts a session and records its last reply. tako does not answer permission requests: in auto mode Claude Code decides, and otherwise the run waits until you answer it in its session.
tako must be running at the scheduled time. Runs missed while it was stopped are not run later.
Plugins can add schedules too. They start turned off, daily at 09:00, with no directory. Choose **Change** to set the directory, the time, and the permission mode, and then turn them on. You cannot turn them on or run them until you choose a directory. They go away when you remove the plugin.

### Plugins

A tako plugin is a Claude Code plugin with a `.tako-plugin/plugin.json` declaration next to `.claude-plugin/plugin.json`.
tako passes the plugins you add to every session it starts, and runs each plugin's server.

| Command | Description |
| --- | --- |
| `tako plugin add <url>` | Fetch a plugin with `git clone` and add it. tako first shows where it comes from, the commands it will run to install it, start it, and run its MCP servers, the hooks and other commands Claude Code runs automatically, whether the plugin writes, the session events it receives, the tool and command output it draws, and the prompts it adds to scheduled runs, and asks you to confirm. Without a version, tako picks the newest tag such as `v1.2.0`, or the default branch if there is none. Add `#<tag, branch, or commit>` to the URL to choose one. Outside a terminal, add `--yes` after checking what it shows |
| `tako plugin add <name>` | Add a plugin from [tako's list](https://github.com/yuske-nakajima/tako/blob/main/.claude-plugin/marketplace.json) by name |
| `tako plugin update [<name>]` | Update one plugin added from git, or all of them. If the new version comes from another repository, runs other commands, starts to write, receives or draws more, or changes the prompts or tools of its scheduled runs, tako asks you first |
| `tako plugin link <path>` | Add the plugin in a local directory. tako first shows the commands it will run, whether the plugin writes, the session events it receives, the tool and command output it draws, and the prompts it adds to scheduled runs, and asks you to confirm. Outside a terminal, add `--yes` after checking them |
| `tako plugin list` | Show the plugins you added and the state of their servers |
| `tako plugin remove <name>` | Remove a plugin. In a terminal, tako then asks whether to delete its data in `~/.tako/data/<name>/` too; otherwise the data stays |

You can do the same on the **Plugins** page, which opens from **Plugins** in the band at the bottom.
tako keeps the list of plugins in `~/.tako/config.json`, and the plugins it fetched in `~/.tako/plugins/`.
To fetch a private repository, tako uses your git credentials. It does not accept credentials in the URL.
A plugin that runs from npm with `npx` is downloaded before it starts. Any other plugin is installed and built on your computer, with pnpm if it has a `pnpm-lock.yaml` and with npm otherwise.
The version you have keeps running until the new one is built. If the build fails, or the new version's server does not start, tako keeps or goes back to the version you had.
A plugin added while sessions are running is added to them too. A removed plugin, or one added again from another directory, keeps its old copy in running sessions until you close or resume them.
If the commands, writing, events, drawn output, or scheduled runs in a plugin's declaration change after you confirmed them, tako does not load it until you add it again.
The views of a plugin that receives `session` events also get the working directory of the session open in tako, including sessions started in a terminal. tako does not ask again for plugins whose `session` events you already confirmed.
If a plugin's server stops within 30 seconds of starting, tako starts it again up to 3 times and then stops it; `tako plugin list` shows why.

The pages a plugin declares in `views` are tabs at the top of the window. The selected tab is filled with the plugin's color. Drag a tab, or focus it and press Alt + ← or →, to reorder it. When the tabs do not fit, scroll the row sideways. To hide a plugin's tabs, choose **Plugins** in the band at the bottom and turn the plugin off. The browser keeps the order, the hidden plugins, and the last tab you used. A mark on the **Sessions** tab means a conversation there is waiting for your answer or has finished.
When you act on a view, it can send text to Claude in the open session, or in the chat when no session is open; the chat then opens. The conversation shows it as your message, labeled with the view it came from. A plugin can also keep a session of its own, such as one per document, and send text there. That session appears in the session list.
If a session could not load a plugin, the conversation shows which one and why.

When Claude calls a plugin tool that has an [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) view, tako shows the view below the call in the conversation, after you allow the call.
What you do in the view goes back to Claude as your message, labeled with the view it came from. While Claude waits for you to allow a tool, tako holds the message and sends it after you answer. If you interrupt Claude, or the session or tako stops first, tako does not send it and says so in the conversation.
If the view asks to run a tool of a plugin that writes, tako asks you first. Your Claude Code permission settings do not apply to tools a view runs.
tako keeps the data a view shows in `~/.tako/app-results.json`, so the view shows it again when you reopen the conversation.
Output of tools and commands that a plugin declares in `renderers` is drawn by the plugin's view below that call in the conversation. The original output of a `!` command stays collapsed.
Claude can point you at something in a plugin's view that declares `navigate` or `highlight`. tako brings the plugin's tab to the front in the browser tab that has the session open in the main view or the chat, and the view highlights the target with an explanation.

tako is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE)
