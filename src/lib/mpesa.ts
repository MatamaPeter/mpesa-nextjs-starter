import "server-only";

const base =
  process.env.MPESA_ENV === "production"
    ? "https://api.safaricom.co.ke"
    : "https://sandbox.safaricom.co.ke";

function env(key: string) {
  const value = process.env[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

export function normalizePhone(input: string) {
  const phone = input.replace(/[\s+-]/g, "");

  const result = phone.startsWith("0")
    ? `254${phone.slice(1)}`
    : /^[17]\d{8}$/.test(phone)
      ? `254${phone}`
      : phone;

  if (!/^254[17]\d{8}$/.test(result)) {
    throw new Error("Invalid Kenyan mobile number");
  }

  return result;
}

function timestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return ["year", "month", "day", "hour", "minute", "second"].map(get).join("");
}

export async function token() {
  const credentials = Buffer.from(
    `${env("MPESA_CONSUMER_KEY")}:${env("MPESA_CONSUMER_SECRET")}`,
  ).toString("base64");

  const response = await fetch(
    `${base}/oauth/v1/generate?grant_type=client_credentials`,
    {
      headers: {
        Authorization: `Basic ${credentials}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    },
  );

  if (!response.ok) {
    throw new Error(`Daraja OAuth HTTP ${response.status}`);
  }

  const json = await response.json();

  if (!json.access_token) {
    throw new Error("Missing access token");
  }

  return json.access_token as string;
}

function authFields() {
  const shortcode = env("MPESA_SHORTCODE");
  const time = timestamp();

  return {
    shortcode,
    time,
    password: Buffer.from(shortcode + env("MPESA_PASSKEY") + time).toString(
      "base64",
    ),
  };
}

export async function stkPush(
  phone: string,
  amount: number,
  reference: string,
) {
  const { shortcode, time, password } = authFields();
  const accessToken = await token();

  const response = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: time,
      TransactionType: env("MPESA_TRANSACTION_TYPE"),
      Amount: amount,
      PartyA: normalizePhone(phone),
      PartyB: shortcode,
      PhoneNumber: normalizePhone(phone),
      CallBackURL: env("MPESA_CALLBACK_URL"),
      AccountReference: reference,
      TransactionDesc: "Online order",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });

  const json = await response.json();

  if (
    !response.ok ||
    String(json.ResponseCode) !== "0" ||
    !json.CheckoutRequestID
  ) {
    throw new Error(
      json.errorMessage || json.ResponseDescription || "STK request rejected",
    );
  }

  return {
    checkoutRequestId: String(json.CheckoutRequestID),
    merchantRequestId: String(json.MerchantRequestID),
  };
}


export async function queryStk(checkoutRequestId: string) {
  const { shortcode, time, password } = authFields();
  const accessToken = await token();

  const response = await fetch(`${base}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: time,
      CheckoutRequestID: checkoutRequestId,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });

  const raw = await response.text();

  let data: Record<string, unknown>;

  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `STK Query returned non-JSON response (HTTP ${response.status})`,
    );
  }

  console.info("[MPESA_STK_QUERY_RESPONSE]", {
    httpStatus: response.status,
    responseCode: data.ResponseCode ?? null,
    errorCode: data.errorCode ?? null,
    errorMessage: data.errorMessage ?? null,
    resultCode: data.ResultCode ?? null,
    resultDesc: data.ResultDesc ?? null,
  });

  if (!response.ok) {
    throw new Error(
      `STK Query HTTP ${response.status}: ${
        data.errorMessage ?? data.errorCode ?? "Unknown Daraja error"
      }`,
    );
  }

  if (data.errorCode) {
    throw new Error(
      `STK Query rejected: ${data.errorMessage ?? data.errorCode}`,
    );
  }

  if (data.ResponseCode !== undefined && String(data.ResponseCode) !== "0") {
    throw new Error(
      `STK Query rejected: ${data.ResponseDescription ?? "Unknown error"}`,
    );
  }

  return data as {
    ResultCode?: number | string;
    ResultDesc?: string;
    ResponseCode?: string;
  };
}

