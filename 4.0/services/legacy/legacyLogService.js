'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const LOG_TIMEZONE = 'Asia/Jakarta';
const pendingWrites = new Map();

const validateFolderSegment = (value, label) => {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value) ||
    /[. ]$/.test(value) ||
    value === '.' ||
    value === '..'
  ) {
    const error = new Error(`Invalid ${label}`);
    error.statusCode = 400;
    throw error;
  }
};

const getJakartaDateParts = (date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: LOG_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  return Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
  );
};

const safeLine = (value, maxLength = 500) => {
  if (value === undefined || value === null || value === '') return '-';
  return String(value)
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, maxLength) || '-';
};

const formatLegacyLogEntry = ({
  timestamp,
  requestId,
  userId,
  clientIp,
  messageType,
  hotelCode,
  reservationNumber,
  echoToken,
  fileName,
  status,
  error,
}) => {
  const lines = [
    '================================================================================',
    `Timestamp       : ${timestamp}`,
    `Request ID      : ${safeLine(requestId)}`,
    `User ID         : ${safeLine(userId)}`,
    `Client IP       : ${safeLine(clientIp)}`,
    `Message Type    : ${safeLine(messageType)}`,
    `Hotel Code      : ${safeLine(hotelCode)}`,
    `Reservation No  : ${safeLine(reservationNumber)}`,
    `EchoToken       : ${safeLine(echoToken)}`,
    `Filename        : ${safeLine(fileName)}`,
    `XML Generation  : ${safeLine(status)}`,
  ];

  if (status === 'ERROR' && error) {
    lines.push(`Error Code      : ${safeLine(error.code || error.statusCode || 'PROCESSING_ERROR')}`);
    lines.push(`Error Message   : ${safeLine(error.message || error)}`);
  }

  lines.push('================================================================================');
  return `${lines.join('\n')}\n\n`;
};

const appendSequentially = (filePath, content) => {
  const previous = pendingWrites.get(filePath) || Promise.resolve();
  const current = previous
    .catch(() => {})
    .then(() => fs.appendFile(filePath, content, { encoding: 'utf8', flag: 'a' }));

  pendingWrites.set(filePath, current);
  const clear = () => {
    if (pendingWrites.get(filePath) === current) pendingWrites.delete(filePath);
  };
  current.then(clear, clear);
  return current;
};

const appendLegacyProcessingLog = async ({
  drive,
  userId,
  hotelCode = null,
  requestId,
  clientIp,
  messageType,
  reservationNumber,
  echoToken,
  fileName = null,
  status,
  error = null,
  now = new Date(),
}) => {
  if (!drive) {
    const missingDrive = new Error('Missing Environment Variable: Drive');
    missingDrive.statusCode = 500;
    throw missingDrive;
  }

  validateFolderSegment(userId, 'userId');
  if (hotelCode) validateFolderSegment(hotelCode, 'hotelCode');
  if (status !== 'SUCCESS' && status !== 'ERROR') {
    const invalidStatus = new Error('Invalid legacy log status');
    invalidStatus.statusCode = 400;
    throw invalidStatus;
  }

  const basePath = hotelCode
    ? path.join(drive, userId, hotelCode)
    : path.join(drive, userId);
  const rawPath = path.join(basePath, 'raw');
  await fs.mkdir(rawPath, { recursive: true });

  const parts = getJakartaDateParts(now);
  const day = `${parts.year}${parts.month}${parts.day}`;
  const timestamp = `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}.${String(now.getMilliseconds()).padStart(3, '0')} WIB`;
  const logFileName = `legacy_${day}.log`;
  const logFilePath = path.join(rawPath, logFileName);
  const entry = formatLegacyLogEntry({
    timestamp,
    requestId,
    userId,
    clientIp,
    messageType,
    hotelCode,
    reservationNumber,
    echoToken,
    fileName,
    status,
    error,
  });

  await appendSequentially(logFilePath, entry);
  return { folderPath: rawPath, fileName: logFileName, filePath: logFilePath };
};

module.exports = {
  appendLegacyProcessingLog,
  formatLegacyLogEntry,
};
