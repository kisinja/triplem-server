/**
 * Normalize Kenyan mobile numbers to Daraja format.
 *
 * 0712345678    -> 254712345678
 * 0112345678    -> 254112345678
 * +254712345678 -> 254712345678
 * 112345678     -> 254112345678
 *
 * Returns null for invalid numbers.
 */
function normalizeKenyanPhone(phone) {
  if (typeof phone !== "string") {
    return null;
  }

  let value = phone.trim().replace(/[\s-]/g, "");

  // Local format: 07XXXXXXXX or 01XXXXXXXX
  if (/^0[17]\d{8}$/.test(value)) {
    return `254${value.slice(1)}`;
  }

  // International format
  if (/^\+?254[17]\d{8}$/.test(value)) {
    return value.replace(/^\+/, "");
  }

  // Mobile number without leading zero
  if (/^[17]\d{8}$/.test(value)) {
    return `254${value}`;
  }

  return null;
}

module.exports = {
  normalizeKenyanPhone,
};
