import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { connectDB } from "@/lib/db";
import { Payment } from "@/models/Payment";
import { reconcilePayment } from "@/lib/reconcile";

export const runtime = "nodejs";

const schema = z.object({
  Body: z.object({
    stkCallback: z.object({
      CheckoutRequestID: z.string(),
      MerchantRequestID: z.string().optional(),
      ResultCode: z.number(),
      ResultDesc: z.string().optional(),
      CallbackMetadata: z
        .object({
          Item: z.array(
            z.object({
              Name: z.string(),
              Value: z.unknown().optional(),
            }),
          ),
        })
        .optional(),
    }),
  }),
});

export async function POST(req: NextRequest) {
  try {
    const expected = process.env.MPESA_CALLBACK_TOKEN;

    if (!expected || expected.length < 24) {
      throw new Error("Callback token not configured");
    }

    const actual = req.nextUrl.searchParams.get("token") || "";

    const a = Buffer.from(actual);
    const b = Buffer.from(expected);

    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const raw = await req.text();

    if (raw.length > 12000) {
      return NextResponse.json({ error: "Too large" }, { status: 413 });
    }

    const parsed = schema.safeParse(JSON.parse(raw));

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const callback = parsed.data.Body.stkCallback;

    await connectDB();

    const payment = await Payment.findOne({
      checkoutRequestId: callback.CheckoutRequestID,
    });

    if (!payment) {
      console.warn("[MPESA_CALLBACK_NOT_FOUND]");

      return NextResponse.json({
        received: true,
      });
    }

    if (
      payment.merchantRequestId &&
      callback.MerchantRequestID !== payment.merchantRequestId
    ) {
      console.warn("[MPESA_CALLBACK_ID_MISMATCH]");

      return NextResponse.json({
        received: true,
      });
    }

    if (["success", "failed"].includes(payment.status)) {
      return NextResponse.json({
        received: true,
      });
    }

    // The callback is evidence, not independent proof
    // of settlement. Do not mark the order paid here.
    await Payment.updateOne(
      {
        _id: payment._id,
        status: {
          $nin: ["success", "failed", "review"],
        },
      },
      {
        $set: {
          callbackPayload: callback,
          nextCheckAt: new Date(),
        },
      },
    );

    try {
      const status = await reconcilePayment(String(payment._id));

      console.info("[MPESA_CALLBACK_PROCESSED]", {
        paymentId: String(payment._id),
        status,
      });
    } catch (error) {
      console.error("[MPESA_CALLBACK_RECONCILE_ERROR]", {
        paymentId: String(payment._id),
        message: error instanceof Error ? error.message : "Unknown",
      });

      // Callback evidence is persisted.
      // Scheduled reconciliation can retry.
    }

    return NextResponse.json({
      received: true,
    });
  } catch (error) {
    console.error(
      "[MPESA_CALLBACK_ERROR]",
      error instanceof Error ? error.message : "Unknown",
    );

    return NextResponse.json(
      { error: "Callback unavailable" },
      { status: 503 },
    );
  }
}
