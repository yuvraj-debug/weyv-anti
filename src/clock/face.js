'use strict';

(function () {

  /**
   * The desktop clock's face.
   *
   * Shared by the clock window and the dashboard preview, so what the dashboard
   * shows is exactly what lands on the desktop. `render` rebuilds the face from
   * scratch; it runs once a second over a handful of nodes, which is cheaper
   * than it sounds and keeps every style free of update bookkeeping.
   *
   * All styling goes through CSS custom properties set from script: the pages
   * forbid inline style attributes, but CSSOM writes are allowed.
   */

  const { CLOCK_FONTS, themeById } = window.PulsePresets;

  const SVG = 'http://www.w3.org/2000/svg';
  // The base text size at a scale of 1; every style sizes itself from this.
  const BASE_PX = 64;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function fontById(id) {
    return CLOCK_FONTS.find((f) => f.id === id) || CLOCK_FONTS[0];
  }

  /** The colours the face is painted with, whatever the colour mode. */
  function palette(config) {
    if (config.clockColorMode === 'widget') {
      const theme = themeById(config.theme, config.accent);
      return { stops: theme.stops, solid: theme.stops[1] || theme.stops[0], glow: theme.glow };
    }
    if (config.clockColorMode === 'gradient') {
      const stops = (config.clockGradient || []).slice(0, 2);
      if (stops.length === 2) return { stops, solid: stops[0], glow: stops[0] };
    }
    const colour = config.clockColor || '#ffffff';
    return { stops: null, solid: colour, glow: colour };
  }

  function timeParts(now, config) {
    const hours = now.getHours();
    return {
      hours: config.clock24h ? pad(hours) : String(hours % 12 || 12),
      minutes: pad(now.getMinutes()),
      seconds: pad(now.getSeconds()),
      meridiem: config.clock24h ? '' : hours < 12 ? 'AM' : 'PM',
    };
  }

  function dateText(now, config) {
    return config.clockDateStyle === 'short'
      ? now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
      : now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }

  /* ------------------------------------------------------------------ styles */

  function digital(host, now, config) {
    const t = timeParts(now, config);
    const time = el('div', 'clockface__time clockface__ink');
    time.append(t.hours + ':' + t.minutes);
    if (config.clockSeconds) time.append(el('span', 'clockface__seconds', ':' + t.seconds));
    if (t.meridiem) time.append(el('span', 'clockface__meridiem', t.meridiem));
    host.append(time);
    if (config.clockDate) host.append(el('div', 'clockface__date clockface__ink', dateText(now, config)));
  }

  function stacked(host, now, config) {
    const t = timeParts(now, config);
    if (config.clockDate) host.append(el('div', 'clockface__date clockface__ink', dateText(now, config)));
    host.append(el('div', 'clockface__stack clockface__ink', t.hours));
    host.append(el('div', 'clockface__stack clockface__ink', t.minutes));
    if (config.clockSeconds) host.append(el('div', 'clockface__stack-seconds clockface__ink', t.seconds));
  }

  function minimal(host, now, config) {
    const t = timeParts(now, config);
    let text = t.hours + ':' + t.minutes;
    if (config.clockSeconds) text += ':' + t.seconds;
    if (t.meridiem) text += ' ' + t.meridiem;
    if (config.clockDate) text += '  ·  ' + dateText(now, config);
    host.append(el('div', 'clockface__line clockface__ink', text));
  }

  const HOUR_WORDS = [
    'twelve', 'one', 'two', 'three', 'four', 'five',
    'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  ];

  const MINUTE_WORDS = {
    5: 'five past', 10: 'ten past', 15: 'quarter past', 20: 'twenty past',
    25: 'twenty-five past', 30: 'half past', 35: 'twenty-five to', 40: 'twenty to',
    45: 'quarter to', 50: 'ten to', 55: 'five to',
  };

  /** "It's quarter past ten", to the nearest five minutes. */
  function words(host, now, config) {
    const rounded = Math.round((now.getMinutes() + now.getSeconds() / 60) / 5) * 5;
    // Past the half hour it is "to" the next hour; rounding up to :60 is the
    // next hour on the dot, which the same test covers.
    const hourWord = HOUR_WORDS[(now.getHours() + (rounded > 30 ? 1 : 0)) % 12];
    const minute = rounded % 60;
    const lines = ["It's"];
    if (minute === 0) {
      lines.push(hourWord, "o'clock");
    } else {
      lines.push(MINUTE_WORDS[minute], hourWord);
    }
    lines.forEach((line, i) => {
      const strong = line === hourWord;
      host.append(el('div', 'clockface__word clockface__ink' + (strong ? ' is-strong' : ''), line));
      if (i === 0) host.lastChild.classList.add('is-lead');
    });
    if (config.clockDate) host.append(el('div', 'clockface__date clockface__ink', dateText(now, config)));
  }

  function svg(tag, attrs) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }

  let gradientSeq = 0;

  function analog(host, now, config, colours) {
    const face = svg('svg', { viewBox: '-100 -100 200 200', class: 'clockface__dial' });
    let ink = colours.solid;

    if (colours.stops) {
      const id = 'clock-ink-' + ++gradientSeq;
      // Spanning the whole dial, not each shape: a vertical hand has a
      // zero-width bounding box, which would leave nothing to paint.
      const gradient = svg('linearGradient', {
        id, gradientUnits: 'userSpaceOnUse', x1: '-100', y1: '-100', x2: '100', y2: '100',
      });
      colours.stops.forEach((stop, i) => {
        gradient.append(svg('stop', { offset: String(i / (colours.stops.length - 1)), 'stop-color': stop }));
      });
      const defs = svg('defs', {});
      defs.append(gradient);
      face.append(defs);
      ink = `url(#${id})`;
    }

    // No dial plate, just the marks: the wallpaper is the face.
    const weight = Number(config.clockWeight) || 300;
    const markWidth = 1.5 + (weight - 200) / 140;
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      if (!major && !config.clockSeconds) continue;
      const angle = (i / 60) * Math.PI * 2;
      const inner = major ? (i % 15 === 0 ? 76 : 82) : 88;
      face.append(svg('line', {
        x1: String(Math.sin(angle) * inner),
        y1: String(-Math.cos(angle) * inner),
        x2: String(Math.sin(angle) * 93),
        y2: String(-Math.cos(angle) * 93),
        stroke: ink,
        'stroke-width': String(major ? markWidth * 1.4 : markWidth * 0.5),
        'stroke-linecap': 'round',
        opacity: major ? '1' : '0.5',
      }));
    }

    const h = now.getHours() % 12;
    const m = now.getMinutes();
    const s = now.getSeconds();
    const hand = (degrees, length, width, tail, extra = {}) => {
      const line = svg('line', {
        x1: '0', y1: String(tail), x2: '0', y2: String(-length),
        stroke: ink, 'stroke-width': String(width), 'stroke-linecap': 'round',
        transform: `rotate(${degrees})`,
        ...extra,
      });
      face.append(line);
    };
    hand((h + m / 60) * 30, 46, markWidth * 3.2, 8);
    hand((m + s / 60) * 6, 70, markWidth * 2.2, 10);
    if (config.clockSeconds) hand(s * 6, 80, markWidth * 0.8, 16, { opacity: '0.85' });
    face.append(svg('circle', { cx: '0', cy: '0', r: String(markWidth * 2.4), fill: ink }));

    host.append(face);
    if (config.clockDate) host.append(el('div', 'clockface__date clockface__ink', dateText(now, config)));
  }

  const STYLES = { digital, stacked, minimal, analog, words };

  /* ------------------------------------------------------------------ render */

  /**
   * Paint the face into `host` for the moment `now`. `config` is the full
   * settings object (the widget theme is read from it in 'widget' mode).
   */
  function render(host, config, now) {
    const colours = palette(config);
    const font = fontById(config.clockFont);
    const size = BASE_PX * (Number(config.clockScale) || 1);

    host.className = [
      'clockface',
      'clockface--' + (STYLES[config.clockStyle] ? config.clockStyle : 'digital'),
      'is-' + (config.clockAlign || 'left'),
      colours.stops ? 'is-gradient' : '',
    ].join(' ');

    const style = host.style;
    style.setProperty('--clock-size', size + 'px');
    style.setProperty('--clock-font', font.family);
    style.setProperty('--clock-stretch', font.stretch || 'normal');
    style.setProperty('--clock-weight', String(config.clockWeight || 300));
    style.setProperty('--clock-strong-weight', String(Math.min(900, (Number(config.clockWeight) || 300) + 300)));
    style.setProperty('--clock-tracking', (Number(config.clockTracking) || 0) + 'em');
    style.setProperty('--clock-color', colours.solid);
    style.setProperty(
      '--clock-gradient',
      colours.stops ? `linear-gradient(100deg, ${colours.stops.join(', ')})` : 'none',
    );
    style.opacity = String(config.clockOpacity ?? 1);

    // Shadow and glow are filters on the whole face, so they follow gradient
    // text and the analog dial alike (text-shadow would show through
    // gradient-clipped text).
    const filters = [];
    if (config.clockShadow) filters.push(`drop-shadow(0 ${size * 0.03}px ${size * 0.14}px rgba(0, 0, 0, 0.55))`);
    if (config.clockGlow) filters.push(`drop-shadow(0 0 ${size * 0.18}px ${colours.glow})`);
    style.filter = filters.join(' ');

    host.textContent = '';
    (STYLES[config.clockStyle] || digital)(host, now, config, colours);
  }

  /** Room the shadow and glow need around the face, in pixels. */
  function bleed(config) {
    const size = BASE_PX * (Number(config.clockScale) || 1);
    return Math.ceil(size * (config.clockGlow ? 0.5 : config.clockShadow ? 0.32 : 0.08)) + 4;
  }

  /**
   * A kick: the face swells a touch and brightens, then settles. Added on top
   * of whatever scale and filters the face already has (composite: 'add'), so
   * it works for every style, the analog dial included. `strength` is 0..1.
   */
  function pulse(host, strength) {
    const s = Math.min(1, Math.max(0, strength));
    host.animate(
      [
        { transform: `scale(${1 + 0.045 * s})`, filter: `brightness(${1 + 0.35 * s})` },
        { transform: 'scale(1)', filter: 'brightness(1)' },
      ],
      { duration: 260 + 120 * s, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', composite: 'add' },
    );
  }

  window.WeyvClock = { render, bleed, pulse };
})();
