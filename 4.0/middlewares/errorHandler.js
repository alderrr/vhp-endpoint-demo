'use strict';

const { buildLegacySoapFault } = require('../helpers/legacy/legacySoapResponse');

const isLegacyRoute = (req) => (req.path || '').replace(/\/+$/, '') === '/vhpws/htng.xml';

const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const statusDescriptionMap = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    409: 'Conflict',
    415: 'Unsupported Media Type',
    500: 'Internal Server Error',
  };
  const statusDescription =
    err.statusDescription || statusDescriptionMap[statusCode] || 'Internal Server Error';

  // Keep detailed error information in server logs, not in vendor-facing SOAP faults.
  console.error('[HTTP ERROR]', {
    requestId: req.legacyRequestId || null,
    method: req.method,
    path: req.path,
    statusCode,
    code: err.code || null,
    message: err.message,
    ...(process.env.NODE_ENV !== 'production' ? { stack: err.stack } : {}),
  });

  if (isLegacyRoute(req)) {
    const message = statusCode >= 500
      ? 'Internal Server Error'
      : err.message === 'Invalid token'
        ? 'Invalid Username/Password'
        : err.message || 'Bad Request';

    return res
      .status(statusCode)
      .type('application/soap+xml')
      .send(buildLegacySoapFault(message));
  }

  return res.status(statusCode).json({
    statusCode,
    statusDescription,
    data: 'FAILED',
    error: {
      name: err.name || 'Error',
      message: err.message || 'Unexpected server error',
    },
    timestamp: new Date().toISOString(),
  });
};

module.exports = errorHandler;
