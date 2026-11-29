// Indexed explorable controls and captions for agent apps (#211).
{
  const element = (tag, className, text = '') => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const button = (label, className = 'btn') => {
    const el = element('button', className, label);
    el.type = 'button';
    return el;
  };

  let styled = false;
  const style = () => {
    if (styled) return;
    styled = true;
    const css = element(
      'style',
      '',
      `.pb-explore{display:grid;gap:8px;min-width:0;overflow-wrap:anywhere}
       .pb-explore-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
       .pb-explore input[type=range]{flex:1 1 120px;min-width:0;margin:0;accent-color:var(--accent)}
       .pb-explore input[type=range]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
       .pb-explore .chip{height:auto;min-height:30px;padding-block:4px;max-width:100%;text-align:left;overflow-wrap:anywhere}
       .pb-explore .chip[aria-current=step]{border-color:var(--accent);font-weight:600}
       .pb-explore .btn[aria-disabled=true]{color:var(--dim);opacity:1}
       .pb-explore [hidden]{display:none}
       .pb-explore-caption{margin:0;color:var(--text)}`,
    );
    document.head.append(css);
  };

  const navigation = (steps, setIndex) => {
    const row = element('div', 'pb-explore-row');
    const previous = button('Previous');
    const next = button('Next');
    let index = 0;
    previous.addEventListener('click', () => setIndex(index - 1));
    next.addEventListener('click', () => setIndex(index + 1));
    row.append(previous, next);

    const markers = element('div', 'pb-explore-row');
    const choices = steps.map((step, at) => {
      const choice = button(step.label, 'chip');
      choice.addEventListener('click', () => setIndex(at));
      markers.append(choice);
      return choice;
    });
    const update = (at) => {
      choices[index].removeAttribute('aria-current');
      index = at;
      choices[index].setAttribute('aria-current', 'step');
      previous.setAttribute('aria-disabled', String(index === 0));
      next.setAttribute('aria-disabled', String(index === steps.length - 1));
    };
    const controls = element('div', 'pb-explore');
    controls.append(markers, row);
    return { controls, update, destroy() {} };
  };

  const slider = (label, length) => {
    const range = element('input', '');
    range.type = 'range';
    range.min = '0';
    range.max = String(length - 1);
    range.setAttribute('aria-label', label);
    range.disabled = length === 1;
    return range;
  };

  const playback = (steps, setIndex, label, root, intervalMs, caption) => {
    const controls = element('div', 'pb-explore-row');
    const range = slider(label, steps.length);
    const toggle = button('Play');
    controls.append(range, toggle);

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let index = 0;
    let timer;
    const stop = () => {
      clearTimeout(timer);
      timer = undefined;
      toggle.textContent = 'Play';
      caption.setAttribute('aria-live', 'polite');
    };
    const syncMotion = () => {
      if (motion.matches) stop();
      toggle.hidden = motion.matches || steps.length === 1;
    };
    const tick = () => {
      if (!root.isConnected || motion.matches) return stop();
      const before = index;
      setIndex(before + 1);
      // The app’s callback can restore an earlier step instead of advancing.
      if (index <= before) return stop();
      if (timer !== undefined) timer = setTimeout(tick, intervalMs);
    };
    toggle.addEventListener('click', () => {
      if (timer !== undefined || motion.matches) return stop();
      if (index === steps.length - 1) setIndex(0);
      // Replaying calls onChange synchronously, which can select the final step or replace this control.
      if (!root.isConnected || motion.matches || index === steps.length - 1) return;
      toggle.textContent = 'Pause';
      caption.setAttribute('aria-live', 'off');
      timer = setTimeout(tick, intervalMs);
    });
    range.addEventListener('input', () => {
      stop();
      setIndex(range.valueAsNumber);
    });
    motion.addEventListener('change', syncMotion);
    syncMotion();
    return {
      controls,
      update(at) {
        index = at;
        range.value = String(at);
        range.setAttribute('aria-valuetext', steps[at].label);
        if (at === steps.length - 1 && timer !== undefined) stop();
      },
      destroy() {
        stop();
        motion.removeEventListener('change', syncMotion);
      },
    };
  };

  const instances = new WeakMap();
  const mount = (el, spec, makeControls, fallback) => {
    const list = spec?.steps;
    if (!Array.isArray(list) || !list.length) throw new TypeError('Give the explorable control at least one step.');
    const steps = Array.from(list, (step, at) => ({ label: String(step?.label ?? `Step ${at + 1}`), caption: String(step?.caption ?? '') }));
    const label = String(spec.label || fallback);
    const delay = Number(spec.intervalMs);
    const intervalMs = Number.isFinite(delay) && delay > 0 ? Math.max(100, Math.min(delay, 60_000)) : 1000;
    instances.get(el)?.destroy();
    style();

    const root = element('div', 'pb-explore');
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', label);
    const caption = element('p', 'pb-explore-caption');
    caption.setAttribute('aria-live', 'polite');
    const name = element('strong', '');
    const detail = document.createTextNode('');
    caption.append(name, detail);
    const heading = element('span', 'label', label);
    let index = -1;
    let destroyed = false;
    const setIndex = (value) => {
      if (destroyed || !Number.isFinite(value)) return;
      const at = Math.max(0, Math.min(steps.length - 1, Math.round(value)));
      if (at === index) return;
      index = at;
      view.update(at);
      name.textContent = steps[at].label;
      detail.data = steps[at].caption ? ` — ${steps[at].caption}` : '';
      spec.onChange?.(at, { ...steps[at] });
    };
    const view = makeControls(steps, setIndex, label, root, intervalMs, caption);
    const controller = {
      get index() {
        return index;
      },
      setIndex,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        view.destroy();
        root.remove();
        instances.delete(el);
      },
    };
    instances.set(el, controller);
    root.append(heading, view.controls, caption);
    el.append(root);
    setIndex(Number.isFinite(spec.initial) ? spec.initial : 0);
    return controller;
  };

  window.postbox.ui = {
    scrubber: (el, spec) => mount(el, spec, playback, 'Playback'),
    stepper: (el, spec) => mount(el, spec, navigation, 'Steps'),
  };
}
