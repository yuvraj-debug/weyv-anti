'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const sourceAppDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'weyv');
const distDir = path.join(root, 'dist');
const stageDir = path.join(distDir, 'stage');
const zipPath = path.join(distDir, 'payload.zip');

console.log('[stage] Cleaning staging directory...');
if (fs.existsSync(stageDir)) {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
fs.mkdirSync(stageDir, { recursive: true });
fs.mkdirSync(distDir, { recursive: true });

// Copy base Electron files from sourceAppDir
console.log('[stage] Copying runtime binaries from', sourceAppDir);
const filesToCopy = [
  'chrome_100_percent.pak',
  'chrome_200_percent.pak',
  'd3dcompiler_47.dll',
  'ffmpeg.dll',
  'icudtl.dat',
  'libEGL.dll',
  'libGLESv2.dll',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
  'resources.pak',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'vulkan-1.dll',
  'Weyv.exe'
];

for (const file of filesToCopy) {
  const src = path.join(sourceAppDir, file);
  const dest = path.join(stageDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
  }
}

// Copy locales directory
console.log('[stage] Copying locales...');
const localesSrc = path.join(sourceAppDir, 'locales');
const localesDest = path.join(stageDir, 'locales');
if (fs.existsSync(localesSrc)) {
  fs.cpSync(localesSrc, localesDest, { recursive: true });
}

// Prepare resources directory
const resourcesDest = path.join(stageDir, 'resources');
fs.mkdirSync(resourcesDest, { recursive: true });

// Copy the clean, fully patched app.asar from installed app
console.log('[stage] Copying patched app.asar...');
const installedAsar = path.join(sourceAppDir, 'resources', 'app.asar');
fs.copyFileSync(installedAsar, path.join(resourcesDest, 'app.asar'));

// Copy app.asar.unpacked
console.log('[stage] Copying unpacked koffi native modules...');
const unpackedSrc = path.join(sourceAppDir, 'resources', 'app.asar.unpacked');
const unpackedDest = path.join(resourcesDest, 'app.asar.unpacked');
if (fs.existsSync(unpackedSrc)) {
  fs.cpSync(unpackedSrc, unpackedDest, { recursive: true });

  // Prune non-Windows platforms in koffi/build/koffi to save space
  const koffiBuild = path.join(unpackedDest, 'node_modules', 'koffi', 'build', 'koffi');
  if (fs.existsSync(koffiBuild)) {
    const platforms = fs.readdirSync(koffiBuild);
    for (const plat of platforms) {
      if (!plat.startsWith('win32_')) {
        fs.rmSync(path.join(koffiBuild, plat), { recursive: true, force: true });
      }
    }
  }
}

// Copy tools
console.log('[stage] Copying tools from installed app...');
const toolsSrc = path.join(sourceAppDir, 'resources', 'tools');
const toolsDest = path.join(resourcesDest, 'tools');
if (fs.existsSync(toolsSrc)) {
  fs.cpSync(toolsSrc, toolsDest, { recursive: true });
}

// Copy elevate.exe and app-update.yml
const elevateSrc = path.join(sourceAppDir, 'resources', 'elevate.exe');
if (fs.existsSync(elevateSrc)) {
  fs.copyFileSync(elevateSrc, path.join(resourcesDest, 'elevate.exe'));
}

const updateYml = path.join(sourceAppDir, 'resources', 'app-update.yml');
if (fs.existsSync(updateYml)) {
  fs.copyFileSync(updateYml, path.join(resourcesDest, 'app-update.yml'));
}

// Copy icon.ico to app root
const iconSrc = path.join(root, 'assets', 'icon.ico');
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(stageDir, 'icon.ico'));
}

console.log('[stage] Staging complete! Creating zip payload...');
if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

const psZipScript = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory('${stageDir.replace(/\\/g, '\\\\')}', '${zipPath.replace(/\\/g, '\\\\')}', [System.IO.Compression.CompressionLevel]::Optimal, $false)
`;
const tempPs = path.join(distDir, 'do_zip.ps1');
fs.writeFileSync(tempPs, psZipScript, 'utf8');

execSync(`powershell -ExecutionPolicy Bypass -File "${tempPs}"`, { stdio: 'inherit' });
if (fs.existsSync(tempPs)) fs.unlinkSync(tempPs);

const stat = fs.statSync(zipPath);
console.log(`[stage] payload.zip created successfully! Size: ${(stat.size / 1024 / 1024).toFixed(2)} MB`);
