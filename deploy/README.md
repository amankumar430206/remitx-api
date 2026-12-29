# Single-server demo deployment

Web, API, PostgreSQL and Redis on one Ubuntu 24.04 server (2 vCPU, 4 GB RAM, 80 GB SSD).

```
internet → Nginx on the server (TLS) → web container (Nginx + React build)
                                         └→ api container → postgres, redis
```

## Before you start

- A DNS A record for your domain pointing at the server.
- Firewall: 80 and 443 open; 22 open to your IP only.

## 1. Prepare the server

```bash
sudo apt update && sudo apt install -y git nginx certbot python3-certbot-nginx openssl
# Install Docker Engine and the Compose plugin: https://docs.docker.com/engine/install/ubuntu/
sudo usermod -aG docker $USER   # then log out and in

sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Get the code

Clone `remitx-api` and `remitx-web` **side by side** (the web image is built from `../remitx-web`).
Clone fresh, and check the commits you are deploying.

## 3. Configure

From `remitx-api/`:

```bash
bash deploy/init.sh demo.example.com
alias dc='docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml'
```

`deploy/.env.prod` and `deploy/keys/` hold secrets. They are git-ignored; keep a copy somewhere safe.

Public signup (`/onboard`) confirms each address by email. It stays closed until `SMTP_HOST` and `APP_URL` are set in `.env.prod`; `init.sh` does not add `APP_URL` to a file that already exists. Set `PUBLIC_SIGNUP_ENABLED=false` for invite-only installs.

## 4. Start

```bash
dc up -d --build
dc ps
curl http://127.0.0.1:8080/health
```

Migrations run automatically before the API starts.

## 5. Load demo data, then change the seeded passwords

Do both **before** step 6: the seed passwords are written in the source code.

```bash
dc run --rm api npx knex seed:run --env development
read -rsp 'New demo password: ' DEMO_PASSWORD && export DEMO_PASSWORD && echo
dc run --rm -e DEMO_PASSWORD api node deploy/set-demo-passwords.js
unset DEMO_PASSWORD
```

## 6. Publish with TLS

```bash
sudo cp deploy/host-nginx.conf /etc/nginx/sites-available/remitx
sudo sed -i 's/demo.example.com/YOUR.DOMAIN/' /etc/nginx/sites-available/remitx
sudo ln -s /etc/nginx/sites-available/remitx /etc/nginx/sites-enabled/remitx
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d YOUR.DOMAIN
```

## Day to day

| Task | Command (from `remitx-api/`) |
|---|---|
| Update | `bash deploy/redeploy.sh` |
| Logs | `dc logs -f api` |
| Restart the API | `dc restart api` |
| Stop (keeps data) | `dc down` |
| Back up | `bash deploy/backup.sh` |

`dc down -v` **deletes the database and uploads**.

Nightly backup: `bash deploy/install-cron.sh`. Restore: `bash deploy/restore.sh <db.dump> [uploads.tar.gz]`.
For Oracle Cloud (ARM64) and off-server copies, see [ORACLE.md](ORACLE.md).

## Demo limits

- Every visitor lands in the default `remitx` workspace unless they sign in to another one.
  Per-workspace subdomains need `proxy_set_header Host $host;` in `nginx.conf` plus wildcard DNS and TLS.
- API request logs include the notification stream URL, which carries a short-lived access token.
  Restrict who can read the logs.
- Use no real customer or KYC data.

## Scaling up

1. Resize the server (4 vCPU / 8 GB, then 8 / 16). No file changes.
2. Move PostgreSQL to a managed service: set `POSTGRES_URL` in the compose file and drop the `postgres` service.
3. Run several API instances: first move `uploads` to object storage, and check that live
   notifications reach users connected to any instance.
