'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const createLegacyDebugFolders = async ({ drive, userId, hotelCode }) => {
  const hotelPath = path.join(drive, userId, hotelCode);
  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      fs.mkdir(path.join(hotelPath, `debug${index + 1}`), { recursive: true }),
    ),
  );
};

const getSecondsSinceMidnight = (now = new Date()) => {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return Math.floor((now.getTime() - midnight.getTime()) / 1000);
};

const getCmgrpTimestamp = (now = new Date()) =>
  String(now.getDate()).padStart(2, '0') +
  String(now.getMonth() + 1).padStart(2, '0') +
  String(now.getFullYear()).slice(-2) +
  String(now.getHours()).padStart(2, '0') +
  String(now.getMinutes()).padStart(2, '0') +
  String(now.getSeconds()).padStart(2, '0');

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

const sanitizeFilePart = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const sanitized = String(value)
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return sanitized || null;
};

const buildCollisionSuffixes = ({ reservationNumber, echoToken, messageId }) => {
  const reservation = sanitizeFilePart(reservationNumber);
  const echo = sanitizeFilePart(echoToken);
  const message = sanitizeFilePart(messageId);
  const suffixes = [];

  if (reservation && echo) suffixes.push(`${reservation}_${echo}`);
  if (reservation) suffixes.push(reservation);
  if (echo) suffixes.push(echo);
  if (message) suffixes.push(`msg_${message}`);

  return [...new Set(suffixes)];
};

const writeExclusive = async ({ folderPath, baseName, xmlBody, suffixes }) => {
  const candidates = [
    baseName,
    ...suffixes.map((suffix) => `${baseName}_${suffix}`),
  ];

  for (const candidate of candidates) {
    const fileName = `${candidate}.xml`;
    const filePath = path.join(folderPath, fileName);
    try {
      await fs.writeFile(filePath, xmlBody, { encoding: 'utf8', flag: 'wx' });
      return { fileName, filePath };
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      await fs.unlink(filePath).catch(() => {});
      throw error;
    }
  }

  // A repeated request may have the same reservation number and EchoToken.
  // UUID is the final fallback and is still created exclusively.
  for (;;) {
    const fileName = `${baseName}_${randomUUID()}.xml`;
    const filePath = path.join(folderPath, fileName);
    try {
      await fs.writeFile(filePath, xmlBody, { encoding: 'utf8', flag: 'wx' });
      return { fileName, filePath };
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      await fs.unlink(filePath).catch(() => {});
      throw error;
    }
  }
};

const saveLegacyXml = async ({
  drive,
  userId,
  hotelCode,
  fileType,
  xmlBody,
  reservationNumber = null,
  echoToken = null,
  messageId = null,
  now = new Date(),
}) => {
  let operation = 'validate';

  try {
    if (!drive) {
      const error = new Error('Missing Environment Variable: Drive');
      error.statusCode = 500;
      throw error;
    }
    if (!userId) {
      const error = new Error('Missing userId');
      error.statusCode = 401;
      throw error;
    }
    if (!hotelCode) {
      const error = new Error('HotelCode not found in XML');
      error.statusCode = 400;
      throw error;
    }

    validateFolderSegment(userId, 'userId');
    validateFolderSegment(hotelCode, 'hotelCode');
    if (typeof xmlBody !== 'string' || !xmlBody.trim()) {
      const error = new Error('Invalid or missing XML body');
      error.statusCode = 400;
      throw error;
    }

    const hotelPath = path.join(drive, userId, hotelCode);
    const folderPath = path.join(hotelPath, 'raw');

    operation = 'create directories';
    await fs.mkdir(folderPath, { recursive: true });
    await createLegacyDebugFolders({ drive, userId, hotelCode });

    operation = 'generate filename';
    let baseName;
    if (userId.toUpperCase() === 'VHP-CMGRP') {
      baseName = `rsv_${hotelCode}_${getCmgrpTimestamp(now)}`;
    } else {
      const formattedDate = now.toISOString().split('T')[0];
      const timestamp = getSecondsSinceMidnight(now);
      baseName = `${sanitizeFilePart(fileType) || 'Request_Body'}_${formattedDate}_${timestamp}`;
    }

    const suffixes = buildCollisionSuffixes({ reservationNumber, echoToken, messageId });

    operation = 'write XML';
    const saved = await writeExclusive({ folderPath, baseName, xmlBody, suffixes });

    return {
      folderPath,
      fileName: saved.fileName,
      filePath: saved.filePath,
    };
  } catch (cause) {
    const error = new Error(`Legacy XML ${operation} failed: ${cause.message}`, { cause });
    error.statusCode = cause.statusCode || 500;
    error.code = cause.code || 'LEGACY_XML_SAVE_FAILED';
    error.operation = operation;
    throw error;
  }
};

module.exports = {
  saveLegacyXml,
  getCmgrpTimestamp,
  getSecondsSinceMidnight,
  sanitizeFilePart,
};
