'use strict';

/**
 * What the PC is doing, once a second, for the System monitor widget:
 *
 *   { at, cpu, ram: { used, total }, gpu, net: { down, up } }
 *
 * cpu and gpu are 0-100, ram is in bytes, net in bytes per second. CPU and
 * memory come from Node. GPU load and network speed come from a small helper
 * (tools/PulseSysmon.cs), and are null when it is missing or Windows has no
 * GPU counters, in which case the widget leaves those rows out.
 *
 * It only runs while something is looking: the desktop widget (setActive), or
 * the dashboard's previews, which keep it going by asking (snapshot).
 */

const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const { build, SYSMON } = require('../../scripts/build-helper');

const HISTORY = 60;        // samples kept, so a window that opens has a graph to draw
const LEASE_MS = 5000;     // how long one ask from the dashboard keeps it running
const RESTART_DELAY_MS = 5000;

let onSample = () => {};
let wanted = false;        // the desktop widget is on
let leaseUntil = 0;        // the dashboard asked recently
let timer = null;
let child = null;
let restartTimer = null;
let lastCpu = null;
let extra = { gpu: null, net: null };
let extraAt = 0;
let history = [];

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const value of Object.values(cpu.times)) total += value;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

function helperPath() {
  if (fs.existsSync(SYSMON)) return SYSMON;
  return build({ quiet: true }).sysmon;
}

function spawnHelper() {
  if (child) return;
  const exe = helperPath();
  if (!exe) return;
  let buffer = '';
  try {
    child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin.on('error', () => {});
  } catch (error) {
    console.warn('[sysmon] could not start helper:', error.message);
    child = null;
    return;
  }
  const started = child;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line) continue;
      try {
        const value = JSON.parse(line);
        extra = {
          gpu: value.gpu >= 0 ? Math.min(100, value.gpu) : null,
          net: { down: Math.max(0, value.down || 0), up: Math.max(0, value.up || 0) },
        };
        extraAt = Date.now();
      } catch {
        /* a torn line; the next one is a second away */
      }
    }
  });
  child.on('error', (error) => console.warn('[sysmon]', error.message));
  child.on('exit', () => {
    if (child === started) child = null;
    extra = { gpu: null, net: null };
    if (running() && !restartTimer) {
      restartTimer = setTimeout(() => {
        restartTimer = null;
        if (running()) spawnHelper();
      }, RESTART_DELAY_MS);
    }
  });
}

function running() {
  return wanted || Date.now() < leaseUntil;
}

function sample() {
  const now = cpuTimes();
  let cpu = 0;
  if (lastCpu) {
    const total = now.total - lastCpu.total;
    const idle = now.idle - lastCpu.idle;
    cpu = total > 0 ? Math.min(100, Math.max(0, (1 - idle / total) * 100)) : 0;
  }
  lastCpu = now;
  const total = os.totalmem();
  // Readings the helper stopped refreshing are no longer true.
  const fresh = Date.now() - extraAt < 4000;
  return {
    at: Date.now(),
    cpu,
    ram: { used: total - os.freemem(), total },
    gpu: fresh ? extra.gpu : null,
    net: fresh ? extra.net : null,
  };
}

function tick() {
  if (!running()) {
    stop();
    return;
  }
  const value = sample();
  history.push(value);
  if (history.length > HISTORY) history.shift();
  onSample(value);
}

function start() {
  if (timer) return;
  lastCpu = cpuTimes();
  spawnHelper();
  timer = setInterval(tick, 1000);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
  if (child) {
    const ending = child;
    child = null;
    // Closing stdin is how the helper is told to go; kill it if it lingers.
    try {
      ending.stdin.end();
    } catch {}
    setTimeout(() => {
      try {
        ending.kill();
      } catch {}
    }, 1500);
  }
  extra = { gpu: null, net: null };
  // Old readings would draw as a flat line joined to the new ones.
  history = [];
  lastCpu = null;
}

function init(handler) {
  onSample = handler || (() => {});
}

/** The desktop widget being on keeps the monitor running. */
function setActive(on) {
  wanted = !!on;
  if (wanted) start();
  else if (!running()) stop();
}

/** The readings so far. Asking also keeps the monitor running a few seconds. */
function snapshot() {
  leaseUntil = Date.now() + LEASE_MS;
  start();
  return history.slice();
}

module.exports = { init, setActive, snapshot, stop, HISTORY };
