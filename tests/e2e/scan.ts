/**
 * A keyboard-wedge scanner (D0070) for the specs: the code's keys and Enter
 * reach the page in one burst, a few microseconds apart, as a scanner's do.
 *
 * Not page.keyboard.type: Playwright sends each key and waits for the browser
 * to take it before sending the next, so on a busy machine its keys came more
 * than the scanner window (35 ms) apart, and the scan was read as typing.
 */
import type { Page } from "@playwright/test";

export async function scan(page: Page, code: string): Promise<void> {
  await page.evaluate((text) => {
    const target = document.activeElement ?? document.body;
    for (const key of [...text, "Enter"]) target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true }));
  }, code);
}
