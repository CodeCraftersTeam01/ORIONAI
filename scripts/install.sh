#!/usr/bin/env bash
set -euo pipefail

# Orion AI One-Line Installer (macOS & Linux)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/CodeCraftersTeam01/ORIONAI/feat/cli-package/scripts/install.sh | bash

REPO_URL="${ORION_REPO_URL:-https://github.com/CodeCraftersTeam01/ORIONAI.git}"
BRANCH="${ORION_BRANCH:-feat/cli-package}"
INSTALL_DIR="${ORION_INSTALL_DIR:-$HOME/.orion/app}"
BIN_DIR="${ORION_BIN_DIR:-$HOME/.local/bin}"

echo ""
echo "✦ Orion AI Installer (macOS / Linux)"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "✗ Perintah '$1' tidak ditemukan. Silakan install '$1' terlebih dahulu."
    exit 1
  fi
}

need_cmd git
need_cmd node
need_cmd npm

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR:-0}" -lt 18 ]; then
  echo "✗ Node.js versi >= 18 diperlukan (saat ini: $(node -v))."
  exit 1
fi
echo "✓ Node.js $(node -v) terdeteksi"

# Install Bun if missing (required for Orion AI Engine)
if ! command -v bun >/dev/null 2>&1 && [ ! -x "$HOME/.bun/bin/bun" ]; then
  echo "→ Menginstall runtime Bun..."
  curl -fsSL https://bun.sh/install | bash
fi

BUN_BIN="$(command -v bun 2>/dev/null || echo "$HOME/.bun/bin/bun")"
if [ -x "$BUN_BIN" ]; then
  echo "✓ Bun $($BUN_BIN --version) siap"
else
  echo "⚠️  Bun belum terdeteksi; CLI akan berjalan dengan fallback klasik."
fi

mkdir -p "$(dirname "$INSTALL_DIR")"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "→ Memperbarui repository Orion AI di $INSTALL_DIR..."
  git -C "$INSTALL_DIR" fetch origin "$BRANCH" --depth=1
  git -C "$INSTALL_DIR" checkout "$BRANCH"
  git -C "$INSTALL_DIR" reset --hard "origin/$BRANCH"
else
  echo "→ Mengunduh Orion AI ($BRANCH) ke $INSTALL_DIR..."
  rm -rf "$INSTALL_DIR"
  git clone --depth=1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
fi

echo "→ Menginstall dependensi utama..."
ORION_SKIP_POSTINSTALL=1 npm --prefix "$INSTALL_DIR" install --omit=dev --no-audit --no-fund

echo "→ Membangun antarmuka Web GUI..."
npm --prefix "$INSTALL_DIR/packages/web" install --no-audit --no-fund
npm --prefix "$INSTALL_DIR/packages/web" run build

if [ -x "$BUN_BIN" ] && [ -f "$INSTALL_DIR/packages/cli/engine/package.json" ]; then
  echo "→ Menyiapkan Orion AI Engine..."
  (cd "$INSTALL_DIR/packages/cli/engine" && "$BUN_BIN" install)
fi

mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/orion" <<EOF
#!/usr/bin/env bash
export BUN_BIN="\${BUN_BIN:-$BUN_BIN}"
exec node "$INSTALL_DIR/bin/orion.js" "\$@"
EOF
chmod +x "$BIN_DIR/orion"
cp "$BIN_DIR/orion" "$BIN_DIR/orion-agent"
chmod +x "$BIN_DIR/orion-agent"

# Also symlink into /usr/local/bin if writable
if [ -d "/usr/local/bin" ] && [ -w "/usr/local/bin" ]; then
  ln -sf "$BIN_DIR/orion" /usr/local/bin/orion
  ln -sf "$BIN_DIR/orion-agent" /usr/local/bin/orion-agent
fi

# Ensure ~/.local/bin is in shell PATH
PATH_LINE='export PATH="$HOME/.local/bin:$PATH"'
for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
  if [ -f "$rc" ] && ! grep -q '\.local/bin' "$rc"; then
    printf '\n# Orion AI CLI\n%s\n' "$PATH_LINE" >> "$rc"
  elif [ ! -f "$rc" ] && [ "$rc" = "$HOME/.zshrc" ] && [ "$(uname -s)" = "Darwin" ]; then
    printf '# Orion AI CLI\n%s\n' "$PATH_LINE" > "$rc"
  fi
done

echo ""
echo "✓ Orion AI berhasil diinstall!"
echo "  Lokasi   : $INSTALL_DIR"
echo "  Perintah : orion"
echo ""
if ! command -v orion >/dev/null 2>&1; then
  echo "💡 Jalankan perintah berikut agar 'orion' langsung aktif di terminal ini:"
  echo "   export PATH=\"$BIN_DIR:\$PATH\""
  echo ""
fi
echo "Ketik 'orion' untuk memulai!"
