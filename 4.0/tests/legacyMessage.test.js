'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractLegacyReservationNumber,
  extractLegacyEchoToken,
} = require('../helpers/legacy/legacyMessage');

test('extracts the reservation number from HotelReservationID with ResID_Type 10', () => {
  const message = {
    HotelReservations: {
      HotelReservation: {
        ResGlobalInfo: {
          HotelReservationIDs: {
            HotelReservationID: [
              { '@_ResID_Type': '14', '@_ResID_Value': 'AMADEUS-ABC' },
              { '@_ResID_Type': '10', '@_ResID_Value': '10943/1' },
              { '@_ResID_Type': '98', '@_ResID_Value': '10943' },
            ],
          },
        },
      },
    },
  };

  assert.equal(extractLegacyReservationNumber(message), '10943/1');
});

test('supports a single HotelReservationID object and a UniqueID Type 10 fallback', () => {
  assert.equal(
    extractLegacyReservationNumber({
      HotelReservationIDs: {
        HotelReservationID: {
          '@_ResID_Type': '10',
          '@_ResID_Value': '1234/1',
        },
      },
    }),
    '1234/1',
  );

  assert.equal(
    extractLegacyReservationNumber({
      UniqueID: { '@_Type': '10', '@_ID': '5678' },
    }),
    '5678',
  );
});

test('returns null when no Type 10 reservation identifier exists', () => {
  assert.equal(
    extractLegacyReservationNumber({
      HotelReservationID: { '@_ResID_Type': '14', '@_ResID_Value': 'ABC' },
    }),
    null,
  );
});

test('extracts EchoToken from the OTA root attributes', () => {
  assert.equal(
    extractLegacyEchoToken({ '@_EchoToken': 'acrs::asg##token-123' }),
    'acrs::asg##token-123',
  );
});
