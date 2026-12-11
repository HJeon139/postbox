// Postbox’s look for every Mermaid diagram (#2237): a reply’s, a review’s, the side panel’s (diagram.js), and an agent app’s
// (kit.js, postbox.load('mermaid')). Each part is drawn from the page’s tokens, so it follows the theme and, in an app,
// the stage: cards for nodes, as Postbox draws its own (a panel fill, a firm edge, rounded corners), connectors in the
// quieter ink, groups as an edge with a small heading, edge labels on the diagram’s own background, and notes as chips, never Mermaid’s yellow. Amber is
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
    clusterBkg: t.bg,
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
    compositeBackground: t.bg,
    compositeTitleBackground: t.bg,
    compositeBorder: t.line,
    transitionColor: t.dim,
    transitionLabelColor: t.dim,
    specialStateColor: t.dim,
    // Entity-relationship and class diagrams.
    attributeBackgroundColorOdd: t.panel,
    attributeBackgroundColorEven: t.sunk,
    classText: t.text,
    errorBkgColor: t.bg,
    errorTextColor: t['alert-ink'],
  });

  /**
   * What Mermaid’s colors can’t say: shapes, strokes and type. Mermaid scopes it to the diagram’s own id, and escapes
   * “>” in it, so no selector uses one. Postbox’s `.label` (small, uppercase, spaced) is a heading style, and Mermaid
   * names every node’s text `.label` too, so a diagram’s text is set back to plain words first (PLAIN).
   */
  const PLAIN = `
      .label, .nodeLabel, .edgeLabel, .cluster-label { text-transform: none; letter-spacing: normal; }
      .label { font-size: 13px; }`;
  const css = (t) => `${PLAIN}
      .node .nodeLabel, .actor tspan { font-weight: 500; }
      rect.actor, rect.note, rect.er.entityBox, .statediagram-state rect.label-container { rx: 8px; ry: 8px; }
      .node.default rect.label-container:not([rx]) { rx: 4px; ry: 4px; }
      .node.default rect.label-container[rx="5"] { rx: 14px; ry: 14px; }
      .cluster rect, .statediagram-cluster rect.outer { rx: 10px; ry: 10px; stroke: ${t.line}; }
      .cluster-label .nodeLabel, .cluster-label span {
        text-transform: uppercase; letter-spacing: .06em; font-size: 12px; font-weight: 600; color: ${t.dim};
      }
      .statediagram-cluster.statediagram-cluster rect.inner { stroke: none; fill: none; }
      .labelBkg, .edgeLabel .label span { background: ${t.bg}; }
      .edgeLabel .label rect, .er.relationshipLabelBox { fill: ${t.bg}; }
      .flowchart-link, .transition { stroke-width: 1.5px; }
      .edgeLabel span, .edgeLabel p, .er.relationshipLabel { color: ${t.dim}; fill: ${t.dim}; }
      .edgeLabel p { padding: 0 4px; }
      .edgeTerminals .edgeLabel { font-size: 12px; }
      .edgeTerminals foreignObject { overflow: visible; }
      .actor-line { stroke-dasharray: 2 4; }
      .sequenceNumber { font-family: inherit; }
      text.er.entityLabel[id*=-attr-] { font-size: 12px !important; }
      marker circle[fill=white] { fill: ${t.bg}; stroke: ${t.dim}; }
    `;
  // A flowchart’s shape is its meaning, and Mermaid marks it by the rect’s own rx: none for a rectangle “[ ]”, 5 for a
  // rounded one “( )”, half its height for a stadium “([ ])”. Each keeps its own corners, a rectangle’s crisp and a
  // rounded one’s plainly round, so the three stay apart; other diagrams’ boxes are 8 px cards.
  // Only flowchart and state lines are drawn heavier: their arrowheads keep their own size. An ER, class or sequence
  // diagram’s markers grow with their line’s width, and an ER’s “zero” circle then slid under the relationship’s name.
  // A group is marked by its edge and its heading, not a fill, and every edge label sits on the diagram’s background:
  // on a filled group, or on a class diagram’s panel or an ER diagram’s sunk box, it showed as a box. A composite
  // state’s inner rect is left unfilled too, or its square corners notch the group’s rounded edge.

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
      // A sequence diagram’s actors are cards the height of a node, not Mermaid’s 65 px.
      sequence: { height: 44 },
      // An entity’s attributes are set at 0.85 of its name’s size, under the 12 px floor; the style sets them at 12.
      er: { fontSize: 13, stroke: t.dim, fill: t.panel },
    };
  };

  /**
   * An app’s settings over Postbox’s look, from the tokens as they are now. An app that names its own theme keeps it,
   * with its text still in plain words; other settings it passes replace Postbox’s, and its own style follows Postbox’s.
   */
  const forApp = (options) => {
    const base = options.theme && options.theme !== 'base' ? {} : config();
    return { ...base, ...options, themeCSS: `${base.themeCSS ?? PLAIN}${options.themeCSS ?? ''}` };
  };

  /**
   * An app’s Mermaid starts in Postbox’s look and keeps it: on each light or dark switch it takes the new tokens before
   * the app hears the switch, so a diagram the app draws again, by any of Mermaid’s calls, is in the new theme.
   * `onThemeFirst` is the kit’s: it adds a listener that runs before the app’s own, even ones added earlier.
   */
  const adopt = (mermaid, onThemeFirst) => {
    const init = mermaid.initialize.bind(mermaid);
    let options = {};
    mermaid.initialize = (given = {}) => {
      options = given;
      return init(forApp(options));
    };
    init(forApp(options));
    onThemeFirst(() => init(forApp(options)));
    return mermaid;
  };

  window.pbMermaid = { config, adopt };
}
