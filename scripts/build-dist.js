'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const stageDir = path.join(distDir, 'stage');
const zipPath = path.join(distDir, 'payload.zip');
const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const installerCs = path.join(root, 'src', 'installer', 'Installer.cs');
const iconIco = path.join(root, 'assets', 'icon.ico');
const setupExeVersioned = path.join(distDir, 'Weyv-Ultra-Setup-1.0.12.exe');
const setupExeDist = path.join(distDir, 'Weyv-Ultra-Setup.exe');
const setupExeRoot = path.join(root, 'Weyv-Ultra-Setup.exe');

console.log('=====================================================');
console.log('  WEYV ULTRA - STANDALONE WINDOWS INSTALLER BUILDER  ');
console.log('=====================================================');

// 1. Ensure icon.ico exists
if (!fs.existsSync(iconIco)) {
  console.log('[build] Generating icon.ico...');
  execSync('node scripts/make-ico.js', { cwd: root, stdio: 'inherit' });
}

// 2. Compile latest C# loopback helper with Bluetooth dynamic endpoint recovery
console.log('[build] Compiling native WASAPI loopback engine (with Bluetooth auto-switch)...');
const loopbackCs = path.join(root, 'tools', 'PulseLoopback.cs');
const loopbackExe = path.join(root, 'tools', 'pulse-loopback.exe');
execSync(`"${cscPath}" /nologo /optimize+ /target:exe /out:"${loopbackExe}" "${loopbackCs}"`, { stdio: 'inherit' });

// 3. Prepare staging directory from cached payload or system
console.log('[build] Preparing staging directory...');
if (fs.existsSync(stageDir)) {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
fs.mkdirSync(stageDir, { recursive: true });
fs.mkdirSync(distDir, { recursive: true });

if (fs.existsSync(zipPath)) {
  console.log('[build] Extracting base runtime from existing payload.zip...');
  const psUnzip = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replace(/\\/g, '\\\\')}', '${stageDir.replace(/\\/g, '\\\\')}')
`;
  const tempPs = path.join(distDir, 'unzip.ps1');
  fs.writeFileSync(tempPs, psUnzip, 'utf8');
  execSync(`powershell -ExecutionPolicy Bypass -File "${tempPs}"`, { stdio: 'inherit' });
  if (fs.existsSync(tempPs)) fs.unlinkSync(tempPs);
} else {
  // Copy from installed location if available
  const sourceAppDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'weyv');
  if (fs.existsSync(sourceAppDir)) {
    console.log('[build] Copying Electron binaries from', sourceAppDir);
    fs.cpSync(sourceAppDir, stageDir, { recursive: true });
  }
}

// 4. Pack clean app.asar directly from workspace source
console.log('[build] Packaging fresh app.asar from updated workspace source...');
const tempPackDir = path.join(process.env.TEMP, 'weyv-asar-staging');
if (fs.existsSync(tempPackDir)) fs.rmSync(tempPackDir, { recursive: true, force: true });
fs.mkdirSync(tempPackDir, { recursive: true });

fs.cpSync(path.join(root, 'src'), path.join(tempPackDir, 'src'), { recursive: true });
fs.cpSync(path.join(root, 'assets'), path.join(tempPackDir, 'assets'), { recursive: true });
fs.cpSync(path.join(root, 'tools'), path.join(tempPackDir, 'tools'), { recursive: true });
fs.mkdirSync(path.join(tempPackDir, 'scripts'), { recursive: true });
fs.copyFileSync(path.join(root, 'scripts', 'build-helper.js'), path.join(tempPackDir, 'scripts', 'build-helper.js'));
fs.copyFileSync(path.join(root, 'package.json'), path.join(tempPackDir, 'package.json'));
fs.cpSync(path.join(root, 'node_modules'), path.join(tempPackDir, 'node_modules'), { recursive: true });

const resourcesDest = path.join(stageDir, 'resources');
fs.mkdirSync(resourcesDest, { recursive: true });
const targetAsar = path.join(resourcesDest, 'app.asar');
if (fs.existsSync(targetAsar)) fs.unlinkSync(targetAsar);

execSync(`npx --yes asar pack "${tempPackDir}" "${targetAsar}" --unpack="**/node_modules/koffi/**"`, {
  stdio: 'inherit',
});
fs.rmSync(tempPackDir, { recursive: true, force: true });

// Copy updated pulse-loopback.exe to resources/tools
console.log('[build] Updating native loopback helper in package...');
const toolsDest = path.join(resourcesDest, 'tools');
fs.mkdirSync(toolsDest, { recursive: true });
fs.copyFileSync(loopbackExe, path.join(toolsDest, 'pulse-loopback.exe'));

// Copy app.asar.unpacked koffi native modules
console.log('[build] Pruning non-Windows native binaries to save space...');
const koffiBuild = path.join(resourcesDest, 'app.asar.unpacked', 'node_modules', 'koffi', 'build', 'koffi');
if (fs.existsSync(koffiBuild)) {
  for (const plat of fs.readdirSync(koffiBuild)) {
    if (!plat.startsWith('win32_')) {
      fs.rmSync(path.join(koffiBuild, plat), { recursive: true, force: true });
    }
  }
}

// 5. Compress stage into payload.zip
console.log('[build] Compressing updated payload archive (Optimal compression)...');
if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

const psZipScript = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory('${stageDir.replace(/\\/g, '\\\\')}', '${zipPath.replace(/\\/g, '\\\\')}', [System.IO.Compression.CompressionLevel]::Optimal, $false)
`;
const tempPsZip = path.join(distDir, 'build_zip.ps1');
fs.writeFileSync(tempPsZip, psZipScript, 'utf8');
execSync(`powershell -ExecutionPolicy Bypass -File "${tempPsZip}"`, { stdio: 'inherit' });
if (fs.existsSync(tempPsZip)) fs.unlinkSync(tempPsZip);

const zipStat = fs.statSync(zipPath);
console.log(`[build] Payload archive ready: ${(zipStat.size / 1024 / 1024).toFixed(2)} MB`);

// 6. Compile C# Installer GUI
console.log('[build] Compiling C# Installer GUI...');
const cscCmd = `"${cscPath}" /nologo /target:winexe /platform:x64 /win32icon:"${iconIco}" /r:System.dll,System.Windows.Forms.dll,System.Drawing.dll,System.IO.Compression.FileSystem.dll,System.IO.Compression.dll /resource:"${zipPath}",WeyvPayload /out:"${setupExeVersioned}" "${installerCs}"`;
execSync(cscCmd, { stdio: 'inherit' });

// 7. Duplicate for easy distribution
fs.copyFileSync(setupExeVersioned, setupExeDist);
fs.copyFileSync(setupExeVersioned, setupExeRoot);

const exeStat = fs.statSync(setupExeVersioned);
console.log('=====================================================');
console.log('  BUILD SUCCESSFUL! STANDALONE INSTALLER READY:      ');
console.log('=====================================================');
console.log(`  -> Workspace root: ${setupExeRoot}`);
console.log(`  -> Dist folder:    ${setupExeVersioned}`);
console.log(`  -> Dist generic:   ${setupExeDist}`);
console.log(`  -> File size:      ${(exeStat.size / 1024 / 1024).toFixed(2)} MB`);
console.log('=====================================================');

// 8. Clean temporary staging directory
console.log('[build] Cleaning up staging directory...');
fs.rmSync(stageDir, { recursive: true, force: true });
console.log('[build] Done!');
