'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const legacyRequestLogger = require('../middlewares/legacyRequestLogger');

function makeResponse() {
  const listeners = new Map();
  const headers = {};
  return {
    statusCode: 200,
    headers,
    setHeader(name, value) { headers[name] = value; },
    on(event, callback) { listeners.set(event, callback); },
    finish() { listeners.get('finish')?.(); },
  };
}

test('assigns a request ID and logs verified username, endpoint, status, and duration', () => {
  const req = {
    method: 'POST',
    originalUrl: '/vhpws/htng.xml',
    path: '/vhpws/htng.xml',
    ip: '192.0.2.25',
    headers: { authorization: 'Basic c2VjcmV0LW11c3Qtbm90LWJlLWxvZ2dlZA==' },
  };
  const res = makeResponse();
  let nextCalled = false;
  const messages = [];
  const originalLog = console.log;
  console.log = (message) => messages.push(message);

  try {
    legacyRequestLogger(req, res, () => { nextCalled = true; });
    req.legacyUserId = 'VHP-CMGRP';
    res.finish();
  } finally {
    console.log = originalLog;
  }

  assert.equal(nextCalled, true);
  assert.match(req.legacyRequestId, /^[0-9a-f-]{36}$/i);
  assert.equal(res.headers['X-Request-ID'], req.legacyRequestId);
  assert.equal(messages.length, 1);

  const entry = JSON.parse(messages[0].replace(/^\[LEGACY REQUEST\] /, ''));
  assert.equal(entry.username, 'VHP-CMGRP');
  assert.equal(entry.endpoint, '/vhpws/htng.xml');
  assert.equal(entry.status, 200);
  assert.equal(entry.ip, '192.0.2.25');
  assert.equal(Object.hasOwn(entry, 'authorization'), false);
  assert.equal(messages[0].includes('secret-must-not-be-logged'), false);
});

test('does not trust or log a username from an unauthenticated request', () => {
  const req = {
    method: 'POST',
    originalUrl: '/vhpws/htng.xml',
    path: '/vhpws/htng.xml',
    headers: { authorization: 'Basic VkhQLUNNR1JQOnNlY3JldA==' },
  };
  const res = makeResponse();
  const messages = [];
  const originalLog = console.log;
  console.log = (message) => messages.push(message);

  try {
    legacyRequestLogger(req, res, () => {});
    res.statusCode = 401;
    res.finish();
  } finally {
    console.log = originalLog;
  }

  const entry = JSON.parse(messages[0].replace(/^\[LEGACY REQUEST\] /, ''));
  assert.equal(entry.username, 'unknown');
  assert.equal(entry.status, 401);
  assert.equal(messages[0].includes('VHP-CMGRP'), false);
  assert.equal(messages[0].includes('secret'), false);
});

test('ignores non-Legacy routes so other API access logs are unaffected', () => {
  const req = { method: 'POST', path: '/api/v1/events-delivery/rates' };
  const res = makeResponse();
  let nextCalled = false;
  const messages = [];
  const originalLog = console.log;
  console.log = (message) => messages.push(message);

  try {
    legacyRequestLogger(req, res, () => { nextCalled = true; });
    res.finish();
  } finally {
    console.log = originalLog;
  }

  assert.equal(nextCalled, true);
  assert.equal(req.legacyRequestId, undefined);
  assert.equal(messages.length, 0);
});
