# Wochenwerk Server deployment

This repository contains the server-backed implementation of Wochenwerk. One
Node.js service serves the frontend and REST API; household data is stored
centrally in SQLite at `/data/wochenwerk.sqlite`. Server-sent events (SSE)
notify connected clients about changes.

## Requirements

- Docker Engine
- Docker Compose v2
- A trusted internal network
- An existing Docker network named `backend` when using a reverse proxy attached
  to that network (for example, Nginx Proxy Manager)
- Access to the public Docker Hub image

The Compose file stores persistent data in a `data/` directory next to
`compose.yaml`. You can keep the deployment files wherever it suits your system;
no fixed host installation path is required.

## Install

Download the deployment files and enter the directory containing `compose.yaml`.
Create a `.env` file next to it with your Docker Hub namespace:

```dotenv
DOCKERHUB_USERNAME=your-dockerhub-username
WOCHENWERK_TAG=latest
```

The image is public, so no Docker Hub login is required on the deployment host.
The namespace must match the Docker Hub account that owns the
`wochenwerk-server` repository.

Create the persistent data directory and make it writable by the container's
unprivileged Node.js user (UID/GID 1000):

```bash
sudo mkdir -p ./data
sudo chown -R 1000:1000 ./data
sudo chmod 750 ./data
```

If you use a reverse proxy, ensure that its Docker network exists. Create it once
if necessary:

```bash
sudo docker network create backend
```

If your reverse proxy uses a different Docker network, change the network name
in `compose.yaml` to match that existing network and attach both containers to
it.

Pull and start the application:

```bash
sudo docker compose pull
sudo docker compose up -d
sudo docker compose ps
sudo docker compose logs -f wochenwerk
```

## Test an open pull request

For pull requests originating from a branch in this repository, GitHub Actions
builds and publishes a test image tagged with the PR number, for example
`pr-8`. Pull requests from forks are built without publishing secrets or images.

Set the desired tag in the `.env` file:

```dotenv
WOCHENWERK_TAG=pr-8
```

Then update the container:

```bash
sudo docker compose pull
sudo docker compose up -d
```

After testing, set `WOCHENWERK_TAG=latest` again to return to the stable main
image. The SQLite data directory is unchanged when switching image tags.

## Access through a reverse proxy

The default Compose configuration exposes port `3000` only to other containers
on the `backend` Docker network; it does not publish a host port.

In Nginx Proxy Manager (or an equivalent reverse proxy), configure the upstream:

- Scheme: `http`
- Forward hostname: `wochenwerk`
- Forward port: `3000`
- Proxy and application container must share the same Docker network

Terminate HTTPS at the reverse proxy. Restrict access to the intended internal
network/VLAN using the proxy and firewall.

## Direct access without a reverse proxy

For a trusted LAN without a reverse proxy, the application can publish port
`3000` on the Docker host. In `compose.yaml`, uncomment the optional port mapping
under the `wochenwerk` service:

```yaml
ports:
  - "3000:3000"
```

Then apply the change from the directory containing `compose.yaml`:

```bash
sudo docker compose up -d
```

Open `http://<docker-host>:3000` from a client on the LAN. This is plain HTTP.
Use the host firewall to allow port `3000` only from trusted LAN addresses. Do
not expose this port or the unauthenticated application to the Internet.

## Data, backups and updates

- Persistent database: `data/wochenwerk.sqlite` next to `compose.yaml` on the
  host, mounted as `/data/wochenwerk.sqlite` in the container.
- Keep the `data/` directory and the `.env` file out of version control.
- SQLite uses WAL mode. Use a SQLite-aware backup method (for example, SQLite's
  online backup API or `VACUUM INTO`) rather than copying only the main database
  file while the application is running; committed changes may still be in the WAL file.
- The JSON export in the application is an additional recovery option, not a
  replacement for a consistent database backup.
- Every push to `main` publishes a new `latest` image. Git tags starting
  with `v` also publish version tags.
- Update the running container from the deployment directory:

```bash
sudo docker compose pull
sudo docker compose up -d
```

## Security

This deployment currently has no user login or authentication. It is intended
only for a trusted internal household network. Keep it behind an appropriately
restricted reverse proxy or firewall and never publish it to the public Internet.
