import { createServer } from "node:http";
import { createPluginRuntime } from "../../../../tako-plugin-kit/src/runtime.ts";

const runtime = createPluginRuntime({ version: "0.0.0" });
const server = createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  response
    .writeHead(200, { "content-type": "text/plain; charset=utf-8" })
    .end("minimal");
});
await runtime.listen(server);
