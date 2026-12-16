import { Agent, request } from "node:http";
import type { RpcFetch } from "../shared/rpc-client.js";

/**
 * 手元のサーバーへ、プロキシーを通さずに送る。
 * fetch と既定の Agent は、環境変数の設定によって 127.0.0.1 への要求もプロキシーへ送る。
 */
export const loopbackFetch: RpcFetch = (url, init) =>
  new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: init.method,
        headers: init.headers,
        signal: init.signal,
        agent: new Agent(),
      },
      async (response) => {
        try {
          let body = "";
          for await (const chunk of response.setEncoding("utf8")) body += chunk;
          const status = response.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json: async () => JSON.parse(body),
          });
        } catch (error) {
          reject(error);
        }
      },
    );
    outgoing.once("error", reject);
    outgoing.end(init.body);
  });
