#!/usr/bin/env bash
# VISABEL Ubuntu worker installer.
# Run as root on the Ubuntu laptop that will execute deployments:
#   sudo bash deploy/install-worker.sh
set -euo pipefail

INSTALL_DIR="${VISABEL_DIR:-/opt/visabel}"
SERVICE_USER="${VISABEL_USER:-visabel}"
REPO_URL="${VISABEL_REPO_URL:-}"

echo "==> Installing system packages"
apt-get update -qq
apt-get install -y -qq git curl ca-certificates

if ! command -v node >/dev/null 2>&1; then
  echo "==> Installing Node.js 20"
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y -qq nodejs
fi
node --version

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker"
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "==> Installing cloudflared (Cloudflare Tunnel)"
  curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb || apt-get install -y -f
fi
cloudflared --version || true

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  echo "==> Creating service user $SERVICE_USER"
  useradd --system --home "$INSTALL_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
fi
usermod -aG docker "$SERVICE_USER" || true

if [ ! -d "$INSTALL_DIR/worker" ]; then
  echo "==> Cloning VISABEL into $INSTALL_DIR"
  if [ -z "$REPO_URL" ]; then
    echo "Set VISABEL_REPO_URL to your repository URL, or clone it manually first."
    exit 1
  fi
  git clone "$REPO_URL" "$INSTALL_DIR"
fi

echo "==> Installing worker dependencies"
cd "$INSTALL_DIR/worker"
sudo -u "$SERVICE_USER" npm install --omit=dev

if [ ! -f "$INSTALL_DIR/.env" ]; then
  echo "==> Creating $INSTALL_DIR/.env — EDIT IT before starting the service"
  cat > "$INSTALL_DIR/.env" <<EOF
NODE_ENV=production
WORKER_SERVER_URL=https://your-visabel-api.example.com
WORKER_SHARED_SECRET=change-me-to-match-the-server
WORKER_EXECUTOR=docker
WORKER_TUNNEL=cloudflare
WORKER_POLL_INTERVAL_MS=2500
EOF
  chmod 600 "$INSTALL_DIR/.env"
fi

echo "==> Installing systemd unit"
cp "$INSTALL_DIR/deploy/visabel-worker.service" /etc/systemd/system/visabel-worker.service
systemctl daemon-reload
systemctl enable visabel-worker.service

echo ""
echo "Done. Next steps:"
echo "  1. Edit $INSTALL_DIR/.env (server URL + shared secret)."
echo "  2. Ensure the user '$SERVICE_USER' can reach Docker: sudo -u $SERVICE_USER docker ps"
echo "  3. Start:  sudo systemctl start visabel-worker"
echo "  4. Logs:   journalctl -u visabel-worker -f"
