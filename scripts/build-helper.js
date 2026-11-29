'use strict';

/**
 * Compiles the native helpers.
 *
 * Both are built with the C# compiler that ships with the .NET Framework, which
 * is present on every Windows install, so the project needs no build toolchain.
 *
 * - pulse-loopback   captures system audio. Required for system audio to work.
 * - PulseSaver.scr    the screen saver stub Windows launches.
 * - pulse-nowplaying reads the media session for track info and album art.
 *   This one additionally needs the Windows SDK's Windows.winmd, so it is
 *   optional: without it the widget simply shows no track details.
 * - pulse-sysmon     GPU load and network speed for the System monitor widget.
 *   Optional too: without it the widget shows CPU and memory only.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const TOOLS = path.join(__dirname, '..', 'tools');

// In the installed app this file sits inside app.asar, but the installer puts
// the prebuilt helpers in resources/tools (extraResources in package.json).
// A process cannot be spawned from inside an asar, and nothing is compiled there.
const PACKAGED = /[\\/]app\.asar[\\/]/.test(__dirname) && !!process.resourcesPath;
const BINARIES = PACKAGED ? path.join(process.resourcesPath, 'tools') : TOOLS;

const LOOPBACK = path.join(BINARIES, 'pulse-loopback.exe');
const NOW_PLAYING = path.join(BINARIES, 'pulse-nowplaying.exe');
// Windows only accepts a .scr as a screen saver.
const SCREEN_SAVER = path.join(BINARIES, 'PulseSaver.scr');
const SYSMON = path.join(BINARIES, 'pulse-sysmon.exe');

function findCompiler() {
  const root = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64');
  if (!fs.existsSync(root)) return null;
  // Highest framework version wins; v4.x is what we target.
  const candidates = fs
    .readdirSync(root)
    .filter((name) => /^v\d/.test(name))
    .sort()
    .reverse()
    .map((name) => path.join(root, name, 'csc.exe'));
  return candidates.find((file) => fs.existsSync(file)) || null;
}

/** Newest versioned Windows.winmd, or null when the SDK is not installed. */
function findWindowsMetadata() {
  const root = 'C:\\Program Files (x86)\\Windows Kits\\10\\UnionMetadata';
  if (!fs.existsSync(root)) return null;
  const versions = fs
    .readdirSync(root)
    .filter((name) => /^\d+\./.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .reverse();
  for (const version of versions) {
    const file = path.join(root, version, 'Windows.winmd');
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function findWindowsRuntimeShim(compiler) {
  const file = path.join(path.dirname(compiler), 'System.Runtime.WindowsRuntime.dll');
  return fs.existsSync(file) ? file : null;
}

/**
 * The WinRT metadata is authored against System.Runtime, so the framework
 * facade has to come along or every projected type fails to resolve.
 */
function findRuntimeFacade() {
  const root = 'C:\\Program Files (x86)\\Reference Assemblies\\Microsoft\\Framework\\.NETFramework';
  if (!fs.existsSync(root)) return null;
  const versions = fs
    .readdirSync(root)
    .filter((name) => /^v4\.\d/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .reverse();
  for (const version of versions) {
    const file = path.join(root, version, 'Facades', 'System.Runtime.dll');
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function isStale(output, source) {
  if (!fs.existsSync(output)) return true;
  return fs.statSync(output).mtimeMs < fs.statSync(source).mtimeMs;
}

function compile(compiler, source, output, references, log) {
  const args = ['/nologo', '/optimize+', '/target:exe', `/out:${output}`];
  for (const reference of references) args.push(`/reference:${reference}`);
  args.push(source);

  try {
    execFileSync(compiler, args, { stdio: 'pipe' });
    log(`built ${path.relative(process.cwd(), output)}`);
    return output;
  } catch (error) {
    const detail = (error.stdout || error.stderr || Buffer.from('')).toString().trim();
    console.warn(`[helper] could not build ${path.basename(output)}: ${detail || error.message}`);
    return null;
  }
}

/**
 * Build whatever is missing or out of date. Returns the paths that exist,
 * with `nowPlaying` null when that optional helper is unavailable.
 */
function build({ quiet = false } = {}) {
  if (process.platform !== 'win32') return { loopback: null, nowPlaying: null, screenSaver: null, sysmon: null };

  // The installer ships them prebuilt; report whichever are there.
  if (PACKAGED) {
    const present = (file) => (fs.existsSync(file) ? file : null);
    return {
      loopback: present(LOOPBACK), nowPlaying: present(NOW_PLAYING), screenSaver: present(SCREEN_SAVER), sysmon: present(SYSMON),
    };
  }

  const log = (message) => {
    if (!quiet) console.log(message);
  };

  const compiler = findCompiler();
  if (!compiler) {
    console.warn('[helper] no C# compiler found; system audio capture will be unavailable');
    return { loopback: null, nowPlaying: null, screenSaver: null, sysmon: null };
  }

  const result = { loopback: null, nowPlaying: null, screenSaver: null, sysmon: null };

  const loopbackSource = path.join(TOOLS, 'PulseLoopback.cs');
  if (!isStale(LOOPBACK, loopbackSource)) {
    log(`loopback helper up to date`);
    result.loopback = LOOPBACK;
  } else {
    result.loopback = compile(compiler, loopbackSource, LOOPBACK, [], log);
  }

  const saverSource = path.join(TOOLS, 'PulseScreenSaver.cs');
  if (!isStale(SCREEN_SAVER, saverSource)) {
    log('screen saver stub up to date');
    result.screenSaver = SCREEN_SAVER;
  } else {
    result.screenSaver = compile(compiler, saverSource, SCREEN_SAVER, [], log);
  }

  const sysmonSource = path.join(TOOLS, 'PulseSysmon.cs');
  if (!isStale(SYSMON, sysmonSource)) {
    log('system monitor helper up to date');
    result.sysmon = SYSMON;
  } else {
    result.sysmon = compile(compiler, sysmonSource, SYSMON, [], log);
  }

  const nowPlayingSource = path.join(TOOLS, 'PulseNowPlaying.cs');
  const winmd = findWindowsMetadata();
  const shim = findWindowsRuntimeShim(compiler);
  const facade = findRuntimeFacade();

  if (!winmd || !shim || !facade) {
    log('[helper] Windows SDK metadata not found; track details will be unavailable');
  } else if (!isStale(NOW_PLAYING, nowPlayingSource)) {
    log('now-playing helper up to date');
    result.nowPlaying = NOW_PLAYING;
  } else {
    result.nowPlaying = compile(compiler, nowPlayingSource, NOW_PLAYING, [winmd, shim, facade], log);
  }

  return result;
}

module.exports = { build, LOOPBACK, NOW_PLAYING, SCREEN_SAVER, SYSMON, OUTPUT: LOOPBACK };

if (require.main === module) build();
