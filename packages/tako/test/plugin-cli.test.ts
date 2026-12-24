import { expect, it, vi } from "vitest";
import { runPlugin } from "../src/cli/plugin.js";
import { APP_VERSION } from "../src/meta.js";
import { callServer } from "../src/server/probe.js";

vi.mock("../src/server/probe.js", () => ({ callServer: vi.fn() }));
vi.mock("../src/cli/server-control.js", () => ({
  connectOrStart: async () => ({
    record: { port: 1 },
    version: `${APP_VERSION}-other`,
  }),
}));

it("版の違うサーバーには追加と更新を頼まず、起動し直しを案内する", async () => {
  const io = { print: vi.fn(), confirm: null };
  for (const action of [
    { kind: "plugin-link", path: "/srv/notes", yes: true },
    { kind: "plugin-add", source: "notes", yes: true },
    { kind: "plugin-update", name: null, yes: true },
  ] as const)
    await expect(runPlugin(action, io)).rejects.toThrow("tako --stop");
  expect(callServer).not.toHaveBeenCalled();
  vi.mocked(callServer).mockResolvedValue({ plugins: [] });
  await runPlugin({ kind: "plugin-list" }, io);
  expect(io.print).toHaveBeenCalledWith("プラグインは入っていません");
});
