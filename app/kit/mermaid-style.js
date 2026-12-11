// Postbox’s look for every Mermaid diagram (#2237): a reply’s, a review’s, the side panel’s (diagram.js), and an agent app’s
// (kit.js, postbox.load('mermaid')). Each part is drawn from the page’s tokens, so it follows the theme and, in an app,
// the stage: cards for nodes, as Postbox draws its own (a panel fill, a firm edge, rounded corners), connectors in the
// quieter ink, groups as a recessed region with a small heading, and notes as chips, never Mermaid’s yellow. Amber is
// left out: nothing in a diagram is a control (designs/intent.md, “Visual language”).

// A block, not a function: its consts stay out of the page’s globals, which an app’s own script shares.
{
  const TOKENS = ['bg', 'panel', 'sunk', 'chip', 'line', 'line-strong', 'text', 'dim', 'alert-ink'];

  /** The page’s tokens, by name, as resolved here: a stage’s in an app. */
  const tokens = () => {
    const css = getComputedStyle(document.documentElement);
    return Object.fromEntries(TOKENS.map((k) => [k, css.getPropertyValue(`--${k}`).trim()]));
  };

  /** Mermaid’s colors for nodes and groups, which the other diagram types derive theirs from too. */
  const nodeColors = (t) => ({
    background: t.bg,
    primaryColor: t.panel,
    primaryTextColor: t.text,
    primaryBorderColor: t['line-strong'],
    secondaryColor: t.chip,
    secondaryTextColor: t.text,
    secondaryBorderColor: t['line-strong'],
    tertiaryColor: t.sunk,
    tertiaryTextColor: t.text,
    tertiaryBorderColor: t.line,
    mainBkg: t.panel,
    nodeBorder: t['line-strong'],
    nodeTextColor: t.text,
    textColor: t.text,
    titleColor: t.dim,
    lineColor: t.dim,
    edgeLabelBackground: t.bg,
    clusterBkg: t.sunk,
    clusterBorder: t.line,
  });

  /** A sequence diagram’s: actors as nodes, lifelines quieter than messages, notes and loops as chips. */
  const sequenceColors = (t) => ({
    actorBkg: t.panel,
    actorBorder: t['line-strong'],
    actorTextColor: t.text,
    actorLineColor: t['line-strong'],
    signalColor: t.dim,
    signalTextColor: t.text,
    labelBoxBkgColor: t.chip,
    labelBoxBorderColor: t['line-strong'],
    labelTextColor: t.text,
    loopTextColor: t.dim,
    noteBkgColor: t.chip,
    noteBorderColor: t.line,
    noteTextColor: t.text,
    activationBkgColor: t.chip,
    activationBorderColor: t['line-strong'],
    sequenceNumberColor: t.bg,
  });

  /** A state diagram’s, and an entity-relationship or class diagram’s. */
  const stateColors = (t) => ({
    labelColor: t.text,
    stateLabelColor: t.text,
    stateBkg: t.panel,
    stateBorder: t['line-strong'],
    altBackground: t.chip,
    compositeBackground: t.sunk,
    compositeTitleBackground: t.sunk,
    compositeBorder: t.line,
    transitionColor: t.dim,
    transitionLabelColor: t.dim,
    specialStateColor: t.dim,
    innerEndBackground: t.dim,
    // Entity-relationship and class diagrams.
    attributeBackgroundColorOdd: t.panel,
    attributeBackgroundColorEven: t.sunk,
    classText: t.text,
    errorBkgColor: t.bg,
    errorTextColor: t['alert-ink'],
  });

  /**
   * What Mermaid’s colors can’t say: shapes, strokes and type. Mermaid scopes it to the diagram’s own id. Postbox’s
   * `.label` (small, uppercase, spaced) is a heading style, and Mermaid names every node’s text `.label` too, so a
   * diagram’s text is set back to plain words here first. Mermaid escapes “>” in this text, so no selector uses it.
   * Only lines whose arrowheads keep their own size are drawn heavier: an ER, class or sequence diagram’s markers grow
   * with their line’s width, and an ER’s “zero” circle then slid under the relationship’s name.
   */
  const PLAIN = `
      .label, .nodeLabel, .edgeLabel, .cluster-label { text-transform: none; letter-spacing: normal; }
      .label { font-size: 13px; }`;
  const css = (t) => `${PLAIN}
      .edgeTerminals .edgeLabel { font-size: 12px; }
      .edgeTerminals foreignObject { overflow: visible; }
      .node .nodeLabel, .actor tspan, .er.entityLabel { font-weight: 500; }
      .node rect.label-container, rect.actor, rect.note, rect.er.entityBox { rx: 8px; ry: 8px; }
      .cluster rect, .statediagram-cluster rect.outer, .statediagram-cluster rect.inner { rx: 10px; ry: 10px; }
      .cluster-label .nodeLabel, .cluster-label span, .statediagram-cluster .cluster-label span {
        text-transform: uppercase; letter-spacing: .06em; font-size: 12px; font-weight: 600; color: ${t.dim}; fill: ${t.dim};
      }
      .flowchart-link, .transition { stroke-width: 1.5px; }
      .edgeLabel, .edgeLabel p, .labelBkg { background-color: ${t.bg}; }
      .edgeLabel rect, .er.relationshipLabelBox { opacity: 1; fill: ${t.bg}; }
      .edgeLabel span, .edgeLabel p, .er.relationshipLabel { color: ${t.dim}; fill: ${t.dim}; }
      .edgeLabel p { padding: 0 4px; }
      .actor-line { stroke-dasharray: 2 4; }
      .loopLine { stroke: ${t['line-strong']}; stroke-dasharray: 3 3; }
      .labelText, .labelText tspan { fill: ${t.dim}; font-size: 12px; font-weight: 600; }
      .loopText, .loopText tspan { fill: ${t.dim}; }
      .statediagram-cluster rect.inner { fill: ${t.sunk}; stroke: none; }
      text.er.entityLabel[id*=-attr-] { font-size: 12px !important; }
      marker circle[fill=white] { fill: ${t.bg}; stroke: ${t.dim}; }
      .note-edge { stroke: ${t['line-strong']}; stroke-dasharray: 2 3; }
    `;

  /** Mermaid’s settings for a diagram in Postbox’s look, read from the page’s tokens now. */
  const config = () => {
    const t = tokens();
    return {
      theme: 'base',
      fontFamily: getComputedStyle(document.body).fontFamily,
      // Mermaid’s own default is 16 px, which a sequence diagram’s messages and notes take from here.
      fontSize: 13,
      themeVariables: {
        ...nodeColors(t),
        ...sequenceColors(t),
        ...stateColors(t),
        fontSize: '13px',
        darkMode: document.documentElement.dataset.theme !== 'light',
      },
      themeCSS: css(t),
      // Room around each label, so text never meets its box’s edge (the visual bar: no text crammed in boxes).
      flowchart: { curve: 'basis', padding: 16, nodeSpacing: 44, rankSpacing: 52 },
      sequence: {
        height: 44,
        boxMargin: 10,
        noteMargin: 12,
        messageMargin: 36,
        actorFontWeight: 500,
      },
      // An entity’s attributes are set at 0.85 of its name’s size, under the 12 px floor; the style sets them at 12.
      er: { fontSize: 13, minEntityHeight: 48, entityPadding: 16, stroke: t.dim, fill: t.panel },
    };
  };

  /**
   * An app’s settings over Postbox’s look, from the tokens as they are now. An app that names its own theme or colors
   * keeps them, with its text still in plain words; other settings it passes are added to Postbox’s.
   */
  const forApp = (options) => {
    const own = (options.theme && options.theme !== 'base') || options.themeVariables;
    const base = own ? {} : config();
    const merged = { ...base, ...options, themeCSS: `${base.themeCSS ?? PLAIN}${options.themeCSS ?? ''}` };
    if (!own) for (const k of ['flowchart', 'sequence', 'er']) merged[k] = { ...base[k], ...options[k] };
    return merged;
  };

  /**
   * An app’s Mermaid starts in Postbox’s look and keeps it: each draw reads the tokens again, so a diagram an app
   * draws again after a light or dark switch takes the new theme, as the kit’s tokens do.
   */
  const adopt = (mermaid) => {
    const init = mermaid.initialize.bind(mermaid);
    let options = {};
    mermaid.initialize = (given = {}) => {
      options = given;
      return init(forApp(options));
    };
    for (const name of ['render', 'run']) {
      const draw = mermaid[name].bind(mermaid);
      mermaid[name] = (...args) => {
        init(forApp(options));
        return draw(...args);
      };
    }
    init(forApp(options));
    return mermaid;
  };

  window.pbMermaid = { config, adopt };
}
