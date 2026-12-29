#!/usr/bin/env bash
# Creates deploy/.env.prod and the JWT key pair. Existing files are left alone.
# Usage: bash deploy/init.sh demo.example.com
set -euo pipefail

domain="${1:?usage: bash deploy/init.sh <domain>}"
cd "$(dirname "$0")"

if [ ! -f keys/private.pem ]; then
  mkdir -p keys
  openssl genrsa -out keys/private.pem 2048
  openssl rsa -in keys/private.pem -pubout -out keys/public.pem
  # The folder is private to this user; the files stay readable by the container user
  chmod 700 keys
  chmod 644 keys/private.pem keys/public.pem
  echo "Created keys/"
fi

if [ ! -f .env.prod ]; then
  umask 077
  cat > .env.prod <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
ALLOWED_ORIGINS=https://${domain}
APP_URL=https://${domain}
DEFAULT_PROVIDER=manual
LOG_LEVEL=info

# Optional: email (leave blank for no real mail)
PUBLIC_SIGNUP_ENABLED=true
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=

# Optional: Zoqq sandbox
ZOQQ_API_KEY=
ZOQQ_PRODUCT_ID=
ZOQQ_CLIENT_KEY=
ZOQQ_CLIENT_SECRET=
ZOQQ_EMAIL=
EOF
  echo "Created .env.prod"
fi
