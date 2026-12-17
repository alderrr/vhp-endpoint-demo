'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { archiveLegacyRaw, getUserIdsFromClients } = require('../jobs/archiveLegacy');

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'vhp-legacy-archive-'));
}

async function writeWithMtime(filePath, content, mtime) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
  await fs.utimes(filePath, mtime, mtime);
}

test('archives prior-WIB-day XML and log files from only configured user hotel raw folders', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));
  const now = new Date('2026-12-16T17:10:00.000Z'); // 00:10 WIB on 17 Dec
  const oldMtime = new Date('2026-12-16T16:00:00.000Z'); // 23:00 WIB on 16 Dec
  const todayMtime = new Date('2026-12-16T17:05:00.000Z'); // 00:05 WIB on 17 Dec

  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_161226230000.xml'), '<old/>', oldMtime);
  await writeWithMtime(
    path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'legacy_20261216.log'),
    'Filename        : rsv_VHPCD_161226230000.xml\nXML Generation  : SUCCESS\n',
    oldMtime,
  );
  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_171226000500.xml'), '<today/>', todayMtime);
  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'notes.txt'), 'keep text', oldMtime);
  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_2026121610000_amadeus.xml'), '<amadeus/>', oldMtime);
  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_151226220000.xml'), '<general/>', oldMtime);
  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', '20261216.log'), 'amadeus daily log', oldMtime);
  await writeWithMtime(path.join(drive, 'OTHER-USER', 'VHPCD', 'raw', 'not-owned.xml'), '<keep/>', oldMtime);
  await fs.mkdir(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'debug1'), { recursive: true });

  const summary = await archiveLegacyRaw({ drive, userIds: ['VHP-CMGRP'], now });

  assert.equal(summary.moved, 2);
  assert.equal(summary.eligible, 2);
  assert.equal(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'archive', 'rsv_VHPCD_161226230000.xml'), 'utf8'), '<old/>');
  assert.match(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'archive', 'legacy_20261216.log'), 'utf8'), /XML Generation  : SUCCESS/);
  assert.equal(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_171226000500.xml'), 'utf8'), '<today/>');
  assert.equal(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'notes.txt'), 'utf8'), 'keep text');
  assert.equal(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_2026121610000_amadeus.xml'), 'utf8'), '<amadeus/>');
  assert.equal(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'rsv_VHPCD_151226220000.xml'), 'utf8'), '<general/>');
  assert.equal(await fs.readFile(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', '20261216.log'), 'utf8'), 'amadeus daily log');
  assert.equal(await fs.readFile(path.join(drive, 'OTHER-USER', 'VHPCD', 'raw', 'not-owned.xml'), 'utf8'), '<keep/>');
  assert.ok((await fs.readdir(path.join(drive, 'VHP-CMGRP', 'VHPCD'))).includes('debug1'));
});

test('archives user-level raw logs when HotelCode is unavailable', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));
  const oldMtime = new Date('2026-12-16T16:00:00.000Z');
  await writeWithMtime(path.join(drive, 'VHP-CMGRP', 'raw', 'legacy_20261216.log'), 'missing hotel log', oldMtime);

  const summary = await archiveLegacyRaw({
    drive,
    userIds: ['VHP-CMGRP'],
    now: new Date('2026-12-16T17:10:00.000Z'),
  });

  assert.equal(summary.moved, 1);
  assert.equal(
    await fs.readFile(path.join(drive, 'VHP-CMGRP', 'archive', 'legacy_20261216.log'), 'utf8'),
    'missing hotel log',
  );
});

test('does not overwrite an existing archive file when names collide', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));
  const oldMtime = new Date('2026-12-16T16:00:00.000Z');
  const raw = path.join(drive, 'VHP-RMS', 'VHPCD', 'raw');
  const archive = path.join(drive, 'VHP-RMS', 'VHPCD', 'archive');
  await writeWithMtime(path.join(raw, 'NotifRQ_2026-12-16_82800.xml'), '<new/>', oldMtime);
  await fs.mkdir(archive, { recursive: true });
  await fs.writeFile(path.join(archive, 'NotifRQ_2026-12-16_82800.xml'), '<existing/>', 'utf8');

  const summary = await archiveLegacyRaw({
    drive,
    userIds: ['VHP-RMS'],
    now: new Date('2026-12-16T17:10:00.000Z'),
  });

  assert.equal(summary.moved, 1);
  assert.equal(await fs.readFile(path.join(archive, 'NotifRQ_2026-12-16_82800.xml'), 'utf8'), '<existing/>');
  const files = await fs.readdir(archive);
  assert.equal(files.length, 2);
  const movedName = files.find((name) => name !== 'NotifRQ_2026-12-16_82800.xml');
  assert.match(movedName, /^NotifRQ_2026-12-16_82800_[0-9a-f-]+\.xml$/i);
  assert.equal(await fs.readFile(path.join(archive, movedName), 'utf8'), '<new/>');
});

test('dry-run reports eligible files without creating archive or moving source', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));
  const oldMtime = new Date('2026-12-16T16:00:00.000Z');
  const source = path.join(drive, 'VHP-RMS', 'VHPCD', 'raw', 'RateRQ_2026-12-16_82800.xml');
  await writeWithMtime(source, '<old/>', oldMtime);

  const summary = await archiveLegacyRaw({
    drive,
    userIds: ['VHP-RMS'],
    now: new Date('2026-12-16T17:10:00.000Z'),
    dryRun: true,
  });

  assert.equal(summary.eligible, 1);
  assert.equal(summary.moved, 0);
  await fs.access(source);
  await assert.rejects(fs.access(path.join(drive, 'VHP-RMS', 'VHPCD', 'archive')));
});

test('parses usernames from CLIENTS without retaining or exposing passwords', () => {
  assert.deepEqual(
    getUserIdsFromClients(['VHP-CMGRP:secret1', 'VHP-RMS:secret2', 'VHP-CMGRP:secret3']),
    ['VHP-CMGRP', 'VHP-RMS'],
  );
});

test('extracts only successful XML filenames from the Legacy processing log manifest', () => {
  const { extractLegacyXmlFileNames } = require('../jobs/archiveLegacy');
  const log = [
    '================================================================================',
    'Filename        : rsv_VHPCD_161226230000.xml',
    'XML Generation  : SUCCESS',
    '================================================================================',
    'Filename        : -',
    'XML Generation  : ERROR',
    '================================================================================',
    'Filename        : ../outside.xml',
    'XML Generation  : SUCCESS',
    'Filename        : C:evil.xml',
    'XML Generation  : SUCCESS',
  ].join('\n');

  assert.deepEqual([...extractLegacyXmlFileNames(log)], ['rsv_VHPCD_161226230000.xml']);
});

test('keeps the Legacy daily manifest in raw while a referenced XML is still current-day', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));
  const oldMtime = new Date('2026-12-16T16:00:00.000Z');
  const currentMtime = new Date('2026-12-16T17:05:00.000Z');
  const raw = path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw');
  await writeWithMtime(path.join(raw, 'legacy_20261216.log'), 'Filename        : rsv_VHPCD_161226230000.xml\nXML Generation  : SUCCESS\n', oldMtime);
  await writeWithMtime(path.join(raw, 'rsv_VHPCD_161226230000.xml'), '<in-use/>', currentMtime);

  const summary = await archiveLegacyRaw({
    drive,
    userIds: ['VHP-CMGRP'],
    now: new Date('2026-12-16T17:10:00.000Z'),
  });

  assert.equal(summary.moved, 0);
  assert.equal(await fs.readFile(path.join(raw, 'legacy_20261216.log'), 'utf8').then((value) => value.includes('XML Generation')), true);
  assert.equal(await fs.readFile(path.join(raw, 'rsv_VHPCD_161226230000.xml'), 'utf8'), '<in-use/>');
  await assert.rejects(fs.access(path.join(drive, 'VHP-CMGRP', 'VHPCD', 'archive')));
});
