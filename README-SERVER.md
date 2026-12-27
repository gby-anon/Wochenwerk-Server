# Wochenwerk Server deployment

This fork runs the calendar and board from one Node.js service. The canonical
household snapshot is stored in SQLite at `/data/wochenwerk.sqlite`.

## Build and deploy

The included `compose.yaml` assumes that the Docker network `backend` already exists
and that the host data directory is `/opt/docker/stacks/wochenwerk/data`.

```bash
mkdir -p /opt/docker/stacks/wochenwerk/data
# Ensure the directory is writable by UID 1000 (the image's node user).
sudo chown -R 1000:1000 /opt/docker/stacks/wochenwerk/data
cd /opt/docker/stacks/wochenwerk
# Put this repository's files in this directory, then:
docker compose -f compose.yaml up -d --build
```

In Nginx Proxy Manager, create a proxy host pointing to container `wochenwerk`,
port `3000`, on the `backend` Docker network. Enable HTTPS at the proxy. Do not
publish port 3000 on the host. Restrict access to the internal network/VLAN at the
proxy and firewall.

## Important

This initial server mode is intended for a trusted internal household network and
has no user login. Do not expose it directly to the Internet. Back up the SQLite
database with a SQLite-aware method that includes committed WAL contents. Keep the
existing JSON backup export as an additional recovery path.

The initial synchronization uses revisioned full snapshots. Avoid concurrent edits
from multiple clients until per-record conflict handling is added.
