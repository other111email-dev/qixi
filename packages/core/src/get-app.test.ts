import { expect, it } from "vitest";
import { appWay, browserName } from "./get-app.ts";

const way = (userAgent: string, maxTouchPoints = 0) => appWay(browserName({ userAgent, maxTouchPoints }));
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

it("says each browser's own way to get the app", () => {
  expect(way("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", 5)).toContain("Add to Home Screen");
  expect(way(MAC, 5)).toContain("Add to Home Screen"); // an iPad
  expect(way(MAC)).toContain("Add to Dock");
  expect(way("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", 5)).toContain("Install app");
  expect(way("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36")).toContain("Chrome's menu");
  expect(way("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0", 10)).toContain("Edge's menu");
  expect(way("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toContain("can't do it");
});
