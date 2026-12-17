'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { appendLegacyProcessingLog } = require('../services/legacy/legacyLogService');

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'vhp-legacy-log-'));
}

test('appends multiple processing entries to the same WIB daily log', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  const common = {
    drive,
    userId: 'VHP-CMGRP',
    hotelCode: 'VHPCD',
    requestId: 'req-001',
    clientIp: '192.0.2.10',
    messageType: 'NotifRQ',
    reservationNumber: '10943/1',
    echoToken: 'abc-123',
    status: 'SUCCESS',
  };

  await Promise.all([
    appendLegacyProcessingLog({ ...common, requestId: 'req-001', fileName: 'first.xml', now: new Date('2026-12-17T10:00:00.000Z') }),
    appendLegacyProcessingLog({ ...common, requestId: 'req-002', fileName: 'second.xml', now: new Date('2026-12-17T10:00:01.000Z') }),
  ]);

  const logPath = path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw', 'legacy_20261217.log');
  const content = await fs.readFile(logPath, 'utf8');
  assert.equal((content.match(/Request ID/g) || []).length, 2);
  assert.match(content, /first\.xml/);
  assert.match(content, /second\.xml/);
  assert.match(content, /10943\/1/);
});

test('uses a separate daily log when the WIB date changes', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  const common = {
    drive,
    userId: 'VHP-RMS',
    hotelCode: 'VHPCD',
    status: 'ERROR',
    error: { code: 'EACCES', message: 'Permission denied' },
  };

  await appendLegacyProcessingLog({ ...common, now: new Date('2026-12-16T16:59:59.000Z') });
  await appendLegacyProcessingLog({ ...common, now: new Date('2026-12-16T17:00:01.000Z') });

  const raw = path.join(drive, 'VHP-RMS', 'VHPCD', 'raw');
  assert.ok((await fs.readdir(raw)).includes('legacy_20261216.log'));
  assert.ok((await fs.readdir(raw)).includes('legacy_20261217.log'));
});

test('writes authenticated failures without HotelCode to the user-level raw folder', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  const result = await appendLegacyProcessingLog({
    drive,
    userId: 'VHP-CMGRP',
    hotelCode: null,
    messageType: 'NotifRQ',
    status: 'ERROR',
    error: { code: 'MISSING_HOTEL_CODE', message: 'HotelCode not found\nsecond line' },
    now: new Date('2026-12-17T10:00:00.000Z'),
  });

  assert.equal(result.filePath, path.join(drive, 'VHP-CMGRP', 'raw', 'legacy_20261217.log'));
  const content = await fs.readFile(result.filePath, 'utf8');
  assert.match(content, /XML Generation  : ERROR/);
  assert.match(content, /Error Message   : HotelCode not found second line/);
});
