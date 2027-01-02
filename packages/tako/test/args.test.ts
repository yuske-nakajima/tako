import { expect, it } from "vitest";
import { parseCliArgs } from "../src/cli/args.js";

it.each([
  [[], { kind: "start", port: null }],
  [["--port", "8080"], { kind: "start", port: 8080 }],
  [["--port=0"], { kind: "start", port: 0 }],
  [["--stop"], { kind: "stop" }],
  [["-h"], { kind: "help" }],
  [["--version"], { kind: "version" }],
  [["mcp"], { kind: "mcp" }],
])("%j を解釈する", (args, expected) => {
  expect(parseCliArgs(args)).toEqual(expected);
});

it.each([
  [["--port", "65536"]],
  [["--port", "6000"]],
  [["--port", ""]],
  [["--port", "1e3"]],
  [["--port=-1"]],
  [["--port"]],
  [["--stop", "--port", "1"]],
  [["--unknown"]],
  [["extra"]],
  [["mcp", "extra"]],
])("%j を拒否する", (args) => {
  expect(() => parseCliArgs(args)).toThrow();
});

it.each([
  [["plugin", "list"], { kind: "plugin-list" }],
  [
    ["plugin", "link", "../sample"],
    { kind: "plugin-link", path: "/srv/sample", yes: false },
  ],
  [
    ["plugin", "link", "/opt/sample", "--yes"],
    { kind: "plugin-link", path: "/opt/sample", yes: true },
  ],
  [
    ["plugin", "add", "sample"],
    { kind: "plugin-add", source: "sample", yes: false },
  ],
  [["plugin", "update"], { kind: "plugin-update", name: null, yes: false }],
  [
    ["plugin", "update", "sample", "-y"],
    { kind: "plugin-update", name: "sample", yes: true },
  ],
  [["plugin", "remove", "sample"], { kind: "plugin-remove", name: "sample" }],
])("%j を、起動した場所を基準に解釈する", (args, expected) => {
  expect(parseCliArgs(args, "/srv/work")).toEqual(expected);
});

it.each([
  [["plugin"]],
  [["plugin", "add"]],
  [["plugin", "install", "x"]],
  [["plugin", "link"]],
  [["plugin", "remove"]],
  [["plugin", "list", "x"]],
  [["plugin", "remove", "a", "--yes"]],
  [["plugin", "link", "a", "b"]],
])("%j を拒否する", (args) => {
  expect(() => parseCliArgs(args, "/srv/work")).toThrow();
});
