import type { Page } from "playwright";
import { chat, compare, Hold, type View } from "./sites.ts";

// Both delivery modes re-read the actual conversation before and after the
// atomic claim, after filling the editor and before accepting the echo.
export async function sendVerified(
  page: Page,
  view: View,
  exact: string,
  ensure: () => void,
  claim: () => Promise<{ body: string }>,
  receipt: (id: string) => Promise<unknown>,
) {
  const ch = view.channel;
  const verify = async (draft = "") => {
    ensure();
    // A broker may edit an earlier turn while the model is composing.
    // The latest message alone is insufficient to detect that change.
    const limit = Math.max(12, Math.min(view.turns.length, 42));
    const current = await chat(page, ch, limit);
    if (
      compare(view, current, draft).length ||
      JSON.stringify(view.turns.slice(-limit)) !== JSON.stringify(current.turns)
    )
      throw new Hold("changed");
    ensure();
  };

  await verify();
  const ok = await claim();
  try {
    if (ok.body !== exact) throw new Hold("changed");
    await verify();
    const input = page.locator(view.editor).filter({ visible: true });
    await input.fill(exact, { timeout: 2500 });
    await verify(exact);
    await input.evaluate((el) => {
      const w = window as Window & {
        scoutEnter?: boolean;
        scoutTouched?: boolean;
      };
      if (w.scoutTouched !== false || document.activeElement !== el)
        throw Error("editor changed");
      w.scoutEnter = true;
    });
    ensure();
    await page.keyboard.press("Enter");
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 450));
      ensure();
      const next = await chat(page, ch);
      if (next.draft) continue;
      const delta = compare(view, next);
      if (!delta.length) continue;
      if (
        delta.length !== 1 ||
        delta[0].body !== exact ||
        delta[0].direction !== "out"
      )
        break;

      await receipt(delta[0].externalId);
      return { next, delta };
    }
    throw new Hold("uncertain");
  } catch {
    throw new Hold("uncertain");
  }
}
