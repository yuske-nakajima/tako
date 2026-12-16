import { expect, it } from "vitest";
import { parseCliArgs } from "../src/cli/args.js";

it.each([
  [[], { kind: "start", port: null }],
  [["--port", "8080"], { kind: "start", port: 8080 }],
  [["--port=0"], { kind: "start", port: 0 }],
  [["--stop"], { kind: "stop" }],
  [["-h"], { kind: "help" }],
  [["--version"], { kind: "version" }],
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
])("%j を拒否する", (args) => {
  expect(() => parseCliArgs(args)).toThrow();
});
