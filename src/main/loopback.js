'use strict';

/**
 * Owns the WASAPI loopback helper process and fans its PCM out to every window
 * that asks for it — the widget, and the settings dashboard's live preview.
 *
 * The helper exists because Chromium's own loopback tap fails on some output
 * devices, multi-channel endpoints in particular. See tools/PulseLoopback.cs.
 */

const fs = require('fs');
const { spawn } = require('child_process');

const { build, OUTPUT } = require('../../scripts/build-helper');

const RESPAWN_DELAY_MS = 350;

const subscribers = new Set();

let child = null;
let info = null;
let starting = null;
let respawnTimer = null;

function helperPath() {
  if (fs.existsSync(OUTPUT)) return OUTPUT;
  return build({ quiet: true }).loopback;
}

function broadcast(channel, payload) {
  for (const webContents of subscribers) {
    if (webContents.isDestroyed()) subscribers.delete(webContents);
    else webContents.send(channel, payload);
  }
}

/** Launch the helper and resolve once its header line names the format. */
function spawnHelper() {
  const exe = helperPath();
  if (!exe) return Promise.resolve({ ok: false, error: 'loopback helper unavailable' });

  return new Promise((resolve) => {
    let settled = false;
    let headerDone = false;
    let leftover = Buffer.alloc(0);

    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      child = spawn(exe, [], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      return settle({ ok: false, error: error.message });
    }

    child.stdout.on('data', (chunk) => {
      // Check for PULSE1 header (both initial startup and dynamic device switch)
      const pulseIdx = chunk.indexOf(Buffer.from('PULSE1'));
      if (pulseIdx !== -1) {
        const newline = chunk.indexOf(0x0a, pulseIdx);
        if (newline !== -1) {
          const headerStr = chunk.slice(pulseIdx, newline).toString('ascii').trim();
          const [tag, rate, channels] = headerStr.split(/\s+/);
          if (tag === 'PULSE1') {
            info = { ok: true, sampleRate: Number(rate), channels: Number(channels) };
            broadcast('loopback:start', info);
            settle(info);
            headerDone = true;
            leftover = Buffer.alloc(0);
            chunk = Buffer.from(chunk.slice(newline + 1));
          }
        }
      }

      if (!headerDone || !chunk || chunk.length === 0) return;

      if (leftover.length > 0) {
        chunk = Buffer.concat([leftover, chunk]);
        leftover = Buffer.alloc(0);
      }

      const rem = chunk.length % 4;
      if (rem !== 0) {
        leftover = Buffer.from(chunk.slice(chunk.length - rem));
        chunk = Buffer.from(chunk.slice(0, chunk.length - rem));
      }

      if (chunk.length >= 4) {
        broadcast('loopback:data', chunk);
      }
    });

    child.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim();
      if (msg) console.log(msg);
    });

    child.on('error', (error) => {
      console.error('[loopback] Child process error:', error.message);
      settle({ ok: false, error: error.message });
      if (subscribers.size > 0 && !respawnTimer) {
        respawnTimer = setTimeout(() => {
          respawnTimer = null;
          if (subscribers.size > 0) starting = spawnHelper();
        }, RESPAWN_DELAY_MS);
      }
    });

    child.on('exit', (code) => {
      child = null;
      if (subscribers.size === 0) return;

      // Always auto-respawn if windows are still subscribed (e.g. device switch)
      if (respawnTimer) clearTimeout(respawnTimer);
      respawnTimer = setTimeout(() => {
        respawnTimer = null;
        if (subscribers.size > 0 && !child) {
          starting = spawnHelper();
        }
      }, RESPAWN_DELAY_MS);
    });
  });
}

/**
 * Subscribe `webContents` to the PCM stream, starting the helper if this is the
 * first listener. Safe to call repeatedly.
 */
async function open(webContents) {
  subscribers.add(webContents);
  webContents.once('destroyed', () => close(webContents));

  if (info && child) return info;
  if (!starting) starting = spawnHelper();

  const result = await starting;
  if (!result.ok) {
    starting = null;
    // Don't delete subscriber immediately on transient device switch — keep attempting
  }
  return result;
}

/** Unsubscribe; the helper shuts down once nobody is listening. */
function close(webContents) {
  subscribers.delete(webContents);
  if (subscribers.size === 0) stop();
}

function stop() {
  subscribers.clear();
  starting = null;
  info = null;
  if (respawnTimer) {
    clearTimeout(respawnTimer);
    respawnTimer = null;
  }
  if (child) {
    child.kill();
    child = null;
  }
}

module.exports = { open, close, stop };
