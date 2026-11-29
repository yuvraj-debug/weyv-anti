'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

console.log('[uninstall] Terminating any running Weyv instances...');
try {
  execSync('taskkill /F /IM Weyv.exe /IM pulse-loopback.exe /IM pulse-nowplaying.exe /IM pulse-sysmon.exe', { stdio: 'ignore' });
} catch {}

const installDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'weyv');
if (fs.existsSync(installDir)) {
  console.log('[uninstall] Removing installed directory:', installDir);
  try {
    fs.rmSync(installDir, { recursive: true, force: true });
    console.log('[uninstall] Successfully removed installed directory.');
  } catch (err) {
    console.error('[uninstall] Could not remove directory:', err.message);
  }
} else {
  console.log('[uninstall] Installed directory does not exist.');
}

const desktopDir = path.join(process.env.USERPROFILE, 'Desktop');
const desktopShortcuts = ['Weyv Ultra.lnk', 'Weyv.lnk'];
for (const sc of desktopShortcuts) {
  const p = path.join(desktopDir, sc);
  if (fs.existsSync(p)) {
    console.log('[uninstall] Removing Desktop shortcut:', p);
    fs.unlinkSync(p);
  }
}

const startMenuDir = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
for (const sc of desktopShortcuts) {
  const p = path.join(startMenuDir, sc);
  if (fs.existsSync(p)) {
    console.log('[uninstall] Removing Start Menu shortcut:', p);
    fs.unlinkSync(p);
  }
}

console.log('[uninstall] Removing registry entry...');
try {
  execSync('reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WeyvUltra" /f', { stdio: 'ignore' });
} catch {}

console.log('[uninstall] Done! The system is now completely clean and ready to test Weyv-Ultra-Setup.exe.');
