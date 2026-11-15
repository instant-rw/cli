#!/bin/sh
# Installs the Instant CLI: curl -fsSL https://instant.rw/install.sh | sh
# Optional: INSTANT_VERSION=0.1.0 (default: latest), INSTANT_INSTALL_DIR (default: $HOME/.instant/bin)
set -eu

REPO="instant-rw/cli"
INSTALL_DIR="${INSTANT_INSTALL_DIR:-$HOME/.instant/bin}"

say() { printf '%s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

detect_os() {
  case "$(uname -s)" in
    Darwin) echo darwin ;;
    Linux) echo linux ;;
    *) fail "unsupported system $(uname -s). On Windows run: irm https://instant.rw/install.ps1 | iex. Anywhere with Node 20+: npm i -g instant-cloud" ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    x86_64 | amd64) echo x64 ;;
    arm64 | aarch64) echo arm64 ;;
    *) fail "unsupported CPU $(uname -m). Anywhere with Node 20+: npm i -g instant-cloud" ;;
  esac
}

is_musl() {
  if have ldd && ldd --version 2>&1 | grep -qi musl; then return 0; fi
  ls /lib/ld-musl-* >/dev/null 2>&1
}

download() {
  if have curl; then curl -fsSL "$1" -o "$2"
  elif have wget; then wget -qO "$2" "$1"
  else fail "curl or wget is required"; fi
}

sha256_of() {
  if have sha256sum; then sha256sum "$1" | cut -d ' ' -f 1
  elif have shasum; then shasum -a 256 "$1" | cut -d ' ' -f 1
  else fail "sha256sum or shasum is required to verify the download"; fi
}

add_to_path() {
  case ":$PATH:" in *":$INSTALL_DIR:"*) return 0 ;; esac
  shell_name="$(basename "${SHELL:-sh}")"
  case "$shell_name" in
    zsh) rc="${ZDOTDIR:-$HOME}/.zshrc"; line="export PATH=\"$INSTALL_DIR:\$PATH\"" ;;
    bash)
      if [ -f "$HOME/.bashrc" ] || [ ! -f "$HOME/.bash_profile" ]; then rc="$HOME/.bashrc"; else rc="$HOME/.bash_profile"; fi
      line="export PATH=\"$INSTALL_DIR:\$PATH\""
      ;;
    fish) rc="$HOME/.config/fish/config.fish"; line="fish_add_path \"$INSTALL_DIR\"" ;;
    *) rc="$HOME/.profile"; line="export PATH=\"$INSTALL_DIR:\$PATH\"" ;;
  esac
  if [ -f "$rc" ] && grep -qF "$INSTALL_DIR" "$rc"; then return 0; fi
  mkdir -p "$(dirname "$rc")"
  printf '\n# Instant CLI\n%s\n' "$line" >> "$rc"
  say "Added $INSTALL_DIR to your PATH in $rc. Open a new terminal, or run: $line"
}

main() {
  os="$(detect_os)"
  arch="$(detect_arch)"
  target="$os-$arch"
  if [ "$os" = linux ] && is_musl; then target="$target-musl"; fi

  asset="instant-$target.tar.gz"
  if [ -n "${INSTANT_VERSION:-}" ]; then
    base="https://github.com/$REPO/releases/download/v${INSTANT_VERSION#v}"
  else
    base="https://github.com/$REPO/releases/latest/download"
  fi

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT INT TERM

  say "Downloading $asset..."
  download "$base/$asset" "$tmp/$asset" || fail "couldn't download $base/$asset"
  download "$base/checksums.txt" "$tmp/checksums.txt" || fail "couldn't download $base/checksums.txt"

  expected="$(grep "  $asset\$" "$tmp/checksums.txt" | cut -d ' ' -f 1 || true)"
  [ -n "$expected" ] || fail "no checksum listed for $asset"
  actual="$(sha256_of "$tmp/$asset")"
  [ "$expected" = "$actual" ] || fail "checksum mismatch for $asset, nothing was installed"

  tar -xzf "$tmp/$asset" -C "$tmp" instant
  mkdir -p "$INSTALL_DIR"
  chmod +x "$tmp/instant"
  mv -f "$tmp/instant" "$INSTALL_DIR/instant"

  say "Installed instant $("$INSTALL_DIR/instant" --version) to $INSTALL_DIR/instant"
  add_to_path
  say "Next: instant login"
}

main
