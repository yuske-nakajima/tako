// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/web/App.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import {
  appHandlers,
  samplePlugin,
  sampleStagedPlugin,
} from "../src/web/catalog/samples.js";

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;

const paramsOf = (method: string) =>
  calls.filter((call) => call.method === method).map((call) => call.params);

beforeEach(() => {
  calls = [];
  server = installFakeServer((call) => calls.push(call));
  window.history.replaceState(null, "", "/plugins");
});

afterEach(() => {
  cleanup();
  server.uninstall();
  window.history.replaceState(null, "", "/");
});

function open(handlers: Parameters<typeof server.use>[0] = {}) {
  const charts = {
    ...samplePlugin(),
    name: "charts",
    source: sampleStagedPlugin(true).source,
  };
  server.use({
    ...appHandlers({ executable: "/usr/local/bin/claude", state: {} }),
    "plugin.list": () => ({ plugins: [samplePlugin(), charts] }),
    "plugin.discard": () => ({ ok: true as const }),
    "plugin.install": () => ({ name: "charts" }),
    ...handlers,
  });
  render(<App />);
}

async function submit(source: string) {
  await screen.findByRole("button", { name: "Update charts" });
  fireEvent.change(screen.getByLabelText(/Name, git URL/), {
    target: { value: source },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check plugin" }));
}

describe("プラグインの画面", () => {
  it("取得したものが行うことを示し、確認のあとで入れる", async () => {
    open({ "plugin.fetch": () => sampleStagedPlugin(false) });
    await submit(" https://git.example/tools/charts.git ");
    const confirm = await screen.findByRole("region", { name: "charts" });
    expect(paramsOf("plugin.fetch")).toEqual([
      { source: "https://git.example/tools/charts.git" },
    ]);
    for (const text of [
      "npm ci, npm run build",
      "node dist/server.mjs",
      '"Morning chart" · Tools: Bash, Read',
      "Draw a chart of yesterday's commits.",
    ])
      expect(confirm.textContent).toContain(text);
    expect(confirm.textContent).not.toContain("Turned on.");
    expect(paramsOf("plugin.install")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByText("Added charts.");
    expect(paramsOf("plugin.install")).toEqual([
      { stageId: "stage-1", confirmed: true },
    ]);
    expect(paramsOf("plugin.discard")).toEqual([]);
  });

  it("やめるか、答えずに画面を離れると、取得を捨てる", async () => {
    open({ "plugin.fetch": () => sampleStagedPlugin(false) });
    await submit("charts");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(paramsOf("plugin.discard")).toHaveLength(1));
    await submit("charts");
    await screen.findByRole("button", { name: "Cancel" });
    fireEvent.click(screen.getByRole("button", { name: "Scheduled runs" }));
    fireEvent.click(
      screen.getByRole("link", { name: "Add or edit scheduled runs" }),
    );
    await waitFor(() => expect(paramsOf("plugin.discard")).toHaveLength(2));
  });

  it("絶対パスは、手元のディレクトリーとして追加する", async () => {
    const {
      name,
      path,
      command,
      mcp,
      automatic,
      access,
      events,
      renderers,
      schedules,
    } = samplePlugin();
    const approved = {
      name,
      command,
      mcp,
      automatic,
      access,
      events,
      renderers,
      schedules,
    };
    open({
      "plugin.inspect": () => ({ ...approved, path, enabledSchedules: [] }),
      "plugin.link": () => ({ name }),
    });
    await submit(path);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await screen.findByText("Added notes.");
    expect(paramsOf("plugin.link")).toEqual([{ path, approved }]);
  });

  it("確認の要らない更新はそのまま入れ、要る更新は前の版と並べて示す", async () => {
    let confirm = false;
    open({
      "plugin.fetchUpdate": () => ({
        staged: { ...sampleStagedPlugin(true), confirm },
      }),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Update charts" }),
    );
    await screen.findByText("Updated charts.");
    expect(paramsOf("plugin.install")).toEqual([
      { stageId: "stage-1", confirmed: false },
    ]);
    confirm = true;
    fireEvent.click(screen.getByRole("button", { name: "Update charts" }));
    await screen.findByText("Update charts?");
    expect(screen.getByText("v1.2.0 → v1.3.0")).toBeDefined();
    // 有効な予定が、新しい指示で動き続けることを示す
    expect(screen.getByText(/^Turned on\./)).toBeDefined();
    expect(paramsOf("plugin.install")).toHaveLength(1);
    // 手元のディレクトリーのプラグインは更新できない
    expect(screen.queryByRole("button", { name: "Update notes" })).toBeNull();
  });

  it("外したあと、データを消すかを別に尋ねる", async () => {
    open({
      "plugin.remove": () => ({
        dataDirectory: "/srv/tako/data/notes",
        hasData: true,
      }),
      "plugin.removeData": () => ({ ok: true as const }),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove notes" }),
    );
    const button = await screen.findByRole("button", { name: "Delete data" });
    expect(paramsOf("plugin.removeData")).toEqual([]);
    fireEvent.click(button);
    await screen.findByText("Deleted the data of notes.");
    expect(paramsOf("plugin.removeData")).toEqual([{ name: "notes" }]);
  });

  it("続けて外したプラグインの、データを消すかの問いをどちらも残す", async () => {
    open({
      "plugin.remove": ({ name }) => ({
        dataDirectory: `/srv/tako/data/${name}`,
        hasData: name === "notes",
      }),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove notes" }),
    );
    await screen.findByRole("button", { name: "Delete data" });
    fireEvent.click(screen.getByRole("button", { name: "Remove charts" }));
    await screen.findByText("Removed charts.");
    fireEvent.click(screen.getByRole("button", { name: "Keep data" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Delete data" })).toBeNull(),
    );
  });

  it("失敗の理由を示す", async () => {
    open({
      "plugin.fetchUpdate": () => {
        throw new Error("could not fetch");
      },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Update charts" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not fetch",
    );
  });
});
