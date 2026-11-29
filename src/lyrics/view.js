'use strict';

(function () {

  /**
   * The lyrics widget's renderer.
   *
   * Shared by the lyrics window and the dashboard's previews, so what the
   * dashboard shows is what lands on the desktop. The caller feeds it lyrics
   * (see src/main/lyrics.js) and, every frame, where the song is; the view
   * works out which line is being sung and how far into it, and each style
   * turns that into DOM with CSS doing the motion.
   *
   *   const view = WeyvLyrics.create(host);
   *   view.configure(settings, artTheme);   // artTheme: colours from the cover, or null
   *   view.load(lyrics);                    // lyrics: { lines } | null
   *   view.message(title, detail);          // a quiet note instead of lyrics
   *   view.frame(positionMs);               // every frame; null when nothing is playing
   *   view.pulse(strength);                 // a kick
   *
   * All styling goes through classes and CSS custom properties set from
   * script: the pages forbid inline style attributes, but CSSOM writes are
   * allowed.
   */

  const { CLOCK_FONTS, LYRICS_MOTIONS, themeById } = window.PulsePresets;
  const MOTIONS = LYRICS_MOTIONS.map((motion) => motion.id).filter((id) => id !== 'none');

  // Silences at least this long clear the widget until the singing starts
  // again; shorter ones leave the last line up.
  const GAP_MS = 4500;
  // How long a line takes to sing, roughly, when nothing says otherwise.
  const MS_PER_CHAR = 62;
  const MIN_LINE_MS = 1600;

  /* -------------------------------------------------------------- helpers */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function fontById(id) {
    return CLOCK_FONTS.find((f) => f.id === id) || CLOCK_FONTS[0];
  }

  const clamp01 = (value) => Math.max(0, Math.min(1, value));

  /** The colours the words are painted with, whatever the colour mode. */
  function palette(config, artTheme) {
    // Matching a visualizer that is set to Album colours means the cover's colours too.
    const followsArt = config.lyricsColorMode === 'art' || (config.lyricsColorMode === 'widget' && config.theme === 'art');
    if ((followsArt || config.moodSync) && artTheme) {
      return { stops: artTheme.stops, solid: artTheme.stops[1] || artTheme.stops[0], glow: artTheme.glow };
    }
    if (config.lyricsColorMode === 'widget' || config.lyricsColorMode === 'art') {
      const theme = themeById(config.theme, config.accent);
      return { stops: theme.stops, solid: theme.stops[1] || theme.stops[0], glow: theme.glow };
    }
    if (config.lyricsColorMode === 'gradient') {
      const stops = (config.lyricsGradient || []).slice(0, 2);
      if (stops.length === 2) return { stops, solid: stops[0], glow: stops[1] };
    }
    const colour = config.lyricsColor || '#ffffff';
    return { stops: null, solid: colour, glow: colour };
  }

  /* ------------------------------------------------------------- timeline */

  /**
   * Turn lyrics into timed lines: each runs until the next one starts, unless
   * a long silence follows, in which case it ends soon after it is sung and
   * nothing is shown until the singing starts again. Nothing is shown before
   * the first line either. Words get start times spread through the line,
   * since LRC only times lines.
   */
  function prepare(lyrics) {
    if (!lyrics || !lyrics.lines || !lyrics.lines.length) return [];

    const lines = lyrics.lines.map((line) => ({ time: line.time, text: line.text }));

    const items = [];
    const push = (item) => {
      if (item.end - item.start > 0) items.push(item);
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const next = i + 1 < lines.length ? lines[i + 1].time : Infinity;
      // An empty line is how LRC marks the singing stopping.
      if (!line.text) continue;
      const sung = Math.max(MIN_LINE_MS, 700 + line.text.length * MS_PER_CHAR);
      const naturalEnd = line.time + sung * 1.35;
      let end = next;
      if (next === Infinity) end = naturalEnd + 1500;
      else if (next - naturalEnd >= GAP_MS) end = naturalEnd;
      push({
        kind: 'line',
        index: i,
        start: line.time,
        end,
        sung: Math.min(sung, end - line.time),
        text: line.text,
        words: splitWords(line.text, line.time, Math.min(sung, end - line.time)),
        next: nextText(lines, i),
      });
    }
    return items;
  }

  function nextText(lines, i) {
    for (let j = i + 1; j < lines.length; j++) if (lines[j].text) return lines[j].text;
    return '';
  }

  function splitWords(text, start, sung) {
    const words = text.split(' ').filter(Boolean);
    const total = words.reduce((sum, word) => sum + word.length + 1, 0);
    let before = 0;
    return words.map((word) => {
      const at = start + sung * 0.92 * (before / total);
      before += word.length + 1;
      return { text: word, start: at };
    });
  }

  /** The item playing at `t`, or null past the end. Items are few; a scan is fine. */
  function itemAt(items, t) {
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].start <= t) return t < items[i].end ? items[i] : null;
    }
    return null;
  }

  /* -------------------------------------------------------------- pieces */

  /** Words as spans, with the spaces between them as plain text. */
  function wordNodes(item) {
    const line = el('div', 'lyr-line');
    item.words.forEach((word, i) => {
      if (i) line.append(' ');
      const span = el('span', 'lyr-w', word.text);
      span.dataset.start = String(word.start);
      line.append(span);
    });
    return line;
  }

  /** Light up the words that have been reached. */
  function markWords(node, t) {
    for (const span of node.querySelectorAll('.lyr-w')) {
      span.classList.toggle('is-on', t >= Number(span.dataset.start));
    }
  }

  /**
   * Shrink a node's text until it fits in the box. Starts from the style's
   * size every time, so a short line after a long one goes back up.
   */
  function fit(node, root, maxLines) {
    const width = root.clientWidth * 0.94;
    const height = root.clientHeight * 0.9;
    let scale = 1;
    node.style.setProperty('--fit', '1');
    for (let i = 0; i < 12; i++) {
      const lineHeight = parseFloat(getComputedStyle(node).fontSize) * 1.15;
      const tooWide = node.scrollWidth > width + 1;
      const tooTall = node.offsetHeight > height + 1 || (maxLines && node.offsetHeight > lineHeight * maxLines + 2);
      if (!tooWide && !tooTall) break;
      scale *= 0.88;
      node.style.setProperty('--fit', String(scale));
    }
  }

  /** Remove a node once its exit transition has had time to play. */
  function retire(node, ms) {
    node.classList.add('is-out');
    setTimeout(() => node.remove(), ms);
  }

  /* --------------------------------------------------------------- styles */

  /*
   * Each style: mount(root) once; enter(item, root) when the item changes
   * (item is null for nothing, which shows nothing); update(t, item, root)
   * every frame. `item` is a line or a { kind: 'message' }.
   */

  /** Common to the one-line styles: the current thing in a slot, crossfaded. */
  function slotStyle({ build, update, lines = 2, outMs = 600 }) {
    return {
      mount(root) {
        this.slot = el('div', 'lyr-slot');
        root.append(this.slot);
        this.node = null;
      },
      enter(item, root) {
        if (this.node) retire(this.node, outMs);
        this.node = null;
        if (!item) return;
        this.node = item.kind === 'message' ? messageNode(item) : build(item);
        this.slot.append(this.node);
        if (item.kind === 'line') fit(this.node, root, lines);
        // Next frame, so the entrance transition runs from the start state.
        const node = this.node;
        requestAnimationFrame(() => node.classList.add('is-in'));
      },
      update(t, item) {
        if (this.node && item && item.kind === 'line') update(this.node, item, t);
      },
    };
  }

  function messageNode(item) {
    const node = el('div', 'lyr-message');
    node.append(el('div', 'lyr-message__title', item.title));
    if (item.detail) node.append(el('div', 'lyr-message__detail', item.detail));
    return node;
  }

  /** How much of two boxes coincide, in square pixels. */
  function overlap(a, b) {
    const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return across > 0 && down > 0 ? across * down : 0;
  }

  /** A word whose letters are spans, so each one can move on its own. */
  function letterWord(word) {
    const span = el('span', 'lyr-w');
    [...word.text].forEach((char, i) => {
      const letter = el('span', 'lyr-c', char);
      letter.style.setProperty('--i', String(i));
      span.append(letter);
    });
    span.dataset.start = String(word.start);
    return span;
  }

  /**
   * Break a line into the few words shown at a time by Pop: two short words
   * together, a long word on its own.
   */
  function chunks(item) {
    const out = [];
    for (const word of item.words) {
      const last = out[out.length - 1];
      if (last && last.count < 2 && last.text.length + word.text.length < 11) {
        last.text += ` ${word.text}`;
        last.count++;
      } else {
        out.push({ text: word.text, start: word.start, count: 1 });
      }
    }
    return out;
  }

  /**
   * A column of every line that glides up as the song moves on, the current
   * line lit word by word and the rest dimmed and softly out of focus. Flow
   * and Stack share it; `className` is how Stack sets its own look.
   */
  function columnStyle(className) {
    return {
      mount(root) {
        this.column = el('div', `lyr-column ${className}`.trim());
        root.append(this.column);
        this.nodes = new Map();
        this.items = null;
        this.message = null;
      },
      build(items) {
        this.column.textContent = '';
        this.nodes.clear();
        for (const item of items) {
          const node = wordNodes(item);
          for (const span of node.querySelectorAll('.lyr-w')) span.classList.add('is-on');
          node.classList.add('lyr-row');
          this.column.append(node);
          this.nodes.set(item, node);
        }
        this.items = items;
      },
      enter(item, root, items) {
        if (items !== this.items) this.build(items || []);
        if (this.message) retire(this.message, 500);
        this.message = null;
        if (item && item.kind === 'message') {
          this.message = messageNode(item);
          this.message.classList.add('lyr-float');
          root.append(this.message);
          requestAnimationFrame(() => this.message && this.message.classList.add('is-in'));
        }

        const current = item ? this.nodes.get(item) : null;
        const order = [...this.nodes.values()];
        const at = current ? order.indexOf(current) : -1;
        order.forEach((node, i) => {
          node.classList.toggle('is-current', node === current);
          // Rows further from the current one fade and blur more.
          node.style.setProperty('--d', String(at < 0 ? 3 : Math.min(4, Math.abs(i - at))));
          if (node !== current) for (const span of node.querySelectorAll('.lyr-w')) span.classList.add('is-on');
        });
        this.column.classList.toggle('is-empty', !current);
        if (current) {
          // Centre the current row in the box.
          const middle = current.offsetTop + current.offsetHeight / 2;
          this.column.style.setProperty('--y', `${-middle}px`);
        }
      },
      update(t, item) {
        const node = item ? this.nodes.get(item) : null;
        if (node) markWords(node, t);
      },
    };
  }

  const STYLES = {
    /* Flow: the whole song gliding up, the current line lit word by word. */
    flow: columnStyle(''),

    /*
     * Stack: the column up close. The current line is big and bright and its
     * words spring up as they are sung; only the lines either side of it show,
     * small and blurred, and everything glides up with a little overshoot.
     */
    stack: columnStyle('lyr-stack'),

    /*
     * Word reel: the song as a column of single words that rolls like a drum,
     * one word per beat of the singing. The word being sung sits big and sharp
     * in the middle; the ones either side tip away, shrink, blur and fade.
     */
    reel: {
      // Rows either side of the current one that get their own depth; the rest are hidden.
      REACH: 5,
      mount(root) {
        this.column = el('div', 'lyr-column lyr-reel');
        root.append(this.column);
        this.rows = [];         // every row, in order
        this.firstRow = new Map(); // item -> index of its first row
        this.items = null;
        this.at = -1;
        this.lit = [];
        this.message = null;
      },
      build(items) {
        this.column.textContent = '';
        this.rows = [];
        this.firstRow.clear();
        for (const item of items) {
          this.firstRow.set(item, this.rows.length);
          item.words.forEach((word, i) => {
            const node = el('div', 'lyr-reel__row', word.text);
            // A little air before each new line keeps the phrasing readable.
            if (i === 0) node.classList.add('is-line-start');
            this.column.append(node);
            this.rows.push({ node, start: word.start });
          });
        }
        this.items = items;
        this.at = -1;
        this.lit = [];
      },
      /** Roll the column so row `at` is centred, and give its neighbours depth. */
      focus(at, root) {
        if (at === this.at) return;
        this.at = at;
        for (const node of this.lit) node.classList.remove('is-near', 'is-current');
        this.lit = [];
        this.column.classList.toggle('is-empty', at < 0);
        if (at < 0) return;

        for (let d = -this.REACH; d <= this.REACH; d++) {
          const row = this.rows[at + d];
          if (!row) continue;
          row.node.classList.add(d === 0 ? 'is-current' : 'is-near');
          row.node.style.setProperty('--s', String(d));
          row.node.style.setProperty('--a', String(Math.abs(d)));
          this.lit.push(row.node);
        }
        const current = this.rows[at].node;
        // A long word shrinks to fit the width rather than running off the edge.
        current.style.setProperty('--fit', '1');
        const room = root.clientWidth * 0.92;
        if (current.scrollWidth > room) current.style.setProperty('--fit', String(room / current.scrollWidth));
        this.column.style.setProperty('--y', `${-(current.offsetTop + current.offsetHeight / 2)}px`);
      },
      enter(item, root, items) {
        if (items !== this.items) this.build(items || []);
        if (this.message) retire(this.message, 500);
        this.message = null;
        if (item && item.kind === 'message') {
          this.message = messageNode(item);
          this.message.classList.add('lyr-float');
          root.append(this.message);
          requestAnimationFrame(() => this.message && this.message.classList.add('is-in'));
        }
        this.root = root;
        if (!item || item.kind === 'message') this.focus(-1, root);
        else this.focus(this.firstRow.get(item), root);
      },
      update(t, item) {
        if (!item || item.kind !== 'line') return;
        // The last word of this line that has been reached.
        let at = this.firstRow.get(item);
        while (at + 1 < this.rows.length && this.rows[at + 1].start <= t && at + 1 < this.firstRow.get(item) + item.words.length) at++;
        this.focus(at, this.root);
      },
    },

    /*
     * Cinematic: one line at a time, each word drifting up out of a blur as
     * it is sung, the whole line slowly pushing in; it leaves the same way.
     */
    cinema: slotStyle({
      build: (item) => wordNodes(item),
      update(node, item, t) {
        markWords(node, t);
        node.style.setProperty('--z', String(clamp01((t - item.start) / Math.max(1, item.end - item.start))));
      },
      lines: 3,
      outMs: 700,
    }),

    /*
     * Kinetic: the words of the line stack up as they are sung, sized by how
     * much they weigh, the longest one biggest and every few set in outline.
     */
    kinetic: slotStyle({
      build(item) {
        const node = el('div', 'lyr-line lyr-kinetic');
        const longest = Math.max(...item.words.map((w) => w.text.length));
        item.words.forEach((word, i) => {
          const span = el('span', 'lyr-w', word.text);
          const weight = word.text.length / longest;
          span.style.setProperty('--k', (0.68 + 0.62 * Math.pow(weight, 1.4)).toFixed(3));
          span.style.setProperty('--r', `${((i % 3) - 1) * 4}deg`);
          if (word.text.length === longest) span.classList.add('is-hero');
          else if (i % 4 === 2 && word.text.length > 2) span.classList.add('is-outline');
          span.dataset.start = String(word.start);
          node.append(span);
        });
        return node;
      },
      update: (node, item, t) => markWords(node, t),
      lines: 4,
      outMs: 450,
    }),

    /*
     * Typewriter: the line types itself out as it is sung, behind a blinking
     * caret, with the line before it fading above.
     */
    typewriter: {
      mount(root) {
        this.slot = el('div', 'lyr-slot lyr-slot--type');
        root.append(this.slot);
        this.node = null;
        this.previous = '';
      },
      enter(item, root) {
        if (this.node) retire(this.node, 300);
        this.node = null;
        if (!item) {
          // After a silence the next line starts on a clean page.
          this.previous = '';
          return;
        }
        if (item.kind === 'message') {
          this.node = messageNode(item);
        } else {
          this.node = el('div', 'lyr-type');
          if (this.previous) this.node.append(el('div', 'lyr-type__before', this.previous));
          const line = el('div', 'lyr-line lyr-type__line');
          this.typed = el('span', 'lyr-type__typed');
          this.rest = el('span', 'lyr-type__rest', item.text);
          line.append(this.typed, el('span', 'lyr-caret'), this.rest);
          this.node.append(line);
          this.previous = item.text;
        }
        this.slot.append(this.node);
        if (item.kind === 'line') fit(this.node, root, 3);
        const node = this.node;
        requestAnimationFrame(() => node.classList.add('is-in'));
      },
      update(t, item) {
        if (!this.node || !item || item.kind !== 'line') return;
        // Typed out over the first part of the line, so it keeps up with the singer.
        const count = Math.round(item.text.length * clamp01((t - item.start) / Math.max(1, item.sung * 0.85)));
        if (this.typed.textContent.length !== count) {
          this.typed.textContent = item.text.slice(0, count);
          this.rest.textContent = item.text.slice(count);
        }
      },
    },

    /*
     * Neon: the whole line switches on like a sign, letter by letter with a
     * flicker, and hums while it is lit.
     */
    neon: slotStyle({
      build(item) {
        const node = el('div', 'lyr-line lyr-neon');
        item.words.forEach((word, i) => {
          if (i) node.append(' ');
          const span = el('span', 'lyr-w');
          for (const char of word.text) {
            const letter = el('span', 'lyr-neon__c', char);
            letter.style.setProperty('--delay', `${Math.round(Math.random() * 420)}ms`);
            span.append(letter);
          }
          node.append(span);
        });
        return node;
      },
      update() {},
      lines: 3,
      outMs: 260,
    }),

    /*
     * Subtitle: plain and quiet, the current line with the next one waiting
     * underneath.
     */
    subtitle: slotStyle({
      build(item) {
        const node = el('div', 'lyr-sub');
        node.append(el('div', 'lyr-line lyr-sub__now', item.text));
        if (item.next) node.append(el('div', 'lyr-sub__next', item.next));
        return node;
      },
      update() {},
      lines: 4,
      outMs: 320,
    }),

    /*
     * Rise: the whole line waits dimmed and out of focus, and each word's
     * letters rise into place one after another as it is sung.
     */
    rise: slotStyle({
      build(item) {
        const node = el('div', 'lyr-line lyr-rise');
        item.words.forEach((word, i) => {
          if (i) node.append(' ');
          node.append(letterWord(word));
        });
        return node;
      },
      update: (node, item, t) => markWords(node, t),
      lines: 3,
      outMs: 600,
    }),

    /*
     * Pop: a word or two at a time, huge, each one popping in with a bounce
     * and a slight tilt as it is sung, then bursting away for the next.
     */
    pop: {
      mount(root) {
        this.slot = el('div', 'lyr-slot');
        root.append(this.slot);
        this.node = null;
        this.parts = [];
        this.at = -1;
      },
      show(node, root, isLine) {
        if (this.node) retire(this.node, 380);
        this.node = node;
        if (!node) return;
        this.slot.append(node);
        if (isLine) fit(node, root, 2);
        requestAnimationFrame(() => node.classList.add('is-in'));
      },
      enter(item, root) {
        this.root = root;
        this.at = -1;
        this.parts = item && item.kind === 'line' ? chunks(item) : [];
        // A line shows its first words from update, which runs straight after.
        if (!item) this.show(null);
        else if (item.kind === 'message') this.show(messageNode(item), root, false);
      },
      update(t, item) {
        if (item.kind !== 'line' || !this.parts.length) return;
        let at = 0;
        while (at + 1 < this.parts.length && this.parts[at + 1].start <= t) at++;
        if (at === this.at) return;
        this.at = at;
        const node = el('div', 'lyr-line lyr-pop');
        node.append(el('span', 'lyr-w is-on', this.parts[at].text));
        node.style.setProperty('--r', `${(Math.random() * 8 - 4).toFixed(1)}deg`);
        this.show(node, this.root, true);
      },
    },

    /*
     * Karaoke: the whole line, with colour sweeping through each word letter
     * by letter exactly as it is sung.
     */
    karaoke: slotStyle({
      build(item) {
        const node = el('div', 'lyr-line lyr-kara');
        const sungEnd = item.start + item.sung * 0.92;
        item.words.forEach((word, i) => {
          if (i) node.append(' ');
          const span = el('span', 'lyr-w');
          span.append(el('span', 'lyr-kara__base', word.text), el('span', 'lyr-kara__fill', word.text));
          span.dataset.start = String(word.start);
          span.dataset.end = String(i + 1 < item.words.length ? item.words[i + 1].start : sungEnd);
          node.append(span);
        });
        return node;
      },
      update(node, item, t) {
        markWords(node, t);
        for (const span of node.querySelectorAll('.lyr-w')) {
          const start = Number(span.dataset.start);
          const p = clamp01((t - start) / Math.max(1, Number(span.dataset.end) - start)).toFixed(3);
          if (span.dataset.p !== p) {
            span.dataset.p = p;
            span.style.setProperty('--p', p);
          }
        }
      },
      lines: 3,
      outMs: 500,
    }),

    /*
     * Scatter: each word lands in its own random spot as it is sung, at its own
     * size and tilt, and the line's words stay up until the next line clears
     * them. Spots are picked to keep clear of the words already there; when the
     * box is too full for that, whatever the new word lands on makes way.
     */
    scatter: {
      TRIES: 24,
      mount(root) {
        this.layer = el('div', 'lyr-scatter');
        root.append(this.layer);
        this.placed = [];
        this.next = 0;
        this.message = null;
      },
      clear() {
        for (const entry of this.placed) retire(entry.node, 500);
        this.placed = [];
        if (this.message) retire(this.message, 500);
        this.message = null;
      },
      enter(item, root) {
        this.clear();
        this.next = 0;
        if (item && item.kind === 'message') {
          this.message = messageNode(item);
          this.message.classList.add('lyr-float');
          root.append(this.message);
          requestAnimationFrame(() => this.message && this.message.classList.add('is-in'));
        }
      },
      /** A free spot for a box this size, or failing that the least crowded one tried. */
      spot(width, height, boxWidth, boxHeight) {
        const edge = Math.min(boxWidth, boxHeight) * 0.04;
        const roomX = Math.max(0, boxWidth - width - edge * 2);
        const roomY = Math.max(0, boxHeight - height - edge * 2);
        let best = null;
        for (let i = 0; i < this.TRIES; i++) {
          const spot = { x: edge + Math.random() * roomX, y: edge + Math.random() * roomY, width, height };
          const crowd = this.placed.reduce((sum, other) => sum + overlap(spot, other), 0);
          if (!best || crowd < best.crowd) best = { ...spot, crowd };
          if (crowd === 0) break;
        }
        return best;
      },
      place(word, root) {
        const node = el('div', 'lyr-scatter__word');
        node.append(el('span', 'lyr-w is-on', word.text));
        const k = 0.75 + Math.random() * 0.65;
        node.style.setProperty('--k', k.toFixed(3));
        node.style.setProperty('--r', `${(Math.random() * 14 - 7).toFixed(1)}deg`);
        this.layer.append(node);

        // A long word shrinks rather than hanging off the edge of the box.
        const room = root.clientWidth * 0.9;
        if (node.offsetWidth > room) node.style.setProperty('--k', ((k * room) / node.offsetWidth).toFixed(3));

        const spot = this.spot(node.offsetWidth, node.offsetHeight, root.clientWidth, root.clientHeight);
        for (const other of this.placed) if (overlap(spot, other) > 0) retire(other.node, 500);
        this.placed = this.placed.filter((other) => overlap(spot, other) === 0);
        node.style.left = `${spot.x.toFixed(1)}px`;
        node.style.top = `${spot.y.toFixed(1)}px`;
        this.placed.push({ ...spot, node });
        requestAnimationFrame(() => node.classList.add('is-in'));
      },
      update(t, item, root) {
        if (item.kind !== 'line') return;
        while (this.next < item.words.length && item.words[this.next].start <= t) {
          this.place(item.words[this.next], root);
          this.next++;
        }
      },
    },
  };

  /* ------------------------------------------------------------------ view */

  function create(host) {
    const root = el('div', 'lyr');
    host.append(root);

    let style = null;
    let styleId = null;
    let items = [];
    let current;          // the item on screen; undefined forces the next enter
    let message = null;   // { kind: 'message', title, detail } instead of lyrics
    let beat = 0;
    let lastFrame = performance.now();
    let size = { width: 0, height: 0 };

    function useStyle(id) {
      const next = STYLES[id] ? id : 'flow';
      if (next === styleId) return;
      root.textContent = '';
      styleId = next;
      style = Object.create(STYLES[next]);
      root.className = `lyr lyr--${next}`;
      style.mount(root);
      current = undefined;
      applyClasses();
    }

    let config = {};
    let colours = { stops: null, solid: '#ffffff', glow: '#ffffff' };

    function applyClasses() {
      root.classList.toggle('is-gradient', !!colours.stops);
      root.classList.toggle('is-shadow', config.lyricsShadow !== false);
      root.classList.toggle('is-glow', !!config.lyricsGlow);
      root.classList.toggle('is-upper', config.lyricsCase === 'upper');
      root.classList.toggle('is-lower', config.lyricsCase === 'lower');
      root.classList.toggle('is-left', config.lyricsAlign === 'left');
      root.classList.toggle('is-right', config.lyricsAlign === 'right');
      // Motion rides on top of the style; see the end of view.css.
      for (const motion of MOTIONS) root.classList.toggle(`is-motion-${motion}`, config.lyricsMotion === motion);
      root.style.setProperty('--lyr-motion', String(config.lyricsMotionAmount ?? 1));
    }

    function configure(next, artTheme) {
      config = next;
      colours = palette(next, artTheme);
      const font = fontById(next.lyricsFont);
      const vars = root.style;
      vars.setProperty('--lyr-font', font.family);
      vars.setProperty('--lyr-stretch', font.stretch || 'normal');
      vars.setProperty('--lyr-weight', String(next.lyricsWeight || 700));
      vars.setProperty('--lyr-solid', colours.solid);
      vars.setProperty('--lyr-glow', colours.glow);
      vars.setProperty('--lyr-gradient', colours.stops ? `linear-gradient(180deg, ${colours.stops.join(', ')})` : 'none');
      const hadStyle = styleId;
      useStyle(next.lyricsStyle);
      applyClasses();
      // A new font or weight changes every line's size; lay it out again.
      if (hadStyle === styleId) current = undefined;
    }

    function load(lyrics) {
      message = null;
      items = prepare(lyrics);
      current = undefined;
    }

    function showMessage(title, detail) {
      items = [];
      message = title ? { kind: 'message', title, detail: detail || '' } : null;
      current = undefined;
    }

    /** Text size from the box, so the words grow and shrink with it. */
    function measure() {
      const width = root.clientWidth;
      const height = root.clientHeight;
      if (width === size.width && height === size.height) return false;
      size = { width, height };
      const factor = { flow: [0.15, 0.07], reel: [0.24, 0.12], cinema: [0.3, 0.1], kinetic: [0.24, 0.1], typewriter: [0.2, 0.07], neon: [0.28, 0.095], subtitle: [0.2, 0.062], stack: [0.18, 0.066], rise: [0.28, 0.095], pop: [0.42, 0.16], karaoke: [0.24, 0.08], scatter: [0.15, 0.06] }[styleId];
      root.style.setProperty('--lyr-size', `${Math.max(10, Math.min(height * factor[0], width * factor[1]))}px`);
      return true;
    }

    function frame(position) {
      const now = performance.now();
      const step = Math.min(0.1, (now - lastFrame) / 1000);
      lastFrame = now;
      beat = Math.max(0, beat - step * 3.2);
      root.style.setProperty('--beat', config.lyricsBeat === false ? '0' : beat.toFixed(3));

      if (measure()) current = undefined;
      const t = position === null || position === undefined ? null : position;
      const item = message || (t === null ? null : itemAt(items, t));
      if (item !== current) {
        current = item;
        style.enter(item, root, items);
      }
      if (item && t !== null) style.update(t, item, root);
    }

    function pulse(strength) {
      beat = Math.max(beat, Math.min(1, strength || 0.6));
    }

    return { configure, load, message: showMessage, frame, pulse, root };
  }

  window.WeyvLyrics = { create, prepare };
})();
