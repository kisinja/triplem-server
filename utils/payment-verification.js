const { normalizeKenyanPhone } = require("./phone");

// ==============================================
// PROVIDER RESULT CODES
// ==============================================

// Only explicitly recognized customer failure
// outcomes should be treated as terminal failures.
//
// Unknown codes and temporary provider errors
// must not automatically fail a payment.

const TERMINAL_FAILURE_CODES = new Set([
  "1",    // Insufficient balance
  "1032", // Customer cancelled
  "1037", // Customer unreachable / timeout
  "2001", // Invalid PIN / initiator information
  "9999", // Provider internal switching failure
]);

// ==============================================
// HELPERS
// ==============================================

function normalizeResultCode(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }

  const code = String(value).trim();

  return /^\d+$/.test(code) ? code : null;
}

function isValidIdentifier(value) {
  return (
    typeof value === "string" && value.trim().length > 0 && value.length <= 255
  );
}

function toMinorUnits(value) {
  if (value === null || value === undefined || typeof value === "boolean") {
    return null;
  }

  const text = String(value).trim();

  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    return null;
  }

  const [whole, fraction = ""] = text.split(".");

  const minorUnits = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  return Number.isSafeInteger(minorUnits) && minorUnits > 0 ? minorUnits : null;
}

// ==============================================
// CALLBACK PARSING
// ==============================================

function parseDarajaCallback(body) {
  const callback = body?.Body?.stkCallback;

  if (!callback || typeof callback !== "object") {
    return null;
  }

  const checkoutRequestId = callback.CheckoutRequestID;

  const merchantRequestId = callback.MerchantRequestID;

  const resultCode = normalizeResultCode(callback.ResultCode);

  if (
    !isValidIdentifier(checkoutRequestId) ||
    !isValidIdentifier(merchantRequestId) ||
    resultCode === null
  ) {
    return null;
  }

  const metadata = new Map();

  const items = callback.CallbackMetadata?.Item;

  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item.Name !== "string") {
        continue;
      }

      // Reject ambiguous duplicated metadata.
      if (metadata.has(item.Name)) {
        return null;
      }

      metadata.set(item.Name, item.Value);
    }
  }

  return {
    checkoutRequestId,
    merchantRequestId,
    resultCode,

    resultDescription:
      typeof callback.ResultDesc === "string"
        ? callback.ResultDesc.slice(0, 1000)
        : "",

    amount: metadata.get("Amount"),

    mpesaReceipt: metadata.get("MpesaReceiptNumber"),

    phone: metadata.get("PhoneNumber"),
  };
}

// ==============================================
// PAYMENT IDENTITY VALIDATION
// ==============================================

function matchesPayment(payment, callback) {
  return Boolean(
    payment &&
    callback &&
    payment.provider === "daraja" &&
    payment.currency === "KES" &&
    isValidIdentifier(payment.checkoutRequestId) &&
    isValidIdentifier(payment.merchantRequestId) &&
    payment.checkoutRequestId === callback.checkoutRequestId &&
    payment.merchantRequestId === callback.merchantRequestId,
  );
}

// ==============================================
// SUCCESS METADATA VALIDATION
// ==============================================

function validateSuccessMetadata(payment, callback) {
  if (!matchesPayment(payment, callback)) {
    return {
      valid: false,
      reason: "Payment identifiers do not match.",
    };
  }

  if (callback.resultCode !== "0") {
    return {
      valid: false,
      reason: "Callback does not report success.",
    };
  }

  const expectedAmount = toMinorUnits(payment.amount);

  const receivedAmount = toMinorUnits(callback.amount);

  if (
    expectedAmount === null ||
    receivedAmount === null ||
    expectedAmount !== receivedAmount
  ) {
    return {
      valid: false,
      reason: "Payment amount mismatch.",
    };
  }

  const expectedPhone = normalizeKenyanPhone(String(payment.phone || ""));

  const receivedPhone = normalizeKenyanPhone(String(callback.phone || ""));

  if (!expectedPhone || !receivedPhone || expectedPhone !== receivedPhone) {
    return {
      valid: false,
      reason: "Payment phone number mismatch.",
    };
  }

  const receipt =
    typeof callback.mpesaReceipt === "string"
      ? callback.mpesaReceipt.trim().toUpperCase()
      : "";

  if (!/^[A-Z0-9]{10}$/.test(receipt)) {
    return {
      valid: false,
      reason: "Invalid M-Pesa receipt number.",
    };
  }

  return {
    valid: true,
    mpesaReceipt: receipt,
  };
}

// ==============================================
// INDEPENDENT PROVIDER VERIFICATION
// ==============================================

function classifyQueryResponse(payment, response) {
  if (!response || normalizeResultCode(response.ResponseCode) !== "0") {
    return {
      status: "UNCONFIRMED",
    };
  }

  if (
    !isValidIdentifier(payment?.checkoutRequestId) ||
    !isValidIdentifier(payment?.merchantRequestId) ||
    response.CheckoutRequestID !== payment.checkoutRequestId ||
    response.MerchantRequestID !== payment.merchantRequestId
  ) {
    return {
      status: "UNCONFIRMED",
    };
  }

  const code = normalizeResultCode(response.ResultCode);

  if (code === "0") {
    return {
      status: "SUCCEEDED",
    };
  }

  if (TERMINAL_FAILURE_CODES.has(code)) {
    return {
      status: "FAILED",
      reason:
        typeof response.ResultDesc === "string"
          ? response.ResultDesc.slice(0, 1000)
          : "Payment failed.",
    };
  }

  return {
    status: "UNCONFIRMED",
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  normalizeResultCode,
  toMinorUnits,
  parseDarajaCallback,
  matchesPayment,
  validateSuccessMetadata,
  classifyQueryResponse,
};
