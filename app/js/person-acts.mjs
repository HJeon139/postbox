// How often the person has pressed a key or the pointer, for a jump or a key whose work lands later: one that lands
// after they went on to something else leaves the keyboard where it is. A key held down counts once. A key or a press
// inside a frame (an agent’s app) never reaches this window, which hears only that focus left it: that counts too, or
// the jump took the keyboard out of the app being typed in.

let count = 0;
addEventListener('keydown', (e) => e.repeat || count++, true);
addEventListener('pointerdown', () => count++, true);
addEventListener('blur', () => count++);

/** How many times the person has acted so far. */
export const acts = () => count;
