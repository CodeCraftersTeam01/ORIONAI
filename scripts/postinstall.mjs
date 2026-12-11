#!/usr/bin/env node

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolveBunBinary() {
  const binName = process.platform === 'win32' ? 'bun.exe' : 'bun';
  const candidates = [
    process.env.BUN_BIN,
    path.join(os.homedir(), '.bun', 'bin', binName),
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  try {
    const cmd = process.platform === 'win32' ? 'where bun' : 'which bun';
    const found = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
      .trim()
      .split(/\r?\n/)[0];
    if (found && fs.existsSync(found)) return found;
  } catch {
    // bun not installed
  }
  return null;
}

function run(cmd, args, cwd) {
  return spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

// Skip heavy setup during CI or explicit opt-out
if (process.env.ORION_SKIP_POSTINSTALL === '1') {
  process.exit(0);
}

// 1. Ensure web dist exists when installed from git (where dist/ is gitignored)
const webDir = path.join(ROOT_DIR, 'packages', 'web');
const webDistIndex = path.join(webDir, 'dist', 'index.html');
const webSrcDir = path.join(webDir, 'src');

if (!fs.existsSync(webDistIndex) && fs.existsSync(webSrcDir)) {
  console.log('✦ [Orion] Membangun antarmuka web (packages/web/dist)...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const installWeb = run(npmCmd, ['install', '--no-audit', '--no-fund'], webDir);
  if (installWeb.status === 0) {
    const buildWeb = run(npmCmd, ['run', 'build'], webDir);
    if (buildWeb.status !== 0) {
      console.warn('⚠️  [Orion] Gagal build packages/web, mode CLI tetap dapat dijalankan.');
    }
  } else {
    console.warn('⚠️  [Orion] Gagal install dependensi packages/web, mode CLI tetap dapat dijalankan.');
  }
}

// 2. Ensure Orion CLI Engine dependencies are installed when Bun is available
const engineDir = path.join(ROOT_DIR, 'packages', 'cli', 'engine');
const enginePkg = path.join(engineDir, 'package.json');
const engineNodeModules = path.join(engineDir, 'node_modules');

if (fs.existsSync(enginePkg) && !fs.existsSync(engineNodeModules)) {
  const bunBin = resolveBunBinary();
  if (bunBin) {
    console.log('✦ [Orion] Menyiapkan dependensi Orion AI Engine...');
    const res = run(bunBin, ['install'], engineDir);
    if (res.status !== 0) {
      console.warn('⚠️  [Orion] bun install di packages/cli/engine gagal; jalankan manual bila diperlukan.');
    }
  } else {
    console.log('💡 [Orion] Tip: Pasang Bun (https://bun.sh) lalu jalankan "bun install" di packages/cli/engine untuk engine penuh.');
  }
}
