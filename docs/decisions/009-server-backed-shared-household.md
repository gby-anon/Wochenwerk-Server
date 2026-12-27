# ADR 009 — Server-backed shared household

- Status: proposed implementation
- Date: 2026-12-25

## Decision

The household's canonical state is stored by the application server in SQLite.
Browsers retain an IndexedDB working mirror for compatibility with the existing
application data layer. The server serves both application routes and a same-origin
JSON API. Server-Sent Events announce revisions so connected clients can refresh.

The deployment is intended for a trusted, internal household network behind the
reverse proxy. The application does not implement user accounts. State-changing
requests require a matching `Origin` host; the API does not enable cross-origin
resource sharing.

## Data and deployment

SQLite lives at `/data/wochenwerk.sqlite` and uses WAL mode with full synchronous
writes. The Compose file bind-mounts `/opt/docker/stacks/wochenwerk/data` and joins
the existing external Docker network `backend`. The service publishes no host port;
the reverse proxy reaches container port 3000 over that network.

## Synchronization behavior and limits

The browser uploads a complete household snapshot after local writes. A monotonically
increasing revision rejects stale writes; on conflict, the browser reloads the latest
server snapshot. SSE carries revision notifications, not household content.

This first implementation is a simple shared-state synchronization mechanism, not
a field-level merge engine. If two clients edit different records at almost the
same time, a stale snapshot can be rejected and the client reloads the server copy.
The application should be used with one active editor at a time until per-record
operations and conflict-aware merging are implemented. The server database and its
backup must be protected as household data.

## Consequences

- Calendar and board clients use the same central household state.
- Browser IndexedDB is a cache, not the canonical copy.
- Folder synchronization is not started by either application entry point.
- Existing JSON backup import/export remains available.
- A separate backup process for the SQLite database is required; copy the database
  using SQLite's backup API or a consistent SQLite-aware backup procedure, not by
  copying only the main file while WAL writes are active.
