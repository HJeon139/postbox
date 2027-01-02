// A card’s picture in parts (designs/architecture/card-pictures.md): a model shrinks one tall picture until its text can’t
// be read, so a tall card is cut across, from its top.

import { CARD_PICTURES } from '../../shared/limits.mjs';

/**
 * A card’s pictures, from its top: how tall the card is and how much of it they show, in px; how many pictures from
 * other sites the browser kept out; and whether some of the card was still loading.
 * @typedef {{ parts: Buffer[], total: number, shown: number, blocked: number, unfinished?: boolean }} CardParts
 */

/** The capture’s own time limit ends these (browser.mjs, captureCard). @param {any} page  the capture page, ready @param {{ blocked: number }} seen @returns {Promise<CardParts>} */
export async function cardParts(page, seen) {
  const box = await page.locator('[data-capture-item]').boundingBox();
  if (!box?.height) throw new Error('The page drew an empty card.');
  const total = Math.ceil(box.height);
  const shown = Math.min(total, CARD_PICTURES.partPx * CARD_PICTURES.parts);
  const parts = [];
  for (let top = 0; top < shown; top += CARD_PICTURES.partPx)
    parts.push(
      await page.screenshot({
        fullPage: true,
        clip: { x: box.x, y: box.y + top, width: box.width, height: Math.min(CARD_PICTURES.partPx, shown - top) },
        animations: 'disabled',
      }),
    );
  const unfinished = (await page.$('[data-capture-unfinished]')) !== null;
  return { parts, total, shown, blocked: seen.blocked, unfinished };
}
