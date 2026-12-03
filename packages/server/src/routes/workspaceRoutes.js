import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn, execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const router = Router();

const orionConfigDir = path.join(os.homedir(), '.orion');
const recentWorkspacesFile = path.join(orionConfigDir, 'recent_workspaces.json');

/**
 * Returns default safe workspace path cross-platform.
 * Windows: C:\orion or ~/.orion/workspace
 * macOS / Linux: ~/.orion/workspace
 */
export function getDefaultWorkspacePath() {
  if (process.platform === 'win32') {
    const winDefault = 'C:\\orion';
    try {
      if (!fs.existsSync(winDefault)) {
        fs.mkdirSync(winDefault, { recursive: true });
      }
      return winDefault;
    } catch {
      const fallback = path.join(os.homedir(), '.orion', 'workspace');
      if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true });
      return fallback;
    }
  }
  const defaultDir = path.join(os.homedir(), '.orion', 'workspace');
  if (!fs.existsSync(defaultDir)) {
    fs.mkdirSync(defaultDir, { recursive: true });
  }
  return defaultDir;
}

function ensureConfigDir() {
  if (!fs.existsSync(orionConfigDir)) {
    fs.mkdirSync(orionConfigDir, { recursive: true });
  }
}

function getRecentWorkspaces() {
  try {
    ensureConfigDir();
    if (fs.existsSync(recentWorkspacesFile)) {
      const data = JSON.parse(fs.readFileSync(recentWorkspacesFile, 'utf8'));
      if (Array.isArray(data)) return data;
    }
  } catch {}
  return [];
}

function saveRecentWorkspace(wsPath, wsName) {
  try {
    ensureConfigDir();
    const existing = getRecentWorkspaces().filter((item) => item.path !== wsPath);
    const updated = [
      {
        path: wsPath,
        name: wsName || path.basename(wsPath) || wsPath,
        lastOpened: new Date().toISOString(),
      },
      ...existing,
    ].slice(0, 10);
    fs.writeFileSync(recentWorkspacesFile, JSON.stringify(updated, null, 2), 'utf8');
  } catch {}
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.DS_Store',
  '$Recycle.Bin',
  'System Volume Information',
  '.Trash',
  'Library',
  '.cache',
  '.npm',
  '.yarn',
  '.vscode',
  '.idea',
]);

function detectProjectType(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath);
    const set = new Set(entries);
    if (set.has('package.json')) return { isProject: true, type: 'node' };
    if (set.has('requirements.txt') || set.has('pyproject.toml') || set.has('Pipfile')) {
      return { isProject: true, type: 'python' };
    }
    if (set.has('go.mod')) return { isProject: true, type: 'go' };
    if (set.has('Cargo.toml')) return { isProject: true, type: 'rust' };
    if (set.has('pom.xml') || set.has('build.gradle')) return { isProject: true, type: 'java' };
    if (set.has('composer.json')) return { isProject: true, type: 'php' };
    if (set.has('.git')) return { isProject: true, type: 'git' };
  } catch {}
  return { isProject: false, type: 'folder' };
}

function buildBreadcrumbs(targetPath) {
  const breadcrumbs = [];
  const normalized = path.resolve(targetPath);
  const parts = normalized.split(path.sep);

  if (process.platform === 'win32') {
    let curr = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      curr = i === 0 ? `${part}\\` : path.join(curr, part);
      breadcrumbs.push({ name: part, path: curr });
    }
  } else {
    let curr = '';
    breadcrumbs.push({ name: 'Root', path: '/' });
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      curr += `/${part}`;
      breadcrumbs.push({ name: part, path: curr });
    }
  }

  return breadcrumbs;
}

function getQuickAccessList() {
  const home = os.homedir();
  const defaultWs = getDefaultWorkspacePath();
  const candidates = [
    { name: 'Orion Safe Workspace', path: defaultWs, isDefault: true, badge: 'Aman' },
    { name: 'Home (~)', path: home },
    { name: 'Herd', path: path.join(home, 'Herd') },
    { name: 'Projects', path: path.join(home, 'Projects') },
    { name: 'Documents', path: path.join(home, 'Documents') },
    { name: 'Desktop', path: path.join(home, 'Desktop') },
    { name: 'Downloads', path: path.join(home, 'Downloads') },
  ];

  if (process.platform === 'win32') {
    candidates.unshift({ name: 'C:\\ Drive', path: 'C:\\' });
  }

  return candidates.filter((c) => {
    try {
      return fs.existsSync(c.path);
    } catch {
      return false;
    }
  });
}

// GET /api/workspace/default - Get default safe workspace info
router.get('/default', (req, res) => {
  const defaultPath = getDefaultWorkspacePath();
  res.json({
    success: true,
    defaultWorkspace: defaultPath,
    homedir: os.homedir(),
    cwd: process.cwd(),
    platform: process.platform,
  });
});

// GET /api/workspace/browse - List subdirectories of a given directory
router.get('/browse', (req, res) => {
  try {
    let targetDir = (req.query.path || '').trim();
    if (!targetDir) {
      targetDir = os.homedir();
    }

    let resolved = path.resolve(targetDir);
    if (!fs.existsSync(resolved)) {
      resolved = os.homedir();
    }

    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      resolved = path.dirname(resolved);
    }

    const parentPath = path.dirname(resolved) !== resolved ? path.dirname(resolved) : null;
    const items = fs.readdirSync(resolved, { withFileTypes: true });

    const directories = [];
    for (const item of items) {
      if (!item.isDirectory()) continue;
      if (item.name.startsWith('.') && item.name !== '.orion') continue;
      if (IGNORED_DIRS.has(item.name)) continue;

      const subPath = path.join(resolved, item.name);
      try {
        const { isProject, type } = detectProjectType(subPath);
        directories.push({
          name: item.name,
          path: subPath,
          isProject,
          projectType: type,
        });
      } catch {
        // Skip unreadable folders (e.g. permission denied)
      }
    }

    // Sort: projects first, then alphabetically
    directories.sort((a, b) => {
      if (a.isProject && !b.isProject) return -1;
      if (!a.isProject && b.isProject) return 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    const isCurrentProject = detectProjectType(resolved);

    res.json({
      success: true,
      currentPath: resolved,
      name: path.basename(resolved) || resolved,
      parentPath,
      breadcrumbs: buildBreadcrumbs(resolved),
      quickAccess: getQuickAccessList(),
      recentWorkspaces: getRecentWorkspaces(),
      isCurrentProject: isCurrentProject.isProject,
      currentProjectType: isCurrentProject.type,
      directories,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: `Gagal membaca direktori: ${err.message}`,
    });
  }
});

// POST /api/workspace/create - Create a new folder
router.post('/create', (req, res) => {
  try {
    const { parentPath, folderName } = req.body;
    if (!parentPath || !folderName) {
      return res.status(400).json({ success: false, message: 'parentPath dan folderName wajib diisi.' });
    }

    const cleanName = folderName.trim().replace(/[/\\?%*:|"<>]/g, '-');
    const newPath = path.join(path.resolve(parentPath), cleanName);

    if (fs.existsSync(newPath)) {
      return res.status(409).json({ success: false, message: 'Folder dengan nama tersebut sudah ada.' });
    }

    fs.mkdirSync(newPath, { recursive: true });
    res.json({
      success: true,
      path: newPath,
      name: cleanName,
      message: `Folder '${cleanName}' berhasil dibuat.`,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: `Gagal membuat folder: ${err.message}` });
  }
});

// GET /api/workspace/recent - Get recently selected workspaces
router.get('/recent', (req, res) => {
  res.json({
    success: true,
    recentWorkspaces: getRecentWorkspaces(),
  });
});

// POST /api/workspace/recent - Save workspace to recent list
router.post('/recent', (req, res) => {
  const { path: wsPath, name: wsName } = req.body;
  if (!wsPath) {
    return res.status(400).json({ success: false, message: 'Path wajib diisi.' });
  }
  saveRecentWorkspace(wsPath, wsName);
  res.json({ success: true, recentWorkspaces: getRecentWorkspaces() });
});

// DELETE /api/workspace/recent - Remove workspace from recent list
router.delete('/recent', (req, res) => {
  const target = typeof req.body?.path === 'string' ? req.body.path.trim().replace(/[\\/]+$/, '') : '';
  if (!target) {
    return res.status(400).json({ success: false, message: 'Path wajib diisi.' });
  }
  try {
    ensureConfigDir();
    const updated = getRecentWorkspaces().filter(
      (item) => String(item?.path || '').replace(/[\\/]+$/, '') !== target
    );
    fs.writeFileSync(recentWorkspacesFile, JSON.stringify(updated, null, 2), 'utf8');
    res.json({ success: true, recentWorkspaces: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/workspace/reveal - Open project folder in system Finder / Explorer
router.post('/reveal', (req, res) => {
  const rawPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
  if (!rawPath) {
    return res.status(400).json({ success: false, message: 'Path wajib diisi.' });
  }
  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved)) {
    return res.status(404).json({ success: false, message: 'Folder tidak ditemukan di disk.' });
  }
  try {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    const child = spawn(cmd, [resolved], { detached: true, stdio: 'ignore' });
    child.unref();
    res.json({ success: true, path: resolved });
  } catch (err) {
    res.status(500).json({ success: false, message: `Gagal membuka folder: ${err.message}` });
  }
});

function resolveWorkspaceRoot(rawRoot) {
  const candidate = typeof rawRoot === 'string' && rawRoot.trim() ? rawRoot.trim() : getDefaultWorkspacePath();
  const resolved = path.resolve(candidate);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return null;
  }
  return resolved;
}

const FILE_WALK_SKIP = new Set([
  ...IGNORED_DIRS,
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  '__pycache__',
  'target',
  '.venv',
  'venv',
]);

async function runGit(cwd, args, maxBuffer = 4 * 1024 * 1024) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, { cwd, maxBuffer, timeout: 15000 });
    return { ok: true, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    return { ok: false, stdout: err.stdout || '', stderr: err.stderr || err.message || '' };
  }
}

function splitDiffByFile(rawDiff) {
  const map = {};
  if (!rawDiff) return map;
  const chunks = rawDiff.split(/^diff --git /m).filter(Boolean);
  for (const chunk of chunks) {
    const full = `diff --git ${chunk}`;
    const headerMatch = full.match(/^diff --git a\/(.+?) b\/(.+?)$/m);
    if (headerMatch) {
      const filePath = headerMatch[2].replace(/^"|"$/g, '');
      map[filePath] = full.slice(0, 120000);
    }
  }
  return map;
}

function parseNumstat(output) {
  const stats = {};
  for (const line of String(output || '').split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length >= 3) {
      const add = parts[0] === '-' ? 0 : parseInt(parts[0], 10) || 0;
      const del = parts[1] === '-' ? 0 : parseInt(parts[1], 10) || 0;
      const filePath = parts.slice(2).join('\t').trim();
      stats[filePath] = { additions: add, deletions: del };
    }
  }
  return stats;
}

// GET /api/workspace/git-review?root=<path>
router.get('/git-review', async (req, res) => {
  const root = resolveWorkspaceRoot(req.query.root);
  if (!root) {
    return res.status(404).json({ success: false, message: 'Workspace tidak ditemukan.' });
  }
  const check = await runGit(root, ['rev-parse', '--is-inside-work-tree']);
  if (!check.ok || check.stdout.trim() !== 'true') {
    return res.json({
      success: true,
      isGitRepo: false,
      root,
      branch: '',
      summary: { additions: 0, deletions: 0, fileCount: 0 },
      staged: [],
      changes: [],
      diffs: {},
    });
  }

  const [branchRes, statusRes, unstagedStatRes, stagedStatRes, unstagedDiffRes, stagedDiffRes] = await Promise.all([
    runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(root, ['status', '--porcelain=v1', '-uall']),
    runGit(root, ['diff', '--numstat']),
    runGit(root, ['diff', '--cached', '--numstat']),
    runGit(root, ['diff', '--no-color']),
    runGit(root, ['diff', '--cached', '--no-color']),
  ]);

  const unstagedStats = parseNumstat(unstagedStatRes.stdout);
  const stagedStats = parseNumstat(stagedStatRes.stdout);
  const diffs = {
    ...splitDiffByFile(stagedDiffRes.stdout),
    ...splitDiffByFile(unstagedDiffRes.stdout),
  };

  const staged = [];
  const changes = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const rawLine of statusRes.stdout.split('\n')) {
    if (!rawLine || rawLine.length < 4) continue;
    const x = rawLine[0];
    const y = rawLine[1];
    let relPath = rawLine.slice(3).trim();
    if (relPath.includes(' -> ')) relPath = relPath.split(' -> ').pop().trim();
    relPath = relPath.replace(/^"|"$/g, '');
    const name = path.basename(relPath);
    const dir = path.dirname(relPath) === '.' ? '' : path.dirname(relPath);

    if (x !== ' ' && x !== '?') {
      const st = stagedStats[relPath] || { additions: 0, deletions: 0 };
      totalAdditions += st.additions;
      totalDeletions += st.deletions;
      staged.push({ path: relPath, name, dir, status: x, additions: st.additions, deletions: st.deletions });
    }
    if (y !== ' ' || x === '?') {
      const statusCode = x === '?' ? 'U' : y;
      let st = unstagedStats[relPath] || { additions: 0, deletions: 0 };
      if (statusCode === 'U' && !diffs[relPath]) {
        try {
          const abs = path.join(root, relPath);
          const stat = fs.statSync(abs);
          if (stat.isFile() && stat.size <= 64 * 1024) {
            const buf = fs.readFileSync(abs);
            if (!buf.includes(0)) {
              const lines = buf.toString('utf8').split('\n').slice(0, 300);
              st = { additions: lines.length, deletions: 0 };
              diffs[relPath] = `diff --git a/${relPath} b/${relPath}\nnew file\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`;
            }
          }
        } catch {}
      }
      totalAdditions += st.additions;
      totalDeletions += st.deletions;
      changes.push({ path: relPath, name, dir, status: statusCode, additions: st.additions, deletions: st.deletions });
    }
  }

  const uniqueFiles = new Set([...staged.map((f) => f.path), ...changes.map((f) => f.path)]);
  res.json({
    success: true,
    isGitRepo: true,
    root,
    branch: branchRes.stdout.trim(),
    summary: { additions: totalAdditions, deletions: totalDeletions, fileCount: uniqueFiles.size },
    staged,
    changes,
    diffs,
  });
});

// POST /api/workspace/git-commit
router.post('/git-commit', async (req, res) => {
  const root = resolveWorkspaceRoot(req.body?.root);
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const stageAll = req.body?.stageAll !== false;
  if (!root) {
    return res.status(404).json({ success: false, message: 'Workspace tidak ditemukan.' });
  }
  if (!message) {
    return res.status(400).json({ success: false, message: 'Pesan commit wajib diisi.' });
  }
  if (stageAll) {
    const addRes = await runGit(root, ['add', '-A']);
    if (!addRes.ok) {
      return res.status(400).json({ success: false, message: addRes.stderr || 'Gagal git add.' });
    }
  }
  const commitRes = await runGit(root, ['commit', '-m', message]);
  if (!commitRes.ok) {
    return res.status(400).json({ success: false, message: commitRes.stderr || commitRes.stdout || 'Gagal commit.' });
  }
  res.json({ success: true, output: (commitRes.stdout || commitRes.stderr).trim() });
});

// GET /api/workspace/files?root=<path>&q=<query>&limit=80
router.get('/files', async (req, res) => {
  const root = resolveWorkspaceRoot(req.query.root);
  if (!root) {
    return res.status(404).json({ success: false, message: 'Workspace tidak ditemukan.' });
  }
  const query = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(10, parseInt(req.query.limit, 10) || 80));
  const collected = [];

  // Prefer git ls-files when inside a git repo (fast, respects .gitignore, finds all files)
  const gitList = await runGit(root, ['ls-files', '--cached', '--others', '--exclude-standard']);
  if (gitList.ok && gitList.stdout) {
    const relPaths = gitList.stdout.split('\n').filter(Boolean);
    for (const relPath of relPaths) {
      const name = path.basename(relPath);
      if (query && !relPath.toLowerCase().includes(query) && !name.toLowerCase().includes(query)) {
        continue;
      }
      const fullPath = path.join(root, relPath);
      let mtimeMs = 0;
      let size = 0;
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        mtimeMs = st.mtimeMs;
        size = st.size;
      } catch {
        continue;
      }
      const dirName = path.dirname(relPath) === '.' ? '' : path.dirname(relPath);
      collected.push({
        path: relPath,
        name,
        dir: dirName,
        ext: path.extname(name).toLowerCase(),
        mtimeMs,
        size,
      });
    }
  } else {
    const MAX_SCAN = 8000;
    let scanned = 0;

    function walk(dir, depth) {
      if (depth > 7 || scanned >= MAX_SCAN) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (scanned >= MAX_SCAN) break;
        if (FILE_WALK_SKIP.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.') && entry.name !== '.github') continue;
          walk(fullPath, depth + 1);
        } else if (entry.isFile()) {
          scanned += 1;
          const relPath = path.relative(root, fullPath).split(path.sep).join('/');
          if (query && !relPath.toLowerCase().includes(query) && !entry.name.toLowerCase().includes(query)) {
            continue;
          }
          let mtimeMs = 0;
          let size = 0;
          try {
            const st = fs.statSync(fullPath);
            mtimeMs = st.mtimeMs;
            size = st.size;
          } catch {}
          const dirName = path.dirname(relPath) === '.' ? '' : path.dirname(relPath);
          collected.push({
            path: relPath,
            name: entry.name,
            dir: dirName,
            ext: path.extname(entry.name).toLowerCase(),
            mtimeMs,
            size,
          });
        }
      }
    }

    walk(root, 0);
  }
  collected.sort((a, b) => {
    if (query) {
      const aName = a.name.toLowerCase().startsWith(query) ? 1 : 0;
      const bName = b.name.toLowerCase().startsWith(query) ? 1 : 0;
      if (aName !== bName) return bName - aName;
    }
    return b.mtimeMs - a.mtimeMs;
  });

  res.json({
    success: true,
    root,
    total: collected.length,
    files: collected.slice(0, limit),
  });
});

// GET /api/workspace/file?root=<path>&file=<relPath>
router.get('/file', (req, res) => {
  const root = resolveWorkspaceRoot(req.query.root);
  const rel = typeof req.query.file === 'string' ? req.query.file.trim() : '';
  if (!root || !rel) {
    return res.status(400).json({ success: false, message: 'Parameter root dan file wajib diisi.' });
  }
  const resolved = path.resolve(root, rel);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return res.status(403).json({ success: false, message: 'Akses di luar workspace ditolak.' });
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return res.status(404).json({ success: false, message: 'File tidak ditemukan.' });
  }
  try {
    const stat = fs.statSync(resolved);
    const MAX_SIZE = 512 * 1024;
    if (stat.size > MAX_SIZE) {
      return res.json({
        success: true,
        path: rel,
        name: path.basename(resolved),
        size: stat.size,
        isBinary: false,
        truncated: true,
        content: fs.readFileSync(resolved, 'utf8').slice(0, MAX_SIZE),
      });
    }
    const buf = fs.readFileSync(resolved);
    const isBinary = buf.subarray(0, 8000).includes(0);
    const content = isBinary ? '' : buf.toString('utf8');
    res.json({
      success: true,
      path: rel,
      name: path.basename(resolved),
      size: stat.size,
      isBinary,
      truncated: false,
      lineCount: isBinary ? 0 : content.split('\n').length,
      content,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/workspace/terminal/exec
router.post('/terminal/exec', (req, res) => {
  const root = resolveWorkspaceRoot(req.body?.root);
  if (!root) {
    return res.status(404).json({ success: false, message: 'Workspace tidak ditemukan.' });
  }
  const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
  const rawCwd = typeof req.body?.cwd === 'string' && req.body.cwd.trim() ? path.resolve(req.body.cwd.trim()) : root;
  const cwd = fs.existsSync(rawCwd) && fs.statSync(rawCwd).isDirectory() ? rawCwd : root;
  const promptUser = os.userInfo().username || 'user';
  const promptHost = os.hostname().replace(/\.local$/, '');

  if (!command) {
    return res.json({ success: true, stdout: '', stderr: '', exitCode: 0, cwd, promptUser, promptHost });
  }

  const marker = '__ORION_PWD_MARKER__';
  const isWin = process.platform === 'win32';
  const shellBin = isWin ? 'cmd.exe' : (process.env.SHELL || '/bin/zsh');
  const wrappedCmd = isWin
    ? `${command} & echo ${marker} & cd`
    : `${command}\n__orion_rc=$?\nprintf "\\n${marker}%s\\n" "$PWD"\nexit $__orion_rc`;
  const shellArgs = isWin ? ['/c', wrappedCmd] : ['-c', wrappedCmd];

  const child = spawn(shellBin, shellArgs, {
    cwd,
    env: { ...process.env, TERM: 'dumb', FORCE_COLOR: '0' },
  });

  let stdout = '';
  let stderr = '';
  let finished = false;
  const MAX_OUT = 256 * 1024;

  const timer = setTimeout(() => {
    if (!finished) {
      child.kill('SIGTERM');
    }
  }, 30000);

  child.stdout.on('data', (chunk) => {
    if (stdout.length < MAX_OUT) stdout += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk) => {
    if (stderr.length < MAX_OUT) stderr += chunk.toString('utf8');
  });

  child.on('error', (err) => {
    clearTimeout(timer);
    if (finished) return;
    finished = true;
    res.status(500).json({ success: false, message: err.message });
  });

  child.on('close', (code) => {
    clearTimeout(timer);
    if (finished) return;
    finished = true;
    let nextCwd = cwd;
    const idx = stdout.lastIndexOf(marker);
    if (idx !== -1) {
      const after = stdout.slice(idx + marker.length).trim().split('\n')[0]?.trim();
      if (after && fs.existsSync(after)) nextCwd = after;
      stdout = stdout.slice(0, idx).replace(/\n$/, '');
    }
    res.json({
      success: true,
      stdout,
      stderr: stderr.replace(/\n$/, ''),
      exitCode: typeof code === 'number' ? code : 0,
      cwd: nextCwd,
      promptUser,
      promptHost,
    });
  });
});

export default router;
