# tako

<img alt="tako" src="https://raw.githubusercontent.com/yuske-nakajima/tako/main/design/readme/header-light.png" width="640">

[日本語](./README.ja.md)

A local host app that runs Claude sessions and adds generative UI through plugins.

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
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show the version |

One server runs per user. If it is already running, `tako` prints its URL.

tako is not an official Anthropic product and is not affiliated with Anthropic.

## License

[MIT](./LICENSE)
