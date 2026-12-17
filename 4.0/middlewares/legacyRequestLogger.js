'use strict';

const { randomUUID } = require('node:crypto');

const LOG_TIMEZONE = 'Asia/Jakarta';

const getWibTimestamp = (date = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: LOG_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date).replace('T', ' ');

const legacyRequestLogger = (req, res, next) => {
  const requestPath = (req.path || '').replace(/\/+$/, '') || '/';
  if (req.method !== 'POST' || requestPath !== '/vhpws/htng.xml') return next();

  const startedAt = process.hrtime.bigint();
  const requestId = randomUUID();

  req.legacyRequestId = requestId;
  res.setHeader('X-Request-ID', requestId);

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const entry = {
      timestamp: `${getWibTimestamp()} WIB`,
      requestId,
      username: req.legacyUserId || 'unknown',
      ip: req.ip || req.socket?.remoteAddress || 'unknown',
      method: req.method,
      endpoint: req.path || req.originalUrl,
      status: res.statusCode,
      errorCode: req.legacyErrorCode || null,
      durationMs: Number(durationMs.toFixed(2)),
    };

    // Do not log Authorization, passwords, or request bodies.
    console.log(`[LEGACY REQUEST] ${JSON.stringify(entry)}`);
  });

  next();
};

module.exports = legacyRequestLogger;
