'use strict';

/**
 * Registers the widget as the Windows screen saver.
 *
 * Windows keeps this in HKCU\Control Panel\Desktop, so enabling means pointing
 * SCRNSAVE.EXE at our .scr stub. Whatever was there before is remembered and
 * put back on disable, because replacing someone's screen saver and losing the
 * old one would be rude.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { build, SCREEN_SAVER } = require('../../scripts/build-helper');

const KEY = 'HKCU\\Control Panel\\Desktop';
const TARGET_FILE = path.join(path.dirname(SCREEN_SAVER), 'saver-target.txt');

function readValue(name) {
  try {
    const output = execFileSync('reg', ['query', KEY, '/v', name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    // SCRNSAVE.EXE contains a dot, so the name has to be escaped, not inlined.
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = output.match(new RegExp(`${escaped}\\s+REG_\\w+\\s+(.*)`, 'i'));
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

function deleteValue(name) {
  try {
    execFileSync('reg', ['delete', KEY, '/v', name, '/f'], { stdio: 'ignore' });
  } catch {
    /* already absent */
  }
}

function writeValue(name, type, value) {
  execFileSync('reg', ['add', KEY, '/v', name, '/t', type, '/d', String(value), '/f'], {
    stdio: 'pipe',
  });
}

function saverPath() {
  if (fs.existsSync(SCREEN_SAVER)) return SCREEN_SAVER;
  return build({ quiet: true }).screenSaver;
}

/**
 * Record how to relaunch this app, so the stub can start it without knowing
 * anything about Electron or where the project lives.
 */
function writeTarget() {
  const lines = [process.execPath];
  if (!require('electron').app.isPackaged) {
    // Running through the electron binary: it needs the app directory too.
    lines.push(path.join(__dirname, '..', '..'));
  }
  fs.writeFileSync(TARGET_FILE, lines.join('\n') + '\n', 'utf8');
}

/** Is our stub the screen saver Windows is currently set to use? */
function isRegistered() {
  const current = readValue('SCRNSAVE.EXE');
  const ours = saverPath();
  if (!current || !ours) return false;
  return path.normalize(current).toLowerCase() === path.normalize(ours).toLowerCase();
}

function status() {
  return {
    available: !!saverPath(),
    registered: isRegistered(),
    current: readValue('SCRNSAVE.EXE'),
    timeoutSeconds: Number(readValue('ScreenSaveTimeOut')) || 0,
    active: readValue('ScreenSaveActive') === '1',
  };
}

/**
 * Point Windows at our stub. `previous` carries whatever was configured before,
 * so `disable` can restore it.
 */
function enable(timeoutMinutes) {
  const stub = saverPath();
  if (!stub) return { ok: false, error: 'screen saver stub unavailable' };

  const previous = isRegistered()
    ? null
    : {
        saver: readValue('SCRNSAVE.EXE'),
        active: readValue('ScreenSaveActive'),
        timeout: readValue('ScreenSaveTimeOut'),
      };

  try {
    writeTarget();
    writeValue('SCRNSAVE.EXE', 'REG_SZ', stub);
    writeValue('ScreenSaveActive', 'REG_SZ', '1');
    writeValue('ScreenSaveTimeOut', 'REG_SZ', Math.max(60, Math.round(timeoutMinutes * 60)));
    return { ok: true, previous };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** Put back whatever screen saver was configured before we took over. */
function disable(previous) {
  if (!isRegistered()) return { ok: true };

  try {
    if (previous) {
      // Put every value back exactly as found, including "no saver but the
      // feature left switched on", which is a perfectly normal state.
      writeValue('SCRNSAVE.EXE', 'REG_SZ', previous.saver || '');
      writeValue('ScreenSaveActive', 'REG_SZ', previous.active || '0');
      if (previous.timeout) writeValue('ScreenSaveTimeOut', 'REG_SZ', previous.timeout);
      else deleteValue('ScreenSaveTimeOut');
    } else {
      // No record of what was there: clear our stub rather than leave a
      // dangling path behind.
      writeValue('SCRNSAVE.EXE', 'REG_SZ', '');
      writeValue('ScreenSaveActive', 'REG_SZ', '0');
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function setTimeout_(timeoutMinutes) {
  if (!isRegistered()) return;
  try {
    writeValue('ScreenSaveTimeOut', 'REG_SZ', Math.max(60, Math.round(timeoutMinutes * 60)));
  } catch {
    /* not worth surfacing */
  }
}

module.exports = { enable, disable, status, isRegistered, setTimeout: setTimeout_, TARGET_FILE };
