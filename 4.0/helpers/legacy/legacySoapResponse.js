'use strict';

const crypto = require('node:crypto');

const escapeXml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const buildRmsSoapResponse = ({ fileType, fileMessageId, fileMessageAction }) => {
  const uuid = crypto.randomUUID();

  if (fileType === 'RateRQ') {
    return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing">
  <soap:Header>
    <wsa:Action>${escapeXml(fileMessageAction)}</wsa:Action>
    <wsa:MessageID>${uuid}</wsa:MessageID>
    <wsa:RelatesTo>${escapeXml(fileMessageId)}</wsa:RelatesTo>
    <wsa:To>http://www.w3.org/2005/08/addressing/role/anonymous</wsa:To>
  </soap:Header>
  <soap:Body/>
</soap:Envelope>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing">
  <soap:Header>
    <wsa:To>http://www.w3.org/2005/08/addressing/role/anonymous</wsa:To>
    <wsa:Action soap:mustUnderstand="1">${escapeXml(fileMessageAction)}</wsa:Action>
    <wsa:RelatesTo>${escapeXml(fileMessageId)}</wsa:RelatesTo>
    <wsa:MessageID>${uuid}</wsa:MessageID>
  </soap:Header>
  <soap:Body/>
</soap:Envelope>`;
};

const buildCmgrpResponse = () => {
  const now = new Date().toISOString().slice(0, 19);
  return `<OTA_HotelResNotifRS TimeStamp="${now}">
  <HotelReservations>
    <HotelReservation>
      <ResGlobalInfo>
        <HotelReservationIDs></HotelReservationIDs>
      </ResGlobalInfo>
    </HotelReservation>
  </HotelReservations>
  <Success/>
</OTA_HotelResNotifRS>`;
};

const buildLegacySoapResponse = ({ userId, fileType, fileMessageId, fileMessageAction }) => {
  if (userId?.trim().toUpperCase() === 'VHP-CMGRP' && fileType === 'NotifRQ') {
    return buildCmgrpResponse();
  }

  return buildRmsSoapResponse({ fileType, fileMessageId, fileMessageAction });
};

const buildLegacySoapFault = (message) => `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope">
  <soap:Body>
    <soap:Fault>
      <soap:Code>
        <soap:Value>soap:Sender</soap:Value>
      </soap:Code>
      <soap:Reason>
        <soap:Text xml:lang="en-US">${escapeXml(message)}</soap:Text>
      </soap:Reason>
    </soap:Fault>
  </soap:Body>
</soap:Envelope>`;

module.exports = {
  buildLegacySoapResponse,
  buildLegacySoapFault,
};
