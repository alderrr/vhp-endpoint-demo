'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let parserFixture;
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'fast-xml-parser') {
    return {
      XMLParser: class XMLParser {
        parse() { return parserFixture; }
      },
    };
  }
  if (request === '../../helpers/xmlParser') {
    return {
      validateXmlBody(body) {
        if (typeof body !== 'string' || !body.trim()) {
          const error = new Error('Invalid or missing XML body');
          error.statusCode = 400;
          throw error;
        }
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LegacyController = require('../controllers/legacy/legacyController');
Module._load = originalLoad;

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'vhp-legacy-controller-'));
}


function currentWibDay() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}`;
}

function makeResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    set(name, value) { this.headers[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    send(value) { this.body = value; return this; },
  };
}

function reservationFixture({ includeHotelCode = true } = {}) {
  const reservation = {
    '@_EchoToken': 'acrs::asg##token-123',
    HotelReservations: {
      HotelReservation: {
        ResGlobalInfo: {
          HotelReservationIDs: {
            HotelReservationID: {
              '@_ResID_Type': '10',
              '@_ResID_Value': '10943/1',
            },
          },
          ...(includeHotelCode ? { BasicPropertyInfo: { '@_HotelCode': 'VHPCD' } } : {}),
        },
      },
    },
  };
  return { OTA_HotelResNotifRQ: reservation };
}

const basicHeader = `Basic ${Buffer.from('VHP-CMGRP:secret123').toString('base64')}`;

test("saves XML and records SUCCESS in the hotel's raw daily log before returning the existing SOAP ACK", async (t) => {
  const drive = await makeTempDir();
  t.after(async () => {
    process.env.DRIVE = originalDrive;
    process.env.CLIENTS = originalClients;
    await fs.rm(drive, { recursive: true, force: true });
  });
  const originalDrive = process.env.DRIVE;
  const originalClients = process.env.CLIENTS;
  process.env.DRIVE = drive;
  process.env.CLIENTS = JSON.stringify(['VHP-CMGRP:secret123']);
  parserFixture = reservationFixture();

  const req = {
    headers: { authorization: basicHeader },
    body: '<OTA_HotelResNotifRQ/>',
    legacyRequestId: 'request-success-1',
    ip: '192.0.2.5',
  };
  const res = makeResponse();
  let nextError = null;

  await LegacyController.handleHtng(req, res, (error) => { nextError = error || null; });

  assert.equal(nextError, null);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Content-Type'], /application\/soap\+xml/);
  assert.match(res.body, /<Success\/>/);

  const raw = path.join(drive, 'VHP-CMGRP', 'VHPCD', 'raw');
  const files = await fs.readdir(raw);
  const xmlFile = files.find((name) => name.endsWith('.xml'));
  assert.ok(xmlFile);
  assert.match(xmlFile, /^rsv_VHPCD_.*\.xml$/);
  const log = await fs.readFile(path.join(raw, `legacy_${currentWibDay()}.log`), 'utf8');
  assert.match(log, /XML Generation  : SUCCESS/);
  assert.match(log, /Reservation No  : 10943\/1/);
  assert.match(log, /EchoToken       : acrs::asg##token-123/);
  assert.match(log, new RegExp(xmlFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('records authenticated missing-HotelCode failures in the user-level raw log and does not create XML', async (t) => {
  const drive = await makeTempDir();
  const originalDrive = process.env.DRIVE;
  const originalClients = process.env.CLIENTS;
  t.after(async () => {
    process.env.DRIVE = originalDrive;
    process.env.CLIENTS = originalClients;
    await fs.rm(drive, { recursive: true, force: true });
  });
  process.env.DRIVE = drive;
  process.env.CLIENTS = JSON.stringify(['VHP-CMGRP:secret123']);
  parserFixture = reservationFixture({ includeHotelCode: false });

  const req = {
    headers: { authorization: basicHeader },
    body: '<OTA_HotelResNotifRQ/>',
    legacyRequestId: 'request-error-1',
    ip: '192.0.2.5',
  };
  const res = makeResponse();
  let nextError = null;

  await LegacyController.handleHtng(req, res, (error) => { nextError = error || null; });

  assert.equal(res.statusCode, null);
  assert.equal(nextError.message, 'Cannot extract hotel code from message');
  const raw = path.join(drive, 'VHP-CMGRP', 'raw');
  const files = await fs.readdir(raw);
  assert.deepEqual(files, [`legacy_${currentWibDay()}.log`]);
  const log = await fs.readFile(path.join(raw, `legacy_${currentWibDay()}.log`), 'utf8');
  assert.match(log, /XML Generation  : ERROR/);
  assert.match(log, /Cannot extract hotel code from message/);
});

test('does not create a client folder or raw log for invalid Basic Auth', async (t) => {
  const drive = await makeTempDir();
  const originalDrive = process.env.DRIVE;
  const originalClients = process.env.CLIENTS;
  t.after(async () => {
    process.env.DRIVE = originalDrive;
    process.env.CLIENTS = originalClients;
    await fs.rm(drive, { recursive: true, force: true });
  });
  process.env.DRIVE = drive;
  process.env.CLIENTS = JSON.stringify(['VHP-CMGRP:secret123']);
  parserFixture = reservationFixture();

  const req = {
    headers: { authorization: `Basic ${Buffer.from('VHP-CMGRP:wrong').toString('base64')}` },
    body: '<OTA_HotelResNotifRQ/>',
    legacyRequestId: 'request-invalid-auth',
  };
  const res = makeResponse();
  let nextError = null;

  await LegacyController.handleHtng(req, res, (error) => { nextError = error || null; });

  assert.equal(nextError.message, 'Invalid token');
  assert.deepEqual(await fs.readdir(drive), []);
});

test('records authenticated malformed XML failures at user-level raw without creating an XML file', async (t) => {
  const drive = await makeTempDir();
  const originalDrive = process.env.DRIVE;
  const originalClients = process.env.CLIENTS;
  t.after(async () => {
    process.env.DRIVE = originalDrive;
    process.env.CLIENTS = originalClients;
    await fs.rm(drive, { recursive: true, force: true });
  });
  process.env.DRIVE = drive;
  process.env.CLIENTS = JSON.stringify(['VHP-CMGRP:secret123']);
  parserFixture = reservationFixture();

  const req = {
    headers: { authorization: basicHeader },
    body: '',
    legacyRequestId: 'request-malformed-1',
    ip: '192.0.2.5',
  };
  const res = makeResponse();
  let nextError = null;

  await LegacyController.handleHtng(req, res, (error) => { nextError = error || null; });

  assert.equal(nextError.message, 'Invalid or missing XML body');
  const raw = path.join(drive, 'VHP-CMGRP', 'raw');
  const files = await fs.readdir(raw);
  assert.deepEqual(files, [`legacy_${currentWibDay()}.log`]);
  const log = await fs.readFile(path.join(raw, `legacy_${currentWibDay()}.log`), 'utf8');
  assert.match(log, /XML Generation  : ERROR/);
  assert.match(log, /Invalid or missing XML body/);
});
