'use strict';

/**
 * Notices when a game is being played, for the two Performance settings that
 * give it the machine: "Pause when gaming" stops the widgets drawing, and
 * "Performance mode" lets them carry on at a low frame rate.
 *
 * Windows has no "a game is running" flag, so this goes by what a game looks
 * like from outside: the app in front fills a whole display, and it isn't
 * one of the things people watch or present full screen. Nothing is polled
 * unless one of the two settings is on.
 *
 * Every window hears { pause, slow } on 'widget:gaming'; the pages that draw
 * (shared/live.js, renderer.js, lyrics.js) act on it.
 */

const { BrowserWindow } = require('electron');

const settings = require('./settings');
const win32 = require('./win32');

const POLL_MS = 2000;
// A game has to be seen this many polls in a row before anything changes, so
// a full-screen splash or a window passing through doesn't flicker the widgets.
const CONFIRM = 2;

// Full screen, but not a game: browsers and players (a film, a video call),
// and the shell's own full-screen surfaces.
const NOT_GAMES = new Set([
  'chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe', 'opera_gx.exe', 'vivaldi.exe', 'arc.exe',
  'zen.exe', 'librewolf.exe', 'waterfox.exe', 'iexplore.exe',
  'vlc.exe', 'mpc-hc.exe', 'mpc-hc64.exe', 'mpc-be.exe', 'mpc-be64.exe', 'mpv.exe', 'potplayermini.exe',
  'potplayermini64.exe', 'wmplayer.exe', 'microsoft.media.player.exe', 'video.ui.exe', 'kodi.exe', 'plex.exe',
  'plex htpc.exe', 'netflix.exe', 'spotify.exe', 'applemusic.exe', 'stremio.exe',
  'explorer.exe', 'applicationframehost.exe', 'searchhost.exe', 'shellexperiencehost.exe',
  'startmenuexperiencehost.exe', 'lockapp.exe', 'textinputhost.exe', 'snippingtool.exe', 'screenclippinghost.exe',
  'powerpnt.exe', 'mstsc.exe', 'vmware.exe', 'vmplayer.exe', 'virtualboxvm.exe', 'vmconnect.exe',
  'zoom.exe', 'ms-teams.exe', 'teams.exe', 'discord.exe', 'obs64.exe', 'photos.exe', 'acrobat.exe',
]);

const DEV = process.argv.includes('--dev');

let timer = null;
let seen = 0;
let game = '';
let current = { pause: false, slow: false };

function broadcast() {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('widget:gaming', current);
  }
}

function apply() {
  const config = settings.load();
  const next = {
    pause: !!game && !!config.pauseWhenGaming,
    slow: !!game && !!config.performanceMode,
  };
  if (next.pause === current.pause && next.slow === current.slow) return;
  current = next;
  if (DEV) console.log(`[gaming] ${game || 'no game'} · pause=${next.pause} slow=${next.slow}`);
  broadcast();
}

function poll() {
  let exe = '';
  try {
    exe = win32.fullscreenApp().toLowerCase();
  } catch (error) {
    if (DEV) console.warn('[gaming]', error.message);
  }
  if (exe && NOT_GAMES.has(exe)) exe = '';

  if (!exe) {
    // Back to the desktop or another app: the widgets come back at once.
    seen = 0;
    game = '';
  } else {
    seen += 1;
    if (seen >= CONFIRM) game = exe;
  }
  apply();
}

/** Start or stop watching to match the settings; call when either changes. */
function sync() {
  const config = settings.load();
  const wanted = !!(config.pauseWhenGaming || config.performanceMode);
  if (wanted && !timer) {
    timer = setInterval(poll, POLL_MS);
  } else if (!wanted && timer) {
    clearInterval(timer);
    timer = null;
    seen = 0;
    game = '';
  }
  apply();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** { pause, slow } as it stands, for a window that has just opened. */
function state() {
  return current;
}

module.exports = { sync, stop, state };
