import "server-only";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import { queryStk } from "@/lib/mpesa";
import { Payment } from "@/models/Payment";
import { Order } from "@/models/Order";

const RETRY_MS = 60_000;
const REVIEW_AFTER_MS = 15 * 60_000;

const unresolved = ["initiating", "pending", "uncertain"];

function callbackEvidence(payment: any) {
  const callback = payment.callbackPayload;

  if (
    !callback ||
    callback.CheckoutRequestID !== payment.checkoutRequestId ||
    (payment.merchantRequestId &&
      callback.MerchantRequestID !== payment.merchantRequestId) ||
    Number(callback.ResultCode) !== 0
  ) {
    return null;
  }

  const items = callback.CallbackMetadata?.Item;

  if (!Array.isArray(items)) return null;

  const fields = Object.fromEntries(
    items.map((item: { Name: string; Value?: unknown }) => [
      item.Name,
      item.Value,
    ]),
  );

  const receipt = fields.MpesaReceiptNumber;

  if (
    Number(fields.Amount) !== payment.amount ||
    String(fields.PhoneNumber) !== payment.phone ||
    typeof receipt !== "string" ||
    !receipt.trim()
  ) {
    return null;
  }

  return receipt;
}

async function retryOrReview(id: string, createdAt: Date, reason: string) {
  const expired = Date.now() - createdAt.getTime() >= REVIEW_AFTER_MS;

  await Payment.updateOne(
    {
      _id: id,
      status: { $in: unresolved },
    },
    {
      $set: expired
        ? {
            status: "review",
            resultDescription:
              `Verification incomplete: ${reason}. ` +
              "Manual reconciliation required.",
            nextCheckAt: null,
          }
        : {
            nextCheckAt: new Date(Date.now() + RETRY_MS),
            resultDescription: `Verification pending: ${reason}`,
          },
    },
  );

  return expired ? "review" : "pending";
}

export async function reconcilePayment(id: string) {
console.log("🔥 RECONCILE FUNCTION STARTED", { id });

await connectDB();

const payment = await Payment.findById(id);

console.log("🔥 PAYMENT FOUND", {
  id,
  exists: Boolean(payment),
  status: payment?.status,
  checkoutRequestId: payment?.checkoutRequestId,
});


  if (!payment) return "not_found";

  if (![...unresolved, "review"].includes(payment.status)) {
    return payment.status;
  }

  if (payment.status === "review") {
    return "review";
  }

  if (!payment.checkoutRequestId) {
    return retryOrReview(id, payment.createdAt, "CheckoutRequestID missing");
  }

  let query: Awaited<ReturnType<typeof queryStk>>;

  try {
    query = await queryStk(payment.checkoutRequestId);

    console.info("[MPESA_QUERY]", {
      paymentId: id,
      resultCode: query.ResultCode ?? null,
      responseCode: query.ResponseCode ?? null,
      description: query.ResultDesc?.slice(0, 120) ?? null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown query error";

    console.error("[MPESA_QUERY_ERROR]", {
      paymentId: id,
      message,
    });

    return retryOrReview(id, payment.createdAt, "STK query unavailable");
  }

  const code =
    query.ResultCode === undefined || query.ResultCode === null
      ? null
      : Number(query.ResultCode);

  if (code === null || !Number.isInteger(code)) {
    console.warn("[MPESA_QUERY_INCONCLUSIVE]", {
      paymentId: id,
    });

    return retryOrReview(
      id,
      payment.createdAt,
      "STK query result inconclusive",
    );
  }

  if (code === 0) {
    const receipt = callbackEvidence(payment);

    if (!receipt) {
      await Payment.updateOne(
        {
          _id: id,
          status: { $in: unresolved },
        },
        {
          $set: {
            status: "review",
            queriedAt: new Date(),
            nextCheckAt: null,
            resultDescription:
              "Daraja checkout succeeded but matching " +
              "callback receipt evidence is missing; " +
              "manual verification required",
          },
        },
      );

      return "review";
    }

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const current = await Payment.findById(id).session(session);

        if (!current || current.status === "success") {
          return;
        }

        if (!unresolved.includes(current.status)) {
          throw new Error("Payment is no longer payable");
        }

        if (callbackEvidence(current) !== receipt) {
          throw new Error("Callback evidence changed");
        }

        const updated = await Order.updateOne(
          {
            _id: current.orderId,
            status: "unpaid",
            activePaymentId: current._id,
            amount: current.amount,
          },
          {
            $set: {
              status: "paid",
              paidAt: new Date(),
              activePaymentId: null,
            },
          },
          { session },
        );

        if (updated.modifiedCount !== 1) {
          throw new Error("Order state conflict");
        }

        const saved = await Payment.updateOne(
          {
            _id: id,
            status: { $in: unresolved },
          },
          {
            $set: {
              status: "success",
              receipt,
              resultCode: 0,
              queriedAt: new Date(),
              nextCheckAt: null,
              resultDescription:
                "Checkout verified by Daraja STK Query; " +
                "merchant receipt reconciliation still required",
            },
          },
          { session },
        );

        if (saved.modifiedCount !== 1) {
          throw new Error("Payment state conflict");
        }
      });

      console.info("[MPESA_RECONCILED]", {
        paymentId: id,
      });

      return "success";
    } catch (error) {
      console.error("[MPESA_TRANSACTION_ERROR]", {
        paymentId: id,
        message: error instanceof Error ? error.message : "Unknown",
      });

      await Payment.updateOne(
        {
          _id: id,
          status: { $in: unresolved },
        },
        {
          $set: {
            status: "review",
            resultDescription:
              "Database reconciliation conflict; " + "manual review required",
            nextCheckAt: null,
          },
        },
      );

      return "review";
    } finally {
      await session.endSession();
    }
  }

  // A failed query conflicts with a successful callback.
  // Never automatically discard that evidence.
  if (
    Number(payment.callbackPayload?.ResultCode) === 0 &&
    payment.callbackPayload
  ) {
    await Payment.updateOne(
      {
        _id: id,
        status: { $in: unresolved },
      },
      {
        $set: {
          status: "review",
          queriedAt: new Date(),
          nextCheckAt: null,
          resultDescription:
            `Conflicting Daraja results (query code ${code}); ` +
            "manual verification required",
        },
      },
    );

    return "review";
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const current = await Payment.findById(id).session(session);

      if (!current || !unresolved.includes(current.status)) {
        return;
      }

      await Payment.updateOne(
        {
          _id: id,
          status: { $in: unresolved },
        },
        {
          $set: {
            status: "failed",
            resultCode: code,
            queriedAt: new Date(),
            nextCheckAt: null,
            resultDescription: query.ResultDesc || "STK unsuccessful",
          },
        },
        { session },
      );

      await Order.updateOne(
        {
          _id: current.orderId,
          status: "unpaid",
          activePaymentId: current._id,
        },
        {
          $set: {
            activePaymentId: null,
          },
        },
        { session },
      );
    });

    return "failed";
  } finally {
    await session.endSession();
  }
}
