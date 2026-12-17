# VHP Legacy HTNG Reliability Update

This patch updates only the Legacy HTNG processing path. It prevents XML overwrite during same-second requests, adds access and processing logs, and provides a standalone archive script.

## Files to copy into the existing repository

Copy the included files to the same relative paths in your project. Replace existing files where paths already exist.

### Modified files

- `app.js`
- `controllers/legacy/legacyController.js`
- `services/legacy/legacyFileService.js`
- `helpers/legacy/legacyMessage.js`
- `helpers/legacy/legacySoapResponse.js`
- `middlewares/errorHandler.js`

### New files

- `services/legacy/legacyLogService.js`
- `middlewares/legacyRequestLogger.js`
- `jobs/archiveLegacy.js`

No changes are required to Amadeus or General controllers. No new NPM package is required. The archive CLI uses the project's existing `dotenv` dependency.

## 1. Collision-safe XML creation

The existing normal filenames are preserved. If a filename already exists, the service tries a suffix based on reservation number and EchoToken, then either identifier individually, then WS-Addressing MessageID, and finally a UUID. XML files are created with exclusive `wx`, so an existing file cannot be overwritten.

Reservation number extraction prefers `HotelReservationID` with `ResID_Type="10"`. `UniqueID Type="10"` is used only as a fallback. `/` and other filename-unsafe characters are replaced when used in a collision suffix (for example `10943/1` becomes `10943_1`).

## 2. Request access logging

`app.js` registers `legacyRequestLogger` before Express body parsers. It filters to `POST /vhpws/htng.xml`, so malformed/oversized XML requests that fail during body parsing are still visible.

Each request receives an `X-Request-ID` response header. The console log records timestamp (WIB), request ID, verified username, IP, method, endpoint, HTTP status, and duration. Invalid authentication is logged with username `unknown`. Authorization headers, passwords, and XML bodies are never logged.

## 3. Processing log inside raw

After Basic Auth succeeds, each Legacy request attempts to append one entry to:

- HotelCode available: `DRIVE/userId/hotelCode/raw/legacy_YYYYMMDD.log`
- HotelCode unavailable: `DRIVE/userId/raw/legacy_YYYYMMDD.log`

Entries include request ID, verified username, client IP, message type, HotelCode, reservation number, EchoToken, generated filename, and `XML Generation: SUCCESS` or `ERROR`.

A successful XML write remains successful even if the diagnostic log append fails; the failure is written to the application console so the vendor is not prompted to retry an already-saved request. Processing log appends are serialized within one Node.js process.

## 4. Archive old Legacy files

The standalone `jobs/archiveLegacy.js` script moves previous-WIB-day `.xml` and `.log` files into an `archive` folder beside each `raw` folder:

- Hotel folder: `DRIVE/userId/hotelCode/raw` -> `DRIVE/userId/hotelCode/archive`
- User-level raw folder: `DRIVE/userId/raw` -> `DRIVE/userId/archive`

It scans only usernames configured in `CLIENTS`, and only their user-level raw folder and immediate hotel-level raw folders. It does not scan the drive recursively, does not move debug folders, and does not delete archived files. Existing archive filenames are never overwritten.

### Dry-run

From the project root:

```powershell
node jobs/archiveLegacy.js --dry-run
```

Review the output before enabling the scheduled task.

### Manual run

```powershell
node jobs/archiveLegacy.js
```

### Windows Task Scheduler

Configure a daily task at 00:10 WIB. Use the full path to `node.exe` as Program/script, `"C:\path\to\project\jobs\archiveLegacy.js"` as arguments, and the project root as Start in. Set the task to not start a new instance if one is already running. The Windows account must have access to the configured DRIVE folders.

See `docs/LEGACY_ARCHIVE_TASK_SCHEDULER.md` for full instructions. Support's weekly archive deletion remains a separate task.

## 5. Run tests

The tests use Node's built-in test runner; no test package is needed:

```powershell
node --test tests/*.test.js
```

The controller orchestration tests use a small parser test double because this patch workspace does not include the project's installed `fast-xml-parser` package. The real application continues to use its existing `fast-xml-parser` dependency; perform one real XML staging test after copying the files.

## Operational notes

- Keep the existing `.env` values for `DRIVE` and `CLIENTS`; no new environment variables are required.
- The archive job calculates the day boundary in `Asia/Jakarta` regardless of the Windows machine's timezone. The Task Scheduler trigger itself should be configured for 00:10 WIB.
- If multiple Node.js processes write to the same shared raw folder, the in-process processing-log queue does not provide cross-process locking. XML filename collision protection does work across processes because it uses exclusive file creation.
- The archive job uses file modification time and archives only files older than the current Jakarta day's midnight.

- The request middleware records `req.ip` as Express sees it. If the service is behind NGINX or another reverse proxy, configure Express `trust proxy` for only the known proxy hop(s) so the logged IP is the original client IP; do not blindly trust arbitrary `X-Forwarded-For` values.
