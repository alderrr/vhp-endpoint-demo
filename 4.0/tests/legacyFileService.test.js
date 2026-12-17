'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { saveLegacyXml } = require('../services/legacy/legacyFileService');

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'vhp-legacy-file-'));
}

test('preserves both XML payloads when simultaneous requests share the same timestamp', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  const common = {
    drive,
    userId: 'VHP-CMGRP',
    hotelCode: 'VHPCD',
    fileType: 'NotifRQ',
    reservationNumber: '10943/1',
    echoToken: 'acrs::asg##token-123',
    now: new Date(2026, 11, 17, 16, 49, 10),
  };

  const [first, second] = await Promise.all([
    saveLegacyXml({ ...common, xmlBody: '<first/>' }),
    saveLegacyXml({ ...common, xmlBody: '<second/>' }),
  ]);

  assert.notEqual(first.fileName, second.fileName);

  const folder = path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw');
  const files = await fs.readdir(folder);
  const xmlFiles = files.filter((name) => name.endsWith('.xml'));
  assert.equal(xmlFiles.length, 2);

  const contents = await Promise.all(
    xmlFiles.map((name) => fs.readFile(path.join(folder, name), 'utf8')),
  );
  assert.deepEqual(contents.sort(), ['<first/>', '<second/>']);
});

test('uses reservation number and EchoToken as collision suffixes before UUID fallback', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  const common = {
    drive,
    userId: 'VHP-CMGRP',
    hotelCode: 'VHPCD',
    fileType: 'NotifRQ',
    reservationNumber: '10943/1',
    echoToken: 'acrs::asg##token-123',
    now: new Date(2026, 11, 17, 16, 49, 10),
  };

  const first = await saveLegacyXml({ ...common, xmlBody: '<one/>' });
  const second = await saveLegacyXml({ ...common, xmlBody: '<two/>' });
  const third = await saveLegacyXml({ ...common, xmlBody: '<three/>' });

  assert.match(first.fileName, /^rsv_VHPCD_171226164910\.xml$/);
  assert.match(second.fileName, /10943_1_acrs_asg_token-123\.xml$/);
  assert.notEqual(third.fileName, first.fileName);
  assert.notEqual(third.fileName, second.fileName);

  const folder = path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw');
  const files = (await fs.readdir(folder)).filter((name) => name.endsWith('.xml'));
  assert.equal(files.length, 3);
});

test('retains the existing non-CMGRP filename convention for a non-collision', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  const result = await saveLegacyXml({
    drive,
    userId: 'VHP-RMS',
    hotelCode: 'VHPCD',
    fileType: 'NotifRQ',
    xmlBody: '<reservation/>',
    now: new Date('2026-12-17T09:00:00.000Z'),
  });

  assert.match(result.fileName, /^NotifRQ_2026-12-17_\d+\.xml$/);
});

test('creates all twelve debug folders for the hotel', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  await saveLegacyXml({
    drive,
    userId: 'VHP-CMGRP',
    hotelCode: 'VHPCD',
    fileType: 'NotifRQ',
    xmlBody: '<reservation/>',
  });

  const hotelPath = path.join(drive, 'VHP-CMGRP', 'VHPCD');
  const entries = await fs.readdir(hotelPath);
  for (let i = 1; i <= 12; i++) assert.ok(entries.includes(`debug${i}`));
});

test('rejects unsafe user and hotel folder segments instead of writing outside DRIVE', async (t) => {
  const drive = await makeTempDir();
  t.after(() => fs.rm(drive, { recursive: true, force: true }));

  await assert.rejects(
    saveLegacyXml({
      drive,
      userId: '..',
      hotelCode: 'VHPCD',
      fileType: 'NotifRQ',
      xmlBody: '<bad/>',
    }),
    (error) => error.statusCode === 400 && /Invalid userId/.test(error.message),
  );

  await assert.rejects(
    saveLegacyXml({
      drive,
      userId: 'VHP-CMGRP',
      hotelCode: '../outside',
      fileType: 'NotifRQ',
      xmlBody: '<bad/>',
    }),
    (error) => error.statusCode === 400 && /Invalid hotelCode/.test(error.message),
  );
  assert.deepEqual(await fs.readdir(drive), []);
});
