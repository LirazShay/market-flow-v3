# Leumi market-data bookmarklet — local read-only configuration

Use only an approved HTTPS market-only page that permits credential-free market API requests and browser WebSocket communication to loopback. No bank credentials, authenticated banking session, security overrides, or remote upload. The user reported provider approval; actual endpoint accessibility and browser permission are not verified. If blocked, stop; do not change browser security settings.

## Windows PowerShell
From the repository with Node.js 22 and dependencies installed:

```powershell
npm install
$env:MARKETFLOW_SOURCE = "leumi"
$env:MARKETFLOW_MARKET_ORIGIN = "https://YOUR-APPROVED-MARKET-ORIGIN"
npm start
```

Replace the origin placeholder with the exact approved HTTPS market origin (no path, trailing slash or account details). No local key is required. The server rejects other browser origins, incorrect protocol, different source envelopes and non-loopback connections. Origin checks are not authentication against local programs or scripts on the approved origin. The same machine must run browser and server. Stop and remove both source settings before restarting the default synthetic mode.

Create a browser bookmark manually and set its URL to the entire single line from [leumi-bookmarklet.txt](leumi-bookmarklet.txt). Rebuild it after source changes with `npm run build:leumi`. Open only the approved market-only page, invoke the bookmark (no key prompt). The collector starts only when the local connection is accepted. If the browser denies the request or the provider refuses access, stop; no security bypass. The bookmark toggles stop/resume. Console events show handoff versus durable ACK. A source failure stops new acquisition; stop and click again to reinitialize only if there are no unconfirmed batches. Pending batches stay in RAM; do not close/reload while pending. A rejected batch may need investigation; retry does not imply success.

Open http://127.0.0.1:8765 and choose Leumi in the dashboard. The configured source is shown separately from selected history. One active ingress source; synthetic remains default. The 1-second collector schedule is not a full-universe freshness guarantee: sequential groups of 187 requests, spaced by at least 1 second, and non-overlap. Actual source cadence, browser handshake and DuckDB acceptance still require local verification. No trading actions are implemented.

## Local acceptance (user-run)
Before any authorized live check, stop other local servers and run `npm run test:all` with port 8765 free. Tests use invented records and disposable databases. In a new server session, verify /health reports the intended source and storageConfigured true. This is only configuration, not proof of writing. In the dashboard select the correct source and confirm stored counts and timestamps change after an acknowledged batch; distinguish source timestamp, acquisition, receipt and storage time. Check the coverage count and actual measured interval. Stop the bookmarklet before server shutdown, and confirm no outstanding batches. After restart, check that the stored history remains available. Do not treat a successful connection or a sent event as a committed write. The native run and actual authorized provider check remain the user's acceptance responsibility. No browser security settings should be changed.

### Windows CMD instead of PowerShell
```cmd
set MARKETFLOW_SOURCE=leumi
set MARKETFLOW_MARKET_ORIGIN=https://YOUR-APPROVED-MARKET-ORIGIN
npm start
```
Replace the origin placeholder with the approved credential-free market-only HTTPS origin. Old MARKETFLOW_LOCAL_TOKEN is ignored. Do not run the bookmarklet in an authenticated banking session.
