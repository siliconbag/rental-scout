import type { Page } from "playwright";
export async function arm(page: Page) {
  await page.evaluate(() => {
    const win = window as Window & {
      scoutTouched?: boolean;
      scoutWatch?: AbortController;
      scoutEnter?: boolean;
    };
    win.scoutWatch?.abort();
    win.scoutWatch = new AbortController();
    win.scoutEnter = false;
    win.scoutTouched = false;
    for (const name of [
      "pointerdown",
      "keydown",
      "wheel",
      "paste",
      "touchstart",
      "visibilitychange",
    ]) {
      window.addEventListener(
        name,
        (e) => {
          if (!e.isTrusted || (name === "visibilitychange" && document.hidden))
            return;
          if (
            win.scoutEnter &&
            e instanceof KeyboardEvent &&
            e.key === "Enter"
          ) {
            win.scoutEnter = false;
            return;
          }
          win.scoutTouched = true;
        },
        { capture: true, signal: win.scoutWatch.signal },
      );
    }
  });
}
