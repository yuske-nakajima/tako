import { createServer } from "node:http";
import { createPluginRuntime } from "../../../../tako-plugin-kit/src/runtime.ts";

// 受け取った tako:init を見せる画面。kit の listenTakoInit と同じ手順を、ブラウザーでそのまま動く形で書く
const VIEW = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Minimal</title>
<body style="font-family: var(--tako-font-sans); color: var(--tako-color-text); background: var(--tako-color-background)">
<p>minimal view</p>
<p>session: <output id="session">none</output></p>
<p>theme: <output id="theme">none</output></p>
<script>
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const from = new URL(event.origin);
    if (from.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(from.hostname)) return;
    if (event.data?.type !== "tako:init") return;
    for (const [name, value] of Object.entries(event.data.variables))
      document.documentElement.style.setProperty(name, value);
    document.getElementById("session").textContent = event.data.sessionId ?? "none";
    document.getElementById("theme").textContent = event.data.theme;
  });
  parent.postMessage({ type: "tako:ready" }, "*");
</script>
</body>
</html>`;

// 受け取った tako:render を見せる画面。kit の listenTakoRender と reportTakoSize と同じ手順を、ブラウザーでそのまま動く形で書く
const RENDER = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Minimal render</title>
<body style="margin: 0; padding: 8px; font-family: var(--tako-font-sans); color: var(--tako-color-text); background: var(--tako-color-background)">
<p>minimal render: <output id="status">waiting</output></p>
<p>echo said: <strong id="output"></strong></p>
<script>
  const fromTako = (event) => {
    if (event.source !== parent) return false;
    const from = new URL(event.origin);
    return from.protocol === "http:" && ["127.0.0.1", "localhost"].includes(from.hostname);
  };
  addEventListener("message", (event) => {
    if (!fromTako(event)) return;
    if (event.data?.type === "tako:init")
      for (const [name, value] of Object.entries(event.data.variables))
        document.documentElement.style.setProperty(name, value);
    if (event.data?.type !== "tako:render") return;
    document.getElementById("status").textContent = event.data.source + " · " + event.data.status;
    document.getElementById("output").textContent = event.data.output.trim();
  });
  const size = () => parent.postMessage({ type: "tako:size", height: Math.ceil(document.documentElement.getBoundingClientRect().height) }, "*");
  const observer = new ResizeObserver(size);
  observer.observe(document.documentElement);
  observer.observe(document.body);
  parent.postMessage({ type: "tako:ready" }, "*");
</script>
</body>
</html>`;

const runtime = createPluginRuntime({ version: "0.0.0" });
const server = createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  if (request.url === "/render") {
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(RENDER);
    return;
  }
  if (request.url === "/view") {
    response
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(VIEW);
    return;
  }
  response
    .writeHead(200, { "content-type": "text/plain; charset=utf-8" })
    .end("minimal");
});
await runtime.listen(server);
