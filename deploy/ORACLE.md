# Oracle Cloud Always Free (Ampere A1, ARM64)

Follow [README.md](README.md), with the differences below.

## Instance

| Setting | Value |
|---|---|
| Shape | `VM.Standard.A1.Flex`, 2 OCPU, 6 to 12 GB |
| Image | Canonical Ubuntu 24.04 (aarch64) |
| Boot volume | 100 GB |
| Region | Your **home region** (Always Free compute only exists there) |

Terms read from Oracle's Always Free page on 2026-12-29; check them again before relying on them:

- A1 allowance: 2 OCPUs and 12 GB in total. Block storage: 200 GB in total.
- "Out of host capacity" on creation: try another availability domain, or later.
- **Idle reclamation:** Oracle may reclaim an instance when, over 7 days, 95th-percentile CPU,
  network and memory are all under 20%. A quiet demo can meet this. Keep off-server backups.

## Open ports 80 and 443 in two places

1. In the console: the subnet's security list (or a network security group), ingress TCP 80 and 443 from `0.0.0.0/0`.
2. On the server, because Oracle's Ubuntu images ship restrictive iptables rules:

```bash
sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
sudo netfilter-persistent save
```

## Off-server backups

1. Create a private Object Storage bucket (Always Free includes 20 GB).
2. On the bucket, create a **pre-authenticated request** that permits object **writes** only, with an
   expiry date. Note the date: uploads fail after it.
3. Add a lifecycle rule that deletes objects after 30 days, so the bucket does not fill.
4. On the server, from `remitx-api/` (the URL ends in `/o/`):

```bash
umask 077
echo "BACKUP_UPLOAD_URL='PASTE_THE_URL'" > deploy/backup.env
bash deploy/backup.sh        # must end with "copied off the server"
bash deploy/install-cron.sh  # nightly at 01:00
```

The bucket is in the same Oracle account as the server. Download a copy elsewhere now and then.
Keep `deploy/.env.prod` and `deploy/keys/` somewhere safe too: backups do not include them.

## Redeploy

```bash
bash deploy/redeploy.sh
```

It checks the incoming commits, backs up, rebuilds, restarts, and returns to the previous images
if the new ones are unhealthy.

- If the off-server upload fails (for example, an expired request URL), the redeploy stops
  before changing anything.
- A rollback restores the images, not the code checkout. Fix the code and push before
  redeploying; `--no-pull` would rebuild the broken version.

## Rebuild on a new instance

Follow README steps 1 to 4, download the latest two backup files, then:

```bash
bash deploy/restore.sh db-YYYYMMDD-HHMMSS.dump uploads-YYYYMMDD-HHMMSS.tar.gz
```

Then publish with TLS (README step 6).

## ARM64 status (checked 2026-12-29)

Checked from published images, release files and the lockfiles. **The stack has not been built or
run on ARM64**, so treat the first deploy on the instance as that test.

| Dependency | ARM64 |
|---|---|
| `node:22-bookworm-slim`, `nginx:1.28-alpine`, `postgres:16-alpine`, `redis:7-alpine` | `linux/arm64` image published |
| `bcrypt` 5.1.1 | prebuilt `linux-arm64-glibc` binary in its release |
| `msgpackr-extract` (used by BullMQ), `rollup`, `esbuild` | ARM64 packages listed in the lockfiles |
