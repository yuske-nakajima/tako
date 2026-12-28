// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  isTakoLocateMessage,
  isTakoLocationMessage,
  listenTakoLocation,
  setTakoLocation,
  TAKO_LOCATE,
  TAKO_LOCATION,
} from "../src/index.js";

const TAKO = "http://127.0.0.1:6200";

afterEach(() => vi.restoreAllMocks());

it("tako から届いた場所だけを渡し、届いた tako にだけ場所を書かせる", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
  const places: (string | null)[] = [];
  const stop = listenTakoLocation((location) => places.push(location));
  expect(setTakoLocation("path=a")).toBe(false);
  const receive = (location: unknown, origin = TAKO) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: TAKO_LOCATION, version: 1, location },
        source: window.parent,
        origin,
      }),
    );
  receive("evil", "https://evil.example");
  receive(1);
  receive(null);
  receive("path=a");
  expect(places).toEqual([null, "path=a"]);

  expect(setTakoLocation("path=b")).toBe(true);
  expect(setTakoLocation("path=c", { replace: true })).toBe(true);
  const base = { type: TAKO_LOCATE, version: 1 };
  expect(post.mock.calls).toEqual([
    [{ ...base, location: "path=b", replace: false }, TAKO],
    [{ ...base, location: "path=c", replace: true }, TAKO],
  ]);
  stop();
  receive("path=d");
  expect(places).toHaveLength(2);
});

it("形の違うものを認めない", () => {
  const locate = {
    type: TAKO_LOCATE,
    version: 1,
    location: "a",
    replace: false,
  };
  expect(isTakoLocateMessage(locate)).toBe(true);
  expect(isTakoLocateMessage({ ...locate, location: null })).toBe(false);
  expect(isTakoLocateMessage({ ...locate, replace: undefined })).toBe(false);
  const location = { type: TAKO_LOCATION, version: 1, location: null };
  expect(isTakoLocationMessage(location)).toBe(true);
  expect(isTakoLocationMessage({ ...location, version: 2 })).toBe(false);
  expect(isTakoLocationMessage(null)).toBe(false);
});
