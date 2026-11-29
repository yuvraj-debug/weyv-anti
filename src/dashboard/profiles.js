'use strict';

/**
 * The Profiles page: saved layouts, and when each one switches on by itself.
 * The profiles are part of the settings (`profiles`, `profileActive`,
 * `profileAuto`), kept and applied by src/main/profiles.js; this only shows
 * them and asks for changes. Loaded after more.js.
 */

(function () {
  const features = window.WeyvFeatures;
  const list = $('profileList');
  const status = $('profileStatus');

  toggles.profileAuto = bindToggle('profileAuto', 'profileAuto');

  function say(text) {
    status.textContent = text || '';
  }

  /** Run a request to the main process and show why it didn't work, if it didn't. */
  async function ask(request) {
    const result = await request;
    say(result && !result.ok ? result.error : '');
    return result;
  }

  async function saveNew() {
    const input = $('profileName');
    const result = await ask(window.pulse.saveProfile(input.value));
    if (result?.ok) input.value = '';
  }
  $('profileSave').addEventListener('click', saveNew);
  $('profileName').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') saveNew();
  });

  /** "Visualizer, Clock and 3 more", from the widgets a profile turns on. */
  function summary(profile) {
    const on = WIDGETS.filter((widget) => widget.enabledKey && profile.values?.[widget.enabledKey]).map((widget) => widget.label);
    if (!on.length) return 'No widgets on';
    const shown = on.slice(0, 4).join(', ');
    return on.length > 4 ? `${shown} and ${on.length - 4} more` : shown;
  }

  function button(label, className) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className ? `button ${className}` : 'button';
    node.textContent = label;
    return node;
  }

  function field(label, input) {
    const wrap = document.createElement('label');
    wrap.className = 'textfield profile__field';
    const text = document.createElement('span');
    text.textContent = label;
    wrap.append(text, input);
    return wrap;
  }

  function card(profile, active) {
    const node = document.createElement('div');
    node.className = 'profile';
    node.classList.toggle('is-active', active);

    const head = document.createElement('div');
    head.className = 'profile__head';
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'profile__name';
    name.value = profile.name;
    name.maxLength = 40;
    name.spellcheck = false;
    name.title = 'Rename';
    name.addEventListener('change', () => ask(window.pulse.updateProfile(profile.id, { name: name.value })));
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') name.blur();
    });
    const badge = document.createElement('span');
    badge.className = 'profile__badge';
    badge.textContent = 'On now';
    badge.hidden = !active;
    head.append(name, badge);

    const meta = document.createElement('p');
    meta.className = 'profile__meta';
    meta.textContent = summary(profile);

    const rules = document.createElement('div');
    rules.className = 'profile__rules';
    const time = document.createElement('input');
    time.type = 'time';
    time.value = profile.time || '';
    time.addEventListener('change', () => ask(window.pulse.updateProfile(profile.id, { time: time.value })));
    const app = document.createElement('input');
    app.type = 'text';
    app.value = profile.app || '';
    app.placeholder = 'Pick an open app, or type its .exe';
    app.setAttribute('list', 'profileApps');
    app.spellcheck = false;
    app.autocomplete = 'off';
    app.addEventListener('change', () => ask(window.pulse.updateProfile(profile.id, { app: app.value })));
    app.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') app.blur();
    });
    rules.append(field('Switch to it at', time), field('And while this app is open', app));

    const actions = document.createElement('div');
    actions.className = 'profile__actions';
    const apply = button(active ? 'Apply again' : 'Switch to it', active ? '' : 'button--primary');
    apply.addEventListener('click', () => ask(window.pulse.applyProfile(profile.id)));
    const update = button('Save current layout over it');
    update.addEventListener('click', async () => {
      const result = await ask(window.pulse.updateProfile(profile.id, { capture: true }));
      if (result?.ok) say(`${profile.name} now holds the layout on your desktop.`);
    });
    // Two clicks to delete, since there is no way back.
    const remove = button('Delete', 'button--danger');
    let armed = null;
    remove.addEventListener('click', () => {
      if (armed) {
        clearTimeout(armed);
        ask(window.pulse.deleteProfile(profile.id));
        return;
      }
      remove.textContent = 'Click again to delete';
      armed = setTimeout(() => {
        armed = null;
        remove.textContent = 'Delete';
      }, 3000);
    });
    actions.append(apply, update, remove);

    node.append(head, meta, rules, actions);
    return node;
  }

  let shown = '';

  function render(next) {
    const profiles = Array.isArray(next.profiles) ? next.profiles : [];
    // Only what the cards show, so a slider elsewhere doesn't rebuild them
    // (and nothing is rebuilt under someone typing a name).
    const key = JSON.stringify([next.profileActive, profiles.map((p) => [p.id, p.name, p.time, p.app, summary(p)])]);
    if (key === shown) return;
    if (list.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    shown = key;
    if (!profiles.length) {
      const none = document.createElement('p');
      none.className = 'profiles__none';
      none.textContent = 'No profiles yet. Set your desktop up the way you like it, give it a name above and save it.';
      list.replaceChildren(none);
      return;
    }
    list.replaceChildren(...profiles.map((profile) => card(profile, profile.id === next.profileActive)));
  }

  // Leaving a field can be what a skipped rebuild was waiting for.
  list.addEventListener('focusout', () => setTimeout(() => settings && render(settings), 0));

  async function loadApps() {
    const names = await window.pulse.listApps();
    const host = $('profileApps');
    host.textContent = '';
    for (const name of Array.isArray(names) ? names : []) {
      const option = document.createElement('option');
      option.value = name;
      host.append(option);
    }
  }

  const baseApply = features.apply.bind(features);
  const baseShown = features.shown.bind(features);

  features.apply = function (next) {
    baseApply(next);
    render(next);
  };
  features.shown = function (id) {
    baseShown(id);
    if (id === 'profiles') loadApps();
  };

  if (settings) render(settings);
})();
