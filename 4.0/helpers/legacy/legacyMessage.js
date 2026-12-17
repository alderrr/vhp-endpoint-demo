const getLegacyRequestType = (xmlBody) => {
  if (xmlBody.includes("OTA_HotelRatePlanNotifRQ")) return "RateRQ";
  if (xmlBody.includes("OTA_HotelResNotifRQ")) return "NotifRQ";
  if (xmlBody.includes("OTA_HotelAvailNotifRQ")) return "AvailRQ";
  if (xmlBody.includes("OTA_HotelInvBlockNotifRQ")) return "GroupBlockRQ";
  if (xmlBody.includes("OTA_HotelInvCountNotifRQ")) return "InventoryRQ";

  return "Request_Body";
};

const findByKeyIncludes = (obj, keyword) => {
  if (!obj || typeof obj !== "object") return null;

  for (const key of Object.keys(obj)) {
    if (key.includes(keyword)) {
      return obj[key];
    }

    const result = findByKeyIncludes(obj[key], keyword);
    if (result) return result;
  }

  return null;
};

const findBasicPropertyInfo = (obj) => {
  if (!obj || typeof obj !== "object") return null;

  if (obj.BasicPropertyInfo) {
    return obj.BasicPropertyInfo;
  }

  for (const key of Object.keys(obj)) {
    const result = findBasicPropertyInfo(obj[key]);
    if (result) return result;
  }

  return null;
};

const findHotelCode = (obj) => {
  if (!obj || typeof obj !== "object") return null;

  if (obj.HotelCode) return obj.HotelCode;
  if (obj["@_HotelCode"]) return obj["@_HotelCode"];

  for (const key of Object.keys(obj)) {
    const result = findHotelCode(obj[key]);
    if (result) return result;
  }

  return null;
};

const extractLegacyHotelCode = (message) => {
  const basicPropertyInfo = findBasicPropertyInfo(message);

  if (Array.isArray(basicPropertyInfo)) {
    const found = basicPropertyInfo.find(
      (item) => item?.HotelCode || item?.["@_HotelCode"],
    );

    if (found?.HotelCode) return found.HotelCode;
    if (found?.["@_HotelCode"]) return found["@_HotelCode"];
  }

  if (basicPropertyInfo?.HotelCode) return basicPropertyInfo.HotelCode;
  if (basicPropertyInfo?.["@_HotelCode"])
    return basicPropertyInfo["@_HotelCode"];

  return findHotelCode(message);
};


const collectNodesByKey = (obj, targetKey, results = []) => {
  if (!obj || typeof obj !== "object") return results;

  if (Object.prototype.hasOwnProperty.call(obj, targetKey)) {
    const value = obj[targetKey];
    if (Array.isArray(value)) results.push(...value);
    else results.push(value);
  }

  for (const [key, value] of Object.entries(obj)) {
    if (key === targetKey) continue;
    if (value && typeof value === "object") {
      if (Array.isArray(value)) {
        for (const item of value) collectNodesByKey(item, targetKey, results);
      } else {
        collectNodesByKey(value, targetKey, results);
      }
    }
  }

  return results;
};

const getXmlValue = (obj, name) => {
  if (!obj || typeof obj !== "object") return null;
  const value = obj[name] ?? obj[`@_${name}`];
  if (value === undefined || value === null || value === "") return null;
  return String(value).trim() || null;
};

/** Prefer the PMS reservation ID represented by ResID_Type="10". */
const extractLegacyReservationNumber = (message) => {
  const reservationIds = collectNodesByKey(message, "HotelReservationID");
  for (const item of reservationIds) {
    if (getXmlValue(item, "ResID_Type") === "10") {
      const value = getXmlValue(item, "ResID_Value");
      if (value) return value;
    }
  }

  // Some older payloads use UniqueID Type="10" instead.
  const uniqueIds = collectNodesByKey(message, "UniqueID");
  for (const item of uniqueIds) {
    if (getXmlValue(item, "Type") === "10") {
      const value = getXmlValue(item, "ID");
      if (value) return value;
    }
  }

  return null;
};

const extractLegacyEchoToken = (message) => getXmlValue(message, "EchoToken");

const extractSoapMessageId = (parsedXml) => {
  const value = findByKeyIncludes(parsedXml, "MessageID");

  if (typeof value === "string") {
    return value.trim();
  }

  return null;
};

const extractSoapAction = (parsedXml) => {
  const value = findByKeyIncludes(parsedXml, "Action");

  if (typeof value === "string") {
    return value.trim();
  }

  return null;
};

module.exports = {
  getLegacyRequestType,
  extractLegacyHotelCode,
  extractLegacyReservationNumber,
  extractLegacyEchoToken,
  extractSoapMessageId,
  extractSoapAction,
};
