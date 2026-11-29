'use strict';

(function () {
  /**
   * What the information widgets show: Now playing, Listening stats, Calendar
   * and Weather. Built from plain DOM into a host element, and shared by the
   * desktop widget (info.js) and the dashboard's previews.
   *
   *   const card = WeyvInfoCards.create('player', host);
   *   card.settings(s); card.nowPlaying(state); card.timeline(t);
   *   card.stats(summary); card.weather(forecast); card.tick(now);
   *
   * Every method is optional for a kind that has no use for it. Sizes are in
   * container units, so the card scales with its box.
   */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgIcon(path) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', path);
    svg.append(p);
    return svg;
  }

  const ICONS = {
    previous: 'M7 6v12M18 6l-8 6 8 6z',
    next: 'M17 6v12M6 6l8 6-8 6z',
    play: 'M8 5.5v13l11-6.5z',
    pause: 'M8 5.5v13M16 5.5v13',
  };

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function duration(seconds) {
    const minutes = Math.round((seconds || 0) / 60);
    if (minutes < 60) return `${minutes}m`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }

  /* ----------------------------------------------------------- now playing */

  function player(host) {
    const root = el('div', 'np');
    const art = el('div', 'np__art');
    const image = el('img');
    image.alt = '';
    art.append(image);
    const body = el('div', 'np__body');
    const title = el('div', 'np__title');
    const titleText = el('span', 'np__title-text');
    const eq = el('div', 'np__eq');
    for (let i = 0; i < 5; i++) {
      eq.append(el('span', 'np__eq-bar'));
    }
    title.append(titleText, eq);
    const artist = el('div', 'np__artist');
    const bar = el('div', 'np__bar');
    const fill = el('div', 'np__fill');
    bar.append(fill);
    const times = el('div', 'np__times');
    const at = el('span', '', '0:00');
    const total = el('span', '', '0:00');
    times.append(at, total);
    const buttons = el('div', 'np__buttons');
    const make = (action, icon, label) => {
      const button = el('button', 'np__button');
      button.type = 'button';
      button.title = label;
      button.dataset.media = action;
      button.append(svgIcon(ICONS[icon]));
      return button;
    };
    const previous = make('previous', 'previous', 'Previous');
    const toggle = make('play-pause', 'pause', 'Play or pause');
    const next = make('next', 'next', 'Next');
    toggle.classList.add('np__button--main');
    buttons.append(previous, toggle, next);
    body.append(title, artist, bar, times, buttons);
    const empty = el('div', 'np__empty', 'Nothing playing');
    const main = el('div', 'np__main');
    main.append(art, body);
    // "Recently played" style: the songs before this one.
    const recent = el('div', 'np__recent');
    const recentHead = el('div', 'np__recenthead', 'Recently played');
    const recentList = el('ol', 'np__recentlist');
    const recentNone = el('div', 'np__recentnone', 'Songs you play will show up here');
    recent.append(recentHead, recentList, recentNone);
    root.append(main, recent, empty);
    host.append(root);

    let state = { playing: false };
    let line = null;
    let recentKey = '';

    function showRecent(list) {
      const songs = Array.isArray(list) ? list : [];
      const key = songs.map((song) => song.title + '\u0000' + song.artist + '\u0000' + (song.art ? song.art.length : 0)).join('');
      if (key === recentKey) return;
      recentKey = key;
      recentNone.hidden = songs.length > 0;
      recentList.replaceChildren(...songs.map((song) => {
        const row = el('li', 'np__song');
        const thumb = el('div', 'np__thumb');
        if (song.art) {
          const img = el('img');
          img.alt = '';
          img.src = song.art;
          thumb.append(img);
        }
        const text = el('div', 'np__songtext');
        text.append(el('div', 'np__songtitle', song.title), el('div', 'np__songartist', song.artist || ''));
        row.append(thumb, text);
        return row;
      }));
    }

    buttons.addEventListener('click', (event) => {
      const button = event.target.closest('[data-media]');
      if (button) window.pulse.mediaCommand(button.dataset.media);
    });
    // The buttons must not start a drag of the box.
    buttons.addEventListener('pointerdown', (event) => event.stopPropagation());

    function showToggle(playing) {
      toggle.replaceChildren(svgIcon(playing ? ICONS.pause : ICONS.play));
    }

    return {
      settings(s) {
        buttons.hidden = s.playerButtons === false;
        root.dataset.style = s.playerStyle || 'bare';
      },
      nowPlaying(next) {
        state = next || { playing: false };
        showRecent(state.recent);
        root.classList.toggle('is-empty', !state.playing);
        root.classList.toggle('is-paused', (state.status || 'Playing') !== 'Playing');
        if (!state.playing) return;
        setText(titleText, state.title || state.app || '');
        setText(artist, state.artist || state.album || '');
        if (state.art) {
          if (image.src !== state.art) image.src = state.art;
          art.hidden = false;
        } else art.hidden = true;
        showToggle((state.status || 'Playing') === 'Playing');
      },
      timeline(next) {
        // The player reports milliseconds, as of `updated`; the card counts in seconds.
        if (!next || !(next.duration > 0)) {
          line = null;
          return;
        }
        const now = Date.now();
        const updated = Number(next.updated);
        // A clock that disagrees with the player's by more than a day is no use.
        const seen = updated > 0 && updated <= now + 2000 && now - updated < 86400000 ? updated : now;
        line = { position: Math.max(0, next.position / 1000), duration: next.duration / 1000, seen };
      },
      tick() {
        const show = !!line && state.playing;
        bar.hidden = !show;
        times.hidden = !show;
        if (!show) return;
        const running = (state.status || 'Playing') === 'Playing';
        const since = running ? (Date.now() - line.seen) / 1000 : 0;
        const position = Math.min(line.duration, line.position + since);
        fill.style.transform = `scaleX(${position / line.duration})`;
        setText(at, clock(position));
        setText(total, clock(line.duration));
      },
    };
  }

  /* ----------------------------------------------------------------- stats */

  function stats(host) {
    const root = el('div', 'st');
    const head = el('div', 'st__head');
    const today = el('div', 'st__big', '0m');
    const todayLabel = el('div', 'st__label', 'listened today');
    head.append(today, todayLabel);
    const chips = el('div', 'st__chips');
    const week = el('div', 'st__chip');
    const streak = el('div', 'st__chip');
    const tracks = el('div', 'st__chip');
    chips.append(week, streak, tracks);
    const chart = el('div', 'st__chart');
    const bars = Array.from({ length: 7 }, () => {
      const col = el('div', 'st__col');
      const barEl = el('div', 'st__colbar');
      const label = el('div', 'st__collabel');
      col.append(barEl, label);
      chart.append(col);
      return { col, barEl, label };
    });
    const top = el('ol', 'st__top');
    root.append(head, chips, chart, top);
    host.append(root);

    return {
      stats(v) {
        if (!v) return;
        setText(today, duration(v.today));
        setText(week, `${duration(v.week)} this week`);
        setText(streak, v.streak === 1 ? '1 day streak' : `${v.streak} day streak`);
        setText(tracks, v.todayTracks === 1 ? '1 song today' : `${v.todayTracks} songs today`);
        const most = Math.max(60, ...v.days.map((d) => d.seconds));
        v.days.forEach((d, i) => {
          bars[i].barEl.style.transform = `scaleY(${Math.max(0.03, d.seconds / most)})`;
          setText(bars[i].label, d.label);
          bars[i].col.classList.toggle('is-today', i === v.days.length - 1);
        });
        top.replaceChildren(...(v.top.length
          ? v.top.map((a) => {
            const item = el('li');
            item.append(el('span', 'st__artist', a.name), el('span', 'st__time', duration(a.seconds)));
            return item;
          })
          : [el('li', 'st__none', 'Top artists show up once you’ve listened a while')]));
      },
    };
  }

  /* -------------------------------------------------------------- calendar */

  function calendar(host) {
    const root = el('div', 'cal');
    const title = el('div', 'cal__title');
    const grid = el('div', 'cal__grid');
    root.append(title, grid);
    host.append(root);
    let shown = '';
    let weekStart = 'mon';

    function build(now) {
      const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${weekStart}`;
      if (key === shown) return;
      shown = key;
      setText(title, now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
      const cells = [];
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      const offset = weekStart === 'sun' ? first.getDay() : (first.getDay() + 6) % 7;
      for (let i = 0; i < 7; i++) {
        const day = new Date(2024, 0, (weekStart === 'sun' ? 7 : 1) + i); // 7 Jan 2024 was a Sunday
        cells.push(el('div', 'cal__dow', day.toLocaleDateString(undefined, { weekday: 'narrow' })));
      }
      for (let i = 0; i < offset; i++) cells.push(el('div', 'cal__day is-blank'));
      const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      for (let d = 1; d <= days; d++) {
        const cell = el('div', 'cal__day', String(d));
        if (d === now.getDate()) cell.classList.add('is-today');
        const dow = new Date(now.getFullYear(), now.getMonth(), d).getDay();
        if (dow === 0 || dow === 6) cell.classList.add('is-weekend');
        cells.push(cell);
      }
      grid.replaceChildren(...cells);
    }

    return {
      settings(s) {
        weekStart = s.calendarWeekStart === 'sun' ? 'sun' : 'mon';
        build(new Date());
      },
      tick() {
        build(new Date());
      },
    };
  }

  /* --------------------------------------------------------------- weather */

  // WMO weather codes, as Open-Meteo reports them.
  const CONDITIONS = [
    [[0], 'Clear', '☀️', '🌙'],
    [[1], 'Mostly clear', '🌤️', '🌙'],
    [[2], 'Partly cloudy', '⛅', '☁️'],
    [[3], 'Overcast', '☁️', '☁️'],
    [[45, 48], 'Fog', '🌫️', '🌫️'],
    [[51, 53, 55, 56, 57], 'Drizzle', '🌦️', '🌧️'],
    [[61, 63, 65, 66, 67, 80, 81, 82], 'Rain', '🌧️', '🌧️'],
    [[71, 73, 75, 77, 85, 86], 'Snow', '🌨️', '🌨️'],
    [[95, 96, 99], 'Thunderstorm', '⛈️', '⛈️'],
  ];

  function condition(code, day = true) {
    const entry = CONDITIONS.find(([codes]) => codes.includes(code)) || CONDITIONS[3];
    return { label: entry[1], icon: day ? entry[2] : entry[3] };
  }

  function weather(host) {
    const root = el('div', 'wx');
    const now = el('div', 'wx__now');
    const icon = el('div', 'wx__icon');
    const temp = el('div', 'wx__temp');
    const side = el('div', 'wx__side');
    const label = el('div', 'wx__label');
    const place = el('div', 'wx__place');
    side.append(label, place);
    now.append(icon, temp, side);
    const days = el('div', 'wx__days');
    const empty = el('div', 'wx__empty', 'Pick a place on the Weather page');
    root.append(now, days, empty);
    host.append(root);

    return {
      weather(v) {
        const ok = v && v.current;
        root.classList.toggle('is-empty', !ok);
        if (!ok) {
          setText(empty, v && v.error === 'offline' ? 'Weather is offline right now' : 'Pick a place on the Weather page');
          return;
        }
        const c = condition(v.current.code, v.current.day);
        setText(icon, c.icon);
        setText(temp, `${Math.round(v.current.temperature)}°`);
        setText(label, `${c.label} · feels ${Math.round(v.current.feelsLike)}°`);
        setText(place, v.stale ? `${v.place} · offline` : v.place);
        days.replaceChildren(...v.days.map((d, i) => {
          const item = el('div', 'wx__day');
          const date = new Date(`${d.date}T12:00:00`);
          item.append(
            el('div', 'wx__dname', i === 0 ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'short' })),
            el('div', 'wx__dicon', condition(d.code).icon),
            el('div', 'wx__drange', `${Math.round(d.high)}° ${Math.round(d.low)}°`),
          );
          return item;
        }));
      },
    };
  }

  /* --------------------------------------------------------- system monitor */

  const SVG = 'http://www.w3.org/2000/svg';
  const MONITOR_HISTORY = 60;
  const METRICS = [
    { id: 'cpu', label: 'CPU', key: 'monitorCpu' },
    { id: 'gpu', label: 'GPU', key: 'monitorGpu' },
    { id: 'ram', label: 'Memory', key: 'monitorRam' },
    { id: 'net', label: 'Network', key: 'monitorNet' },
  ];
  let gradientSeq = 0;

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs || {})) node.setAttribute(name, value);
    return node;
  }

  /**
   * A gradient in the card's two accent colours, for SVG strokes and fills.
   * In the drawing's own units: one sized to the shape vanishes on a flat line.
   */
  function accentGradient(svg, x1, y1, x2, y2) {
    const id = `mon-gradient-${++gradientSeq}`;
    const gradient = svgEl('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1, y1, x2, y2 });
    const from = svgEl('stop', { offset: '0' });
    from.style.stopColor = 'var(--accent)';
    const to = svgEl('stop', { offset: '1' });
    to.style.stopColor = 'var(--accent-2)';
    gradient.append(from, to);
    const defs = svgEl('defs');
    defs.append(gradient);
    svg.append(defs);
    return `url(#${id})`;
  }

  /** 1536 -> "1.5 KB/s", in the units people read speeds in. */
  function speed(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value >= 1048576) return `${(value / 1048576).toFixed(value >= 10485760 ? 0 : 1)} MB/s`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB/s`;
    return `${Math.round(value)} B/s`;
  }

  const gigabytes = (bytes) => {
    const value = bytes / 1073741824;
    return value >= 100 ? String(Math.round(value)) : value.toFixed(1);
  };

  function monitor(host) {
    const root = el('div', 'mon');
    const empty = el('div', 'mon__empty', 'Pick something to show on the System monitor page');
    host.append(root);

    let look = 'bars';
    let shown = '';
    let items = [];
    let samples = [];
    // The network has no ceiling, so its bar and graph scale to the busiest
    // recent second, and never below 1 MB/s so an idle line stays flat.
    const netCeiling = () => Math.max(1048576, ...samples.map((s) => (s.net ? Math.max(s.net.down, s.net.up) : 0)));

    function fraction(id, sample, ceiling) {
      if (!sample) return 0;
      if (id === 'cpu') return sample.cpu / 100;
      if (id === 'gpu') return (sample.gpu || 0) / 100;
      if (id === 'ram') return sample.ram.total ? sample.ram.used / sample.ram.total : 0;
      return sample.net ? sample.net.down / ceiling : 0;
    }

    function text(id, sample) {
      if (!sample) return ['–', ''];
      if (id === 'cpu') return [`${Math.round(sample.cpu)}%`, ''];
      if (id === 'gpu') return [`${Math.round(sample.gpu || 0)}%`, ''];
      if (id === 'ram') {
        return [`${Math.round((sample.ram.used / sample.ram.total) * 100)}%`, `${gigabytes(sample.ram.used)} / ${gigabytes(sample.ram.total)} GB`];
      }
      // A dial has room for the number only.
      const down = speed(sample.net ? sample.net.down : 0);
      return [look === 'rings' ? down : `↓ ${down}`, `↑ ${speed(sample.net ? sample.net.up : 0)}`];
    }

    function build(metrics) {
      items = metrics.map((metric) => {
        const item = { id: metric.id };
        const node = el('div', 'mon__item');
        node.dataset.metric = metric.id;
        item.label = el('span', 'mon__label', metric.label);
        item.value = el('span', 'mon__value', '–');
        item.sub = el('span', 'mon__sub');

        if (look === 'rings') {
          const dial = el('div', 'mon__dial');
          const svg = svgEl('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
          const stroke = accentGradient(svg, 0, 0, 100, 100);
          svg.append(svgEl('circle', { class: 'mon__track', cx: 50, cy: 50, r: 42 }));
          item.arc = svgEl('circle', { class: 'mon__arc', cx: 50, cy: 50, r: 42, stroke, pathLength: 100, 'stroke-dasharray': '0 100' });
          svg.append(item.arc);
          dial.append(svg, item.value);
          node.append(dial, item.label, item.sub);
        } else if (look === 'graphs') {
          const head = el('div', 'mon__head');
          head.append(item.label, item.sub, item.value);
          const svg = svgEl('svg', { class: 'mon__graph', viewBox: '0 0 100 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
          const fill = accentGradient(svg, 0, 40, 0, 0);
          const stroke = accentGradient(svg, 0, 0, 100, 0);
          item.area = svgEl('path', { class: 'mon__area', fill });
          item.line = svgEl('path', { class: 'mon__line', stroke });
          svg.append(item.area, item.line);
          node.append(head, svg);
        } else {
          const head = el('div', 'mon__head');
          head.append(item.label, item.sub, item.value);
          const bar = el('div', 'mon__bar');
          item.fill = el('div', 'mon__fill');
          bar.append(item.fill);
          node.append(head, bar);
        }
        return { ...item, node };
      });
      root.dataset.look = look;
      root.dataset.count = String(items.length);
      root.style.setProperty('--n', String(Math.max(1, items.length)));
      root.replaceChildren(...(items.length ? items.map((item) => item.node) : [empty]));
    }

    function render() {
      const latest = samples[samples.length - 1];
      const ceiling = netCeiling();
      for (const item of items) {
        const [value, sub] = text(item.id, latest);
        setText(item.value, value);
        setText(item.sub, sub);
        const now = Math.min(1, Math.max(0, fraction(item.id, latest, ceiling)));
        if (item.fill) item.fill.style.transform = `scaleX(${now.toFixed(4)})`;
        if (item.arc) item.arc.setAttribute('stroke-dasharray', `${(now * 100).toFixed(2)} 100`);
        if (item.line) {
          // The newest reading sits at the right edge; a short history starts part-way along.
          const points = samples.map((sample, i) => {
            const x = 100 - (samples.length - 1 - i) * (100 / (MONITOR_HISTORY - 1));
            const y = 39 - Math.min(1, Math.max(0, fraction(item.id, sample, ceiling))) * 37;
            return `${x.toFixed(2)},${y.toFixed(2)}`;
          });
          if (points.length < 2) {
            item.line.setAttribute('d', '');
            item.area.setAttribute('d', '');
          } else {
            const first = points[0].split(',')[0];
            item.line.setAttribute('d', `M${points.join('L')}`);
            item.area.setAttribute('d', `M${first},40L${points.join('L')}L100,40Z`);
          }
        }
      }
    }

    function layout(s) {
      const latest = samples[samples.length - 1];
      // A reading this PC can't give (no GPU counters, helper missing) has no row.
      const metrics = METRICS.filter((metric) => {
        if (s[metric.key] === false) return false;
        if (!latest) return true;
        if (metric.id === 'gpu') return latest.gpu !== null && latest.gpu !== undefined;
        if (metric.id === 'net') return !!latest.net;
        return true;
      });
      const key = `${look}:${metrics.map((metric) => metric.id).join()}`;
      if (key !== shown) {
        shown = key;
        build(metrics);
      }
    }

    let config = {};

    return {
      settings(s) {
        config = s;
        look = ['bars', 'graphs', 'rings'].includes(s.monitorLook) ? s.monitorLook : 'bars';
        layout(s);
        render();
      },
      /** One new reading, or the whole history when a window has just opened. */
      monitor(value) {
        if (Array.isArray(value)) samples = value.slice(-MONITOR_HISTORY);
        else if (value) {
          // The dashboard hands over the same reading more than once.
          const last = samples[samples.length - 1];
          if (last && last.at === value.at) return;
          samples.push(value);
          if (samples.length > MONITOR_HISTORY) samples.shift();
        }
        layout(config);
        render();
      },
    };
  }

  const KINDS = { player, stats, calendar, weather, monitor };

  window.WeyvInfoCards = {
    create(kind, host) {
      return KINDS[kind](host);
    },
    condition,
  };
})();
