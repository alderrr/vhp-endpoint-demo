'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLegacySoapFault } = require('../helpers/legacy/legacySoapResponse');
const errorHandler = require('../middlewares/errorHandler');

function makeResponse() {
  return {
    statusCode: null,
    contentType: null,
    body: null,
    status(value) { this.statusCode = value; return this; },
    type(value) { this.contentType = value; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
  };
}

test('escapes XML special characters in legacy SOAP fault reason text', () => {
  const fault = buildLegacySoapFault('Invalid <HotelCode> & bad "value"');
  assert.match(fault, /Invalid &lt;HotelCode&gt; &amp; bad &quot;value&quot;/);
});

test('recognizes legacy requests with query strings and does not expose internal 500 details', () => {
  const req = {
    path: '/vhpws/htng.xml/',
    originalUrl: '/vhpws/htng.xml?source=vendor',
    method: 'POST',
    legacyRequestId: 'request-500',
  };
  const res = makeResponse();
  const originalError = console.error;
  console.error = () => {};

  try {
    errorHandler(new Error('Legacy XML write XML failed: EACCES C:\\secret\\path'), req, res, () => {});
  } finally {
    console.error = originalError;
  }

  assert.equal(res.statusCode, 500);
  assert.match(res.contentType, /application\/soap\+xml/);
  assert.match(res.body, /Internal Server Error/);
  assert.equal(res.body.includes('C:\\secret\\path'), false);
});
