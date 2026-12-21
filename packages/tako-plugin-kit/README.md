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

## Theme

`themes`, `typography`, `space`, `radius`, and `motion` hold the values tako uses for its screens.
`themeCss()` turns them into CSS variables that start with `--tako-`.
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
  border-radius: var(--tako-radius-md);
  transition: opacity var(--tako-duration-short) var(--tako-easing-standard);
}
```

tako-plugin-kit is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE)
