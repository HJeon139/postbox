import { $$ } from './dom.mjs';

export function refreshDiagramThemes(theme) {
  /** @type {HTMLIFrameElement[]} */ ($$('.diagram iframe')).forEach((f) => {
    f.src = f.src.replace(/theme=\w+/, `theme=${theme()}`);
  });
}
