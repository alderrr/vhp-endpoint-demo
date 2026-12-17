'use strict';

const { XMLParser } = require('fast-xml-parser');

const { validateXmlBody } = require('../../helpers/xmlParser');
const { verifyLegacyCredentials } = require('../../helpers/legacy/legacyAuth');
const {
  getLegacyRequestType,
  extractLegacyHotelCode,
  extractLegacyReservationNumber,
  extractLegacyEchoToken,
  extractSoapMessageId,
  extractSoapAction,
} = require('../../helpers/legacy/legacyMessage');
const {
  buildLegacySoapResponse,
} = require('../../helpers/legacy/legacySoapResponse');
const { saveLegacyXml } = require('../../services/legacy/legacyFileService');
const {
  appendLegacyProcessingLog,
} = require('../../services/legacy/legacyLogService');

const logProcessingResult = async (details) => {
  try {
    return await appendLegacyProcessingLog(details);
  } catch (error) {
    // Logging must not turn a successfully-created XML file into a vendor retry.
    console.error('[LEGACY PROCESS LOG FAILED]', {
      requestId: details.requestId,
      userId: details.userId,
      hotelCode: details.hotelCode || null,
      status: details.status,
      errorCode: error.code || error.statusCode || 'LOG_WRITE_FAILED',
      message: error.message,
    });
    return null;
  }
};

class LegacyController {
  static async healthCheck(req, res) {
    return res.status(200).json({
      status: 'ok',
      service: 'vhp-integration-webservice',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  }

  static async handleHtng(req, res, next) {
    let legacyClient = null;
    let hotelCode = null;
    let fileType = 'Request_Body';
    let reservationNumber = null;
    let echoToken = null;
    let savedFile = null;
    let fileMessageId = null;
    let fileMessageAction = null;
    const xmlBody = req.body;
    const requestId = req.legacyRequestId || 'request-id-unavailable';
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';

    try {
      if (!process.env.DRIVE) {
        const error = new Error('Missing Environment Variable: Drive');
        error.statusCode = 500;
        throw error;
      }

      legacyClient = verifyLegacyCredentials(req.headers.authorization);
      if (!legacyClient) {
        const error = new Error('Invalid token');
        error.statusCode = 401;
        throw error;
      }

      // Only a verified identity is exposed to the request logger.
      req.legacyUserId = legacyClient.userId;

      validateXmlBody(xmlBody);
      const parser = new XMLParser({
        ignoreAttributes: false,
        removeNSPrefix: true,
      });
      const parsedXml = parser.parse(xmlBody);

      const envelope = parsedXml.Envelope || parsedXml['soap:Envelope'];
      const body = envelope?.Body || parsedXml.Body || parsedXml;
      const messageKey = Object.keys(body || {}).find(
        (key) =>
          key.includes('OTA_HotelResNotifRQ') ||
          key.includes('OTA_HotelRatePlanNotifRQ') ||
          key.includes('OTA_HotelAvailNotifRQ') ||
          key.includes('OTA_HotelInvBlockNotifRQ') ||
          key.includes('OTA_HotelInvCountNotifRQ'),
      );

      if (!messageKey) {
        const error = new Error('Unsupported OTA Message Type');
        error.statusCode = 400;
        throw error;
      }

      const message = body[messageKey];
      fileType = getLegacyRequestType(xmlBody);
      hotelCode = extractLegacyHotelCode(message);
      reservationNumber = extractLegacyReservationNumber(message);
      echoToken = extractLegacyEchoToken(message);
      fileMessageId = extractSoapMessageId(parsedXml);
      fileMessageAction = extractSoapAction(parsedXml);

      if (!hotelCode) {
        const error = new Error('Cannot extract hotel code from message');
        error.statusCode = 400;
        throw error;
      }

      savedFile = await saveLegacyXml({
        drive: process.env.DRIVE,
        userId: legacyClient.userId,
        hotelCode,
        fileType,
        xmlBody,
        reservationNumber,
        echoToken,
        messageId: fileMessageId,
      });

      await logProcessingResult({
        drive: process.env.DRIVE,
        userId: legacyClient.userId,
        hotelCode,
        requestId,
        clientIp,
        messageType: fileType,
        reservationNumber,
        echoToken,
        fileName: savedFile.fileName,
        status: 'SUCCESS',
      });

      const responseMessage = buildLegacySoapResponse({
        userId: legacyClient.userId,
        fileType,
        fileMessageId,
        fileMessageAction,
      });

      return res
        .set('Content-Type', 'application/soap+xml')
        .status(200)
        .send(responseMessage);
    } catch (error) {
      req.legacyErrorCode = error.code || error.statusCode || 'LEGACY_REQUEST_FAILED';

      if (legacyClient?.userId && process.env.DRIVE) {
        const logDetails = {
          drive: process.env.DRIVE,
          userId: legacyClient.userId,
          hotelCode,
          requestId,
          clientIp,
          messageType: fileType,
          reservationNumber,
          echoToken,
          fileName: savedFile?.fileName || null,
          status: savedFile ? 'SUCCESS' : 'ERROR',
          error: savedFile ? null : error,
        };

        const logged = await logProcessingResult(logDetails);
        if (!logged && hotelCode) {
          await logProcessingResult({ ...logDetails, hotelCode: null });
        }
      }

      next(error);
    }
  }
}

module.exports = LegacyController;
