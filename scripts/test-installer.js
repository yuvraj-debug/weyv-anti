'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const testDir = path.join(process.env.TEMP, 'weyv_test_install');
const installerPath = path.resolve(__dirname, '../dist/Weyv-Ultra-Setup-1.0.12.exe');

console.log('[test] Target dir:', testDir);
if (fs.existsSync(testDir)) {
  fs.rmSync(testDir, { recursive: true, force: true });
}

console.log('[test] Running silent installation...');
execSync(`"${installerPath}" /S "/D=${testDir}"`, { stdio: 'inherit' });

console.log('[test] Checking extracted files...');
const files = fs.readdirSync(testDir);
console.log('[test] File count:', files.length);
console.log('[test] Top-level entries:', files);

const resources = fs.readdirSync(path.join(testDir, 'resources'));
console.log('[test] resources entries:', resources);

const tools = fs.readdirSync(path.join(testDir, 'resources', 'tools'));
console.log('[test] tools entries:', tools);

const asarStat = fs.statSync(path.join(testDir, 'resources', 'app.asar'));
console.log('[test] app.asar size:', (asarStat.size / 1024 / 1024).toFixed(2), 'MB');

console.log('[test] Cleaning test directory...');
fs.rmSync(testDir, { recursive: true, force: true });

console.log('[test] ALL TESTS PASSED SUCCESSFULLY!');
