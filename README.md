<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./design/readme/header-dark.png">
    <img alt="tako" src="./design/readme/header-light.png" width="640">
  </picture>
</h1>

[日本語](./README.ja.md)

A local host app that runs Claude sessions and adds generative UI through plugins.

tako keeps a Claude session alive and shows screens that a terminal cannot draw.
It runs next to the Claude Code CLI and does not replace it.

tako is not an official Anthropic product and is not affiliated with Anthropic.

tako is under development. The design is in [issue #1](https://github.com/yuske-nakajima/tako/issues/1) (Japanese).

## Usage

```bash
npx -y @yuske-nakajima/tako
```

tako needs the Claude Code CLI (`claude`), installed and signed in. See [packages/tako](./packages/tako) for the requirements and the options.

To use the tools of your tako plugins from Claude Code in a terminal, add tako's MCP server. See [Use tako from Claude Code](./packages/tako/README.md#use-tako-from-claude-code).

## Packages

| Package | Description |
| --- | --- |
| [`@yuske-nakajima/tako`](./packages/tako) | The host app and its CLI |
| [`@yuske-nakajima/tako-plugin-kit`](./packages/tako-plugin-kit) | Types, validation, a checker, the server runtime, view messages, and theme tokens for building plugins |

## Development

[mise](https://mise.jdx.dev/) installs the pinned versions of Node.js, pnpm, and gitleaks.

```bash
mise install
pnpm install
pnpm run build
node packages/tako/bin/tako.js
```

`pnpm install` enables the Git hooks in `.githooks`.
They stop commits and pushes that contain secrets or home directory paths, or whose author or committer email is not a GitHub noreply address.
The hooks also look for words listed in a private file on the maintainer's machine. To skip only that check, run:

```bash
git config --local tako.privateTerms skip
```

| Command | Description |
| --- | --- |
| `pnpm run check` | Format and lint |
| `pnpm run typecheck` | Type check |
| `pnpm run test` | Tests |
| `pnpm run verify:package` | Build, install the tarballs elsewhere, and start the CLI |
| `pnpm run dev:catalog` | Open the component catalog at `http://127.0.0.1:6400`. Each component's samples are in the `*.catalog.tsx` file next to it. Choose the language with `lang` in the URL |
| `pnpm run sync:catalog` | Record the dependency versions after changing the `catalog` in `pnpm-workspace.yaml` |
| `pnpm run check:public <file>` | Check text before posting it to an issue or a pull request |

See [docs/architecture.md](./docs/architecture.md) (Japanese) for the design, [docs/plugins.md](./docs/plugins.md) (Japanese) for writing plugins, and [docs/releasing.md](./docs/releasing.md) (Japanese) for releases.

## License

[MIT](./LICENSE)
