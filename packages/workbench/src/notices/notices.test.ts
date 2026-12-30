/** Which way to notifications a browser has (Q0260): the words in Settings go by it. */
import { expect, it } from "vitest";
import { noticesWay } from "./notices.ts";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", ANDROID = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36";
const way = (userAgent: string, more: object = {}) => noticesWay({ navigator: { userAgent, maxTouchPoints: 5, ...("PushManager" in more ? { serviceWorker: {} } : {}) }, ...more } as never);

it("the iPhone's app is sent to the home screen, not to a newer app that doesn't exist (Q0310)", () => {
  expect(way(`${IPHONE} QixiApp/1`)).toBe("iphone");
  expect(way(IPHONE)).toBe("iphone");
  expect(way(IPHONE, { PushManager: 1, Notification: 1 })).toBe("web");
  expect([way(`${ANDROID} QixiApp/2`), way(`${ANDROID} QixiApp/3`)]).toEqual(["old-app", "app"]);
});
