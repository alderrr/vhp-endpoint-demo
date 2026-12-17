'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const LOG_TIMEZONE = 'Asia/Jakarta';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const ARCHIVE_EXTENSIONS = new Set(['.xml', '.log']);

const validateFolderSegment = (value, label) => {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value) ||
    /[. ]$/.test(value) ||
    value === '.' ||
    value === '..'
  ) {
    throw new Error(`Invalid ${label} in archive configuration`);
  }
};

const getJakartaDayStart = (date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: LOG_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]),
  );

  // Jakarta is UTC+07:00 and does not observe daylight-saving time.
  return Date.UTC(values.year, values.month - 1, values.day) - (7 * 60 * 60 * 1000);
};

const getUserIdsFromClients = (clients) => {
  if (!Array.isArray(clients)) throw new Error('CLIENTS must be a JSON array');
  const userIds = new Set();

  for (const credential of clients) {
    if (typeof credential !== 'string') continue;
    const separator = credential.indexOf(':');
    if (separator <= 0) continue;
    const userId = credential.slice(0, separator).trim();
    validateFolderSegment(userId, 'CLIENTS username');
    userIds.add(userId);
  }

  return [...userIds];
};


/** Filename prefixes used by non-CMGRP Legacy clients are distinct from Amadeus/General. */
const isLegacyRequestXmlFile = (fileName) =>
  /^(?:RateRQ|NotifRQ|AvailRQ|GroupBlockRQ|InventoryRQ|Request_Body)_\d{4}-\d{2}-\d{2}_\d{1,5}(?:_[A-Za-z0-9_-]+)*\.xml$/i.test(fileName);

const extractLegacyXmlFileNames = (logContent) => {
  const fileNames = new Set();
  const entries = String(logContent).split(/={20,}\s*/);

  for (const entry of entries) {
    if (!/^XML Generation\s*:\s*SUCCESS\s*$/m.test(entry)) continue;
    const match = entry.match(/^Filename\s*:\s*(.+)$/m);
    if (!match) continue;
    const fileName = match[1].trim();
    if (
      fileName !== '-' &&
      !/[\\/]/.test(fileName) &&
      path.basename(fileName) === fileName &&
      /^[A-Za-z0-9_.-]+\.xml$/i.test(fileName)
    ) {
      fileNames.add(fileName);
    }
  }

  return fileNames;
};

const getDirectoryState = async (directory) => {
  try {
    const stats = await fs.lstat(directory);
    return { exists: true, isDirectory: stats.isDirectory() && !stats.isSymbolicLink() };
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, isDirectory: false };
    throw error;
  }
};

const ensureArchiveDirectory = async (archivePath) => {
  const state = await getDirectoryState(archivePath);
  if (state.exists && !state.isDirectory) {
    throw new Error(`Archive destination is not a normal directory: ${archivePath}`);
  }
  if (!state.exists) {
    try {
      await fs.mkdir(archivePath, { recursive: false });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const racedState = await getDirectoryState(archivePath);
      if (!racedState.isDirectory) throw new Error(`Archive destination is not a normal directory: ${archivePath}`);
    }
  }
};

const moveFileWithoutOverwrite = async (sourcePath, destinationPath, beforeStats) => {
  const parsed = path.parse(destinationPath);
  let targetPath = destinationPath;

  for (;;) {
    try {
      await fs.copyFile(sourcePath, targetPath, constants.COPYFILE_EXCL);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') {
        await fs.unlink(targetPath).catch(() => {});
        throw error;
      }
      targetPath = path.join(parsed.dir, `${parsed.name}_${randomUUID()}${parsed.ext}`);
    }
  }

  try {
    const [afterStats, copiedStats] = await Promise.all([
      fs.stat(sourcePath),
      fs.stat(targetPath),
    ]);

    if (
      beforeStats.size !== afterStats.size ||
      beforeStats.mtimeMs !== afterStats.mtimeMs ||
      copiedStats.size !== beforeStats.size
    ) {
      await fs.unlink(targetPath);
      return { moved: false, reason: 'source changed while archiving' };
    }

    await fs.unlink(sourcePath);
    return { moved: true, targetPath };
  } catch (error) {
    await fs.unlink(targetPath).catch(() => {});
    throw error;
  }
};

const archiveRawDirectory = async ({ rawPath, archivePath, userId, hotelCode = null, cutoff, dryRun, summary }) => {
  const rawState = await getDirectoryState(rawPath);
  if (!rawState.exists) return;
  if (!rawState.isDirectory) throw new Error(`Raw path is not a normal directory: ${rawPath}`);

  summary.scannedRawDirectories += 1;
  const entries = await fs.readdir(rawPath, { withFileTypes: true });
  const oldLegacyLogs = [];
  const manifestXmlNames = new Set();
  const completedXmlNames = new Set();
  let archiveDirectoryReady = false;

  // Read only completed daily Legacy logs from previous Jakarta days. Their
  // successful filename entries are the authoritative manifest for VHP-CMGRP,
  // whose rsv_ filename convention can overlap with General/Amadeus files.
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink() || !/^legacy_\d{8}\.log$/i.test(entry.name)) continue;
    const logPath = path.join(rawPath, entry.name);
    const logStats = await fs.stat(logPath);
    if (logStats.mtimeMs >= cutoff) {
      summary.skipped += 1;
      continue;
    }

    const logContent = await fs.readFile(logPath, 'utf8');
    const xmlFileNames = extractLegacyXmlFileNames(logContent);
    for (const fileName of xmlFileNames) manifestXmlNames.add(fileName);
    oldLegacyLogs.push({ entry, logPath, logStats, xmlFileNames });
  }

  // Move XML first. This ensures a manifest log remains in raw if any listed
  // XML cannot be moved, allowing the next archive run to retry it.
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile()) {
      summary.skipped += 1;
      continue;
    }
    const entryExtension = path.extname(entry.name).toLowerCase();
    if (entryExtension === '.log' && /^legacy_\d{8}\.log$/i.test(entry.name)) continue;
    if (entryExtension !== '.xml') {
      summary.skipped += 1;
      continue;
    }

    const isManifestedLegacyXml = manifestXmlNames.has(entry.name);
    const isUnambiguousLegacyXml =
      userId.toUpperCase() !== 'VHP-CMGRP' && isLegacyRequestXmlFile(entry.name);

    if (!isManifestedLegacyXml && !isUnambiguousLegacyXml) {
      summary.skipped += 1;
      continue;
    }

    const sourcePath = path.join(rawPath, entry.name);
    try {
      const beforeStats = await fs.stat(sourcePath);
      if (beforeStats.mtimeMs >= cutoff) {
        summary.skipped += 1;
        continue;
      }

      summary.eligible += 1;
      const destinationPath = path.join(archivePath, entry.name);
      if (dryRun) {
        console.log(`[LEGACY ARCHIVE DRY RUN] ${sourcePath} -> ${destinationPath}`);
        completedXmlNames.add(entry.name);
        continue;
      }

      if (!archiveDirectoryReady) {
        await ensureArchiveDirectory(archivePath);
        archiveDirectoryReady = true;
      }

      const result = await moveFileWithoutOverwrite(sourcePath, destinationPath, beforeStats);
      if (result.moved) {
        summary.moved += 1;
        completedXmlNames.add(entry.name);
        console.log(`[LEGACY ARCHIVED] ${sourcePath} -> ${result.targetPath}`);
      } else {
        summary.skipped += 1;
        console.warn(`[LEGACY ARCHIVE SKIP] ${sourcePath}: ${result.reason}`);
      }
    } catch (error) {
      summary.failures += 1;
      console.error(`[LEGACY ARCHIVE ERROR] ${sourcePath}: ${error.message}`);
    }
  }

  // Archive each old Legacy log only after all XML files it references have
  // left raw. If a referenced XML remains, retain the log for the next run.
  for (const log of oldLegacyLogs) {
    let hasPendingXml = false;
    for (const fileName of log.xmlFileNames) {
      if (completedXmlNames.has(fileName)) continue;
      try {
        await fs.lstat(path.join(rawPath, fileName));
        hasPendingXml = true;
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') {
          hasPendingXml = true;
          break;
        }
      }
    }

    if (hasPendingXml) {
      summary.skipped += 1;
      console.warn(`[LEGACY ARCHIVE KEEP LOG] ${log.logPath}: one or more referenced XML files remain in raw`);
      continue;
    }

    summary.eligible += 1;
    const destinationPath = path.join(archivePath, log.entry.name);
    if (dryRun) {
      console.log(`[LEGACY ARCHIVE DRY RUN] ${log.logPath} -> ${destinationPath}`);
      continue;
    }

    try {
      if (!archiveDirectoryReady) {
        await ensureArchiveDirectory(archivePath);
        archiveDirectoryReady = true;
      }
      const result = await moveFileWithoutOverwrite(log.logPath, destinationPath, log.logStats);
      if (result.moved) {
        summary.moved += 1;
        console.log(`[LEGACY ARCHIVED] ${log.logPath} -> ${result.targetPath}`);
      } else {
        summary.skipped += 1;
        console.warn(`[LEGACY ARCHIVE SKIP] ${log.logPath}: ${result.reason}`);
      }
    } catch (error) {
      summary.failures += 1;
      console.error(`[LEGACY ARCHIVE ERROR] ${log.logPath}: ${error.message}`);
    }
  }
};

/**
 * Archive only Legacy raw folders for explicitly configured CLIENTS users.
 * Handles user-level raw logs and each immediate hotelCode/raw folder.
 */
const archiveLegacyRaw = async ({
  drive = process.env.DRIVE,
  userIds,
  now = new Date(),
  dryRun = false,
} = {}) => {
  if (!drive || !path.isAbsolute(drive)) {
    throw new Error('DRIVE must be an absolute path (for example C:\\)');
  }
  if (!Array.isArray(userIds) || userIds.length === 0) {
    throw new Error('No Legacy user IDs were provided for archiving');
  }

  const summary = {
    dryRun,
    users: 0,
    scannedRawDirectories: 0,
    eligible: 0,
    moved: 0,
    skipped: 0,
    failures: 0,
  };
  const cutoff = getJakartaDayStart(now);

  for (const userId of [...new Set(userIds)]) {
    validateFolderSegment(userId, 'userId');
    const userPath = path.join(path.resolve(drive), userId);
    const userState = await getDirectoryState(userPath);
    if (!userState.exists) continue;
    if (!userState.isDirectory) {
      summary.failures += 1;
      console.error(`[LEGACY ARCHIVE ERROR] User path is not a normal directory: ${userPath}`);
      continue;
    }

    summary.users += 1;

    // Failure logs for authenticated requests without HotelCode live here.
    try {
      await archiveRawDirectory({
        rawPath: path.join(userPath, 'raw'),
        archivePath: path.join(userPath, 'archive'),
        userId,
        hotelCode: null,
        cutoff,
        dryRun,
        summary,
      });
    } catch (error) {
      summary.failures += 1;
      console.error(`[LEGACY ARCHIVE ERROR] ${userPath}\\raw: ${error.message}`);
    }

    let hotelEntries;
    try {
      hotelEntries = await fs.readdir(userPath, { withFileTypes: true });
    } catch (error) {
      summary.failures += 1;
      console.error(`[LEGACY ARCHIVE ERROR] Cannot read ${userPath}: ${error.message}`);
      continue;
    }
    for (const entry of hotelEntries) {
      if (
        !entry.isDirectory() ||
        entry.isSymbolicLink() ||
        ['raw', 'archive'].includes(entry.name.toLowerCase()) ||
        /^debug\d+$/i.test(entry.name)
      ) {
        continue;
      }

      try {
        validateFolderSegment(entry.name, 'hotelCode');
        const hotelPath = path.join(userPath, entry.name);
        await archiveRawDirectory({
          rawPath: path.join(hotelPath, 'raw'),
          archivePath: path.join(hotelPath, 'archive'),
          userId,
          hotelCode: entry.name,
          cutoff,
          dryRun,
          summary,
        });
      } catch (error) {
        summary.failures += 1;
        console.error(`[LEGACY ARCHIVE ERROR] ${userPath}\\${entry.name}: ${error.message}`);
      }
    }
  }

  console.log(`[LEGACY ARCHIVE SUMMARY] ${JSON.stringify(summary)}`);
  return summary;
};

const runCli = async () => {
  require('dotenv').config({ path: path.join(PROJECT_ROOT, '.env') });
  const clients = JSON.parse(process.env.CLIENTS || '[]');
  const userIds = getUserIdsFromClients(clients);
  const summary = await archiveLegacyRaw({
    drive: process.env.DRIVE,
    userIds,
    dryRun: process.argv.includes('--dry-run'),
  });
  if (summary.failures > 0) process.exitCode = 1;
};

if (require.main === module) {
  runCli().catch((error) => {
    console.error('[LEGACY ARCHIVE FAILED]', error);
    process.exitCode = 1;
  });
}

module.exports = {
  archiveLegacyRaw,
  getUserIdsFromClients,
  getJakartaDayStart,
  isLegacyRequestXmlFile,
  extractLegacyXmlFileNames,
};
