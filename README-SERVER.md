# Wochenwerk Server deployment

This fork runs the calendar and board from one Node.js service. Household data is
stored centrally in SQLite at `/data/wochenwerk.sqlite`. The same service serves
the frontend and the REST API; server-sent events (SSE) notify connected clients
about changes.

## Requirements

- Docker Engine
- Docker Compose v2
- A trusted internal network
- An existing Docker network named `backend` when using a reverse proxy attached
  to that network (for example, Nginx Proxy Manager)

The supplied Compose file uses `/opt/docker/stacks/wochenwerk/data` on the host
for persistent database storage. Change the bind-mount path in `compose.yaml`
if you want to use another location.

## Install

Clone the repository and prepare the persistent data directory:

```bash
git clone https://github.com/gby-anon/Wochenwerk-Server.git
cd Wochenwerk-Server

sudo mkdir -p /opt/docker/stacks/wochenwerk/data
sudo chown -R 1000:1000 /opt/docker/stacks/wochenwerk/data
sudo chmod 750 /opt/docker/stacks/wochenwerk/data
```

The container runs as the Node image's unprivileged user (UID/GID 1000), so the
host directory must be writable by that user.

If you use a reverse proxy, ensure that its Docker network exists. Create it once
if necessary:

```bash
sudo docker network create backend
```

Deploy the application:

```bash
sudo docker compose up -d --build
sudo docker compose ps
sudo docker compose logs -f wochenwerk
```

## Access through a reverse proxy

The default Compose configuration exposes port `3000` only to other containers
on the `backend` Docker network; it does not publish a host port.

In Nginx Proxy Manager (or an equivalent reverse proxy), configure the upstream:

- Scheme: `http`
- Forward hostname: `wochenwerk`
- Forward port: `3000`
- Proxy and application container must share the `backend` network

Terminate HTTPS at the reverse proxy. Restrict access to the intended internal
network/VLAN using the proxy and firewall.

## Direct access without a reverse proxy

For a small trusted LAN without a reverse proxy, the application can publish port
`3000` on the Docker host. In `compose.yaml`, uncomment the optional port mapping
under the `wochenwerk` service:

```yaml
ports:
  - "3000:3000"
```

Then apply the change:

```bash
sudo docker compose up -d
```

Open `http://<docker-host>:3000` from a client on the LAN. This is plain HTTP.
Use the host firewall to allow port `3000` only from trusted LAN addresses. Do
not expose this port or the unauthenticated application to the Internet.

## Data, backups and updates

- Persistent database: `/opt/docker/stacks/wochenwerk/data/wochenwerk.sqlite`
  on the host, mounted as `/data/wochenwerk.sqlite` in the container.
- SQLite uses WAL mode. Use a SQLite-aware backup method (for example, SQLite's
  online backup API or `VACUUM INTO`) rather than copying only the main database
  file while the application is running; committed changes may still be in the
  WAL file.
- The JSON export in the application is an additional recovery option, not a
  replacement for a consistent database backup.
- To update an existing checkout:

```bash
cd /opt/docker/stacks/wochenwerk
git pull
sudo docker compose up -d --build
```

## Security

This deployment currently has no user login or authentication. It is intended
only for a trusted internal household network. Keep it behind an appropriately
restricted reverse proxy or firewall and never publish it to the public Internet.
