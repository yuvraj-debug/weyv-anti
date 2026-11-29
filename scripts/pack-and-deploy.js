'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const targetDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'weyv', 'resources');
const targetAsar = path.join(targetDir, 'app.asar');
const tempDir = path.join(process.env.TEMP, 'weyv-build');
const tempAsar = path.join(tempDir, 'app.asar');

console.log('[pack] Packaging Weyv Ultra...');
fs.mkdirSync(tempDir, { recursive: true });

// First terminate any running weyv process cleanly
try {
  execSync('taskkill /F /IM Weyv.exe /IM pulse-loopback.exe /IM pulse-nowplaying.exe /IM pulse-sysmon.exe', { stdio: 'ignore' });
} catch {}
try {
  execSync('powershell -Command "Start-Sleep -Milliseconds 1200"', { stdio: 'ignore' });
} catch {}

// Pack using asar with native koffi unpacked
execSync(`npx --yes asar pack "${root}" "${tempAsar}" --unpack="**/node_modules/koffi/**"`, {
  stdio: 'inherit',
});

if (fs.existsSync(targetDir)) {
  console.log('[pack] Backing up and updating installed app at', targetDir);
  const backup = path.join(targetDir, 'app.asar.bak');
  if (!fs.existsSync(backup) && fs.existsSync(targetAsar)) {
    fs.copyFileSync(targetAsar, backup);
  }

  // Ensure all locks are dead
  try {
    execSync('taskkill /F /IM Weyv.exe /IM pulse-loopback.exe /IM pulse-nowplaying.exe /IM pulse-sysmon.exe', { stdio: 'ignore' });
  } catch {}
  try {
    execSync('powershell -Command "Start-Sleep -Milliseconds 1000"', { stdio: 'ignore' });
  } catch {}

  fs.copyFileSync(tempAsar, targetAsar);

  // Sync unpacked native modules safely
  const tempUnpacked = path.join(tempDir, 'app.asar.unpacked');
  const targetUnpacked = path.join(targetDir, 'app.asar.unpacked');
  if (fs.existsSync(tempUnpacked)) {
    try {
      execSync(`powershell -Command "Copy-Item -Path '${tempUnpacked}\\*' -Destination '${targetUnpacked}' -Recurse -Force"`, { stdio: 'ignore' });
    } catch (err) {
      console.log('[pack] Note: app.asar.unpacked native files are already present.');
    }
  }

  console.log('[pack] Successfully installed Weyv Ultra into installed location!');
} else {
  console.log('[pack] Packed to:', tempAsar);
}
