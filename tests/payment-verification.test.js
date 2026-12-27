const test = require("node:test");

const assert = require("node:assert/strict");

const {
  normalizeResultCode,
  toMinorUnits,
  parseDarajaCallback,
  matchesPayment,
  validateSuccessMetadata,
  classifyQueryResponse,
} = require("../utils/payment-verification");

// ==============================================
// TEST FIXTURES
// ==============================================

const PAYMENT = {
  id: 1,

  provider: "daraja",

  currency: "KES",

  amount: "30.00",

  status: "PENDING",

  phone: "254712345678",

  checkoutRequestId: "ws_CO_test_123",

  merchantRequestId: "merchant_test_123",
};

const CALLBACK = {
  checkoutRequestId: PAYMENT.checkoutRequestId,

  merchantRequestId: PAYMENT.merchantRequestId,

  resultCode: "0",

  amount: 30,

  phone: 254712345678,

  mpesaReceipt: "ABC1234567",
};

const QUERY = {
  ResponseCode: "0",

  ResultCode: "0",

  CheckoutRequestID: PAYMENT.checkoutRequestId,

  MerchantRequestID: PAYMENT.merchantRequestId,
};

function makeCallbackBody(overrides = {}) {
  return {
    Body: {
      stkCallback: {
        CheckoutRequestID: PAYMENT.checkoutRequestId,

        MerchantRequestID: PAYMENT.merchantRequestId,

        ResultCode: 0,

        ResultDesc: "Success",

        CallbackMetadata: {
          Item: [
            {
              Name: "Amount",
              Value: 30,
            },
            {
              Name: "MpesaReceiptNumber",
              Value: "ABC1234567",
            },
            {
              Name: "PhoneNumber",
              Value: 254712345678,
            },
          ],
        },

        ...overrides,
      },
    },
  };
}

// ==============================================
// RESULT CODE TESTS
// ==============================================

test("accepts numeric success code", () => {
  assert.equal(normalizeResultCode(0), "0");
});

test("accepts string success code", () => {
  assert.equal(normalizeResultCode("0"), "0");
});

test("rejects null result code", () => {
  assert.equal(normalizeResultCode(null), null);
});

test("rejects boolean result code", () => {
  assert.equal(normalizeResultCode(false), null);
});

test("rejects missing result code", () => {
  assert.equal(normalizeResultCode(undefined), null);
});

// ==============================================
// AMOUNT TESTS
// ==============================================

test("converts numeric amount into cents", () => {
  assert.equal(toMinorUnits(30), 3000);
});

test("converts decimal amount into cents", () => {
  assert.equal(toMinorUnits("30.00"), 3000);
});

test("handles fractional amounts", () => {
  assert.equal(toMinorUnits("29.99"), 2999);
});

test("rejects invalid amounts", () => {
  for (const amount of [
    null,
    undefined,
    "",
    false,
    -30,
    0,
    Infinity,
    "30abc",
    "30.001",
  ]) {
    assert.equal(toMinorUnits(amount), null);
  }
});

// ==============================================
// CALLBACK PARSING
// ==============================================

test("parses a valid success callback", () => {
  const parsed = parseDarajaCallback(makeCallbackBody());

  assert.equal(parsed.resultCode, "0");

  assert.equal(parsed.amount, 30);

  assert.equal(parsed.mpesaReceipt, "ABC1234567");
});

test("rejects callback without body", () => {
  assert.equal(parseDarajaCallback({}), null);
});

test("rejects missing checkout request ID", () => {
  const parsed = parseDarajaCallback(
    makeCallbackBody({
      CheckoutRequestID: undefined,
    }),
  );

  assert.equal(parsed, null);
});

test("rejects missing merchant request ID", () => {
  const parsed = parseDarajaCallback(
    makeCallbackBody({
      MerchantRequestID: undefined,
    }),
  );

  assert.equal(parsed, null);
});

test("rejects duplicate amount metadata", () => {
  const body = makeCallbackBody();

  body.Body.stkCallback.CallbackMetadata.Item.push({
    Name: "Amount",
    Value: 1,
  });

  assert.equal(parseDarajaCallback(body), null);
});

// ==============================================
// PAYMENT IDENTITY TESTS
// ==============================================

test("matches original payment identifiers", () => {
  assert.equal(matchesPayment(PAYMENT, CALLBACK), true);
});

test("rejects mismatched checkout ID", () => {
  assert.equal(
    matchesPayment(PAYMENT, {
      ...CALLBACK,

      checkoutRequestId: "forged_checkout_id",
    }),
    false,
  );
});

test("rejects mismatched merchant ID", () => {
  assert.equal(
    matchesPayment(PAYMENT, {
      ...CALLBACK,

      merchantRequestId: "forged_merchant_id",
    }),
    false,
  );
});

test("rejects incorrect payment provider", () => {
  assert.equal(
    matchesPayment(
      {
        ...PAYMENT,
        provider: "other",
      },
      CALLBACK,
    ),
    false,
  );
});

// ==============================================
// SUCCESS METADATA TESTS
// ==============================================

test("accepts matching payment metadata", () => {
  const result = validateSuccessMetadata(PAYMENT, CALLBACK);

  assert.equal(result.valid, true);

  assert.equal(result.mpesaReceipt, "ABC1234567");
});

test("rejects underpayment", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    amount: 1,
  });

  assert.equal(result.valid, false);
});

test("rejects overpayment mismatch", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    amount: 100,
  });

  assert.equal(result.valid, false);
});

test("rejects missing payment amount", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    amount: undefined,
  });

  assert.equal(result.valid, false);
});

test("rejects incorrect phone number", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    phone: 254798765432,
  });

  assert.equal(result.valid, false);
});

test("accepts equivalent normalized phone numbers", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    phone: "0712345678",
  });

  assert.equal(result.valid, true);
});

test("accepts valid 01-prefix phone numbers", () => {
  const result = validateSuccessMetadata(
    {
      ...PAYMENT,
      phone: "254112345678",
    },
    {
      ...CALLBACK,
      phone: "0112345678",
    },
  );

  assert.equal(result.valid, true);
});

test("rejects invalid receipt format", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    mpesaReceipt: "invalid",
  });

  assert.equal(result.valid, false);
});

test("rejects missing receipt number", () => {
  const result = validateSuccessMetadata(PAYMENT, {
    ...CALLBACK,
    mpesaReceipt: undefined,
  });

  assert.equal(result.valid, false);
});

// ==============================================
// PROVIDER QUERY TESTS
// ==============================================

test("recognizes verified provider success", () => {
  assert.equal(classifyQueryResponse(PAYMENT, QUERY).status, "SUCCEEDED");
});

test("does not confuse API acceptance with transaction success", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      ResultCode: undefined,
    }).status,
    "UNCONFIRMED",
  );
});

test("does not treat null result code as success", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      ResultCode: null,
    }).status,
    "UNCONFIRMED",
  );
});

test("recognizes verified customer cancellation", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      ResultCode: "1032",
      ResultDesc: "Cancelled",
    }).status,
    "FAILED",
  );
});

test("recognizes verified insufficient balance", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      ResultCode: "1",
    }).status,
    "FAILED",
  );
});

test("keeps unknown provider outcomes unconfirmed", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      ResultCode: "9876",
    }).status,
    "UNCONFIRMED",
  );
});

test("rejects unsuccessful API response", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      ResponseCode: "1",
    }).status,
    "UNCONFIRMED",
  );
});

test("rejects mismatched provider checkout ID", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      CheckoutRequestID: "different_id",
    }).status,
    "UNCONFIRMED",
  );
});

test("rejects mismatched provider merchant ID", () => {
  assert.equal(
    classifyQueryResponse(PAYMENT, {
      ...QUERY,
      MerchantRequestID: "different_id",
    }).status,
    "UNCONFIRMED",
  );
});

test("handles unavailable provider response", () => {
  assert.equal(classifyQueryResponse(PAYMENT, null).status, "UNCONFIRMED");
});


test("recognizes verified provider internal switching failure", () => {
  const result = classifyQueryResponse(PAYMENT, {
    ...QUERY,
    ResultCode: "9999",
    ResultDesc: "Internal switch error",
  });

  assert.equal(result.status, "FAILED");
});

test("preserves unconfirmed status for a processing transaction", () => {
  const result = classifyQueryResponse(PAYMENT, {
    ...QUERY,
    ResultCode: "4999",
    ResultDesc: "The transaction is still under processing",
  });

  assert.equal(result.status, "UNCONFIRMED");
});