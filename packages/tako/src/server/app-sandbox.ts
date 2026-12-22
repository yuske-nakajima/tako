import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { denialReason } from "./access-guard.js";

const HOST = "127.0.0.1";
export const SANDBOX_PATH = "/sandbox.html";

/** MCP Apps のリソースが宣言する CSP。 */
interface ResourceCsp {
  connectDomains?: unknown;
  resourceDomains?: unknown;
  frameDomains?: unknown;
  baseUriDomains?: unknown;
}

/** 1 つの項目に、区切り、引用符、空白を入れて指令を足せないようにする。 */
function domains(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string =>
      typeof item === "string" && item !== "" && !/[;,\s'"]/.test(item),
  );
}

/** ext-apps の参照実装と同じ指令。宣言のない通信先、枠、base は閉じる。 */
export function sandboxCsp(csp: ResourceCsp | null, ancestors: string[]) {
  const resources = domains(csp?.resourceDomains).join(" ");
  const connect = domains(csp?.connectDomains).join(" ");
  const frames = domains(csp?.frameDomains).join(" ");
  const base = domains(csp?.baseUriDomains).join(" ");
  return [
    "default-src 'self' 'unsafe-inline'",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: ${resources}`.trim(),
    `style-src 'self' 'unsafe-inline' blob: data: ${resources}`.trim(),
    `img-src 'self' data: blob: ${resources}`.trim(),
    `font-src 'self' data: blob: ${resources}`.trim(),
    `media-src 'self' data: blob: ${resources}`.trim(),
    `connect-src 'self' ${connect}`.trim(),
    `worker-src 'self' blob: ${resources}`.trim(),
    frames ? `frame-src ${frames}` : "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    base ? `base-uri ${base}` : "base-uri 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
  ].join("; ");
}

/**
 * tako の画面と別のオリジンで、MCP Apps の画面を入れる枠のページ。
 * 親から届いた HTML を、オリジンを持たない（allow-same-origin のない）中の iframe の srcdoc に書き、
 * 親と中の画面のメッセージを中継する。中の画面は、この枠も、ほかのプラグインの枠も触れない。
 * 親のメッセージは tako のオリジンから届いたものだけを受け、中の画面のものは中の窓からだけ受ける。
 * 中の画面がほかのページへ移ったら、中継をやめる。
 */
export function sandboxPage(hostOrigins: string[]): string {
  return `<!doctype html>
<meta charset="utf-8">
<title>tako app</title>
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style>
<body>
<script>
(() => {
  const HOSTS = ${JSON.stringify(hostOrigins)};
  if (window.self === window.top) throw new Error("not framed");
  let host = null;
  let loads = 0;
  let written = false;
  const inner = document.createElement("iframe");
  // カメラなどの権限は渡さない。tako の画面の枠が許していないので、中で許しても効かない
  inner.setAttribute("sandbox", "allow-scripts allow-forms");
  inner.addEventListener("load", () => {
    if (written) loads += 1;
  });
  document.body.appendChild(inner);
  // srcdoc を読んだあとにもう一度読んだら、中の画面がほかのページへ移った
  const moved = () => loads > 1;
  const toHost = (message) => {
    // 親のオリジンがわかるまでは、許したオリジンのそれぞれに送る。違う宛先にはブラウザーが届けない
    for (const origin of host ? [host] : HOSTS) window.parent.postMessage(message, origin);
  };
  addEventListener("message", (event) => {
    if (event.source === window.parent) {
      if (!HOSTS.includes(event.origin)) return;
      host = event.origin;
      const message = event.data;
      if (message && message.method === "ui/notifications/sandbox-resource-ready") {
        const { html } = message.params || {};
        if (typeof html === "string" && !written) {
          written = true;
          inner.srcdoc = html;
        }
        return;
      }
      // オリジンを持たない窓には "*" でしか送れない。移ったあとは送らない
      if (!moved() && inner.contentWindow) inner.contentWindow.postMessage(message, "*");
    } else if (event.source === inner.contentWindow) {
      if (event.origin !== "null" || moved()) return;
      toHost(event.data);
    }
  });
  toHost({ jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready", params: {} });
})();
</script>
</body>`;
}

/** 枠のページだけを返すサーバー。tako と別のポートで待ち受け、オリジンを分ける。 */
export class AppSandbox {
  readonly #server: Server;
  #port: number | null = null;

  constructor(takoPort: () => number | null) {
    this.#server = createServer((request, response) => {
      const denied = denialReason(request);
      let url: URL;
      try {
        url = new URL(request.url ?? "/", "http://sandbox");
      } catch {
        // 読めない要求で、待ち受けの処理ごと落ちないようにする
        response.writeHead(400).end();
        return;
      }
      const port = takoPort();
      if (
        denied ||
        port === null ||
        request.method !== "GET" ||
        url.pathname !== SANDBOX_PATH
      ) {
        response.writeHead(denied ? 403 : 404).end();
        return;
      }
      let csp: ResourceCsp | null = null;
      try {
        const parsed: unknown = JSON.parse(
          url.searchParams.get("csp") ?? "null",
        );
        csp =
          typeof parsed === "object" && parsed !== null
            ? (parsed as ResourceCsp)
            : null;
      } catch {
        csp = null;
      }
      const hosts = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
      response
        .writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": sandboxCsp(csp, hosts),
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        })
        .end(sandboxPage(hosts));
    });
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(0, HOST, () => resolve());
    });
    this.#port = (this.#server.address() as AddressInfo).port;
  }

  /** 枠のページの URL。待ち受ける前は null。 */
  get url(): string | null {
    return this.#port === null
      ? null
      : `http://${HOST}:${this.#port}${SANDBOX_PATH}`;
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.#server.closeAllConnections();
      this.#server.close(() => resolve());
    });
  }
}
