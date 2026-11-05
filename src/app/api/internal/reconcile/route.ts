import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { connectDB } from "@/lib/db";
import { Payment } from "@/models/Payment";
import { reconcilePayment } from "@/lib/reconcile";

export const runtime = "nodejs";

const PENDING_STATUSES = ["initiating", "pending", "uncertain"];

export async function GET(req: NextRequest) {
  // 1. Authenticate the scheduled reconciliation request.
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";

  if (!secret || secret.length < 24) {
    return NextResponse.json(
      { error: "Reconciliation not configured" },
      { status: 503 },
    );
  }

  const received = Buffer.from(auth);
  const expected = Buffer.from(`Bearer ${secret}`);

  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // 2. Connect to MongoDB.
    await connectDB();

    // 3. Retrieve payments eligible for reconciliation.
    const payments = await Payment.find({
      status: { $in: PENDING_STATUSES },
      nextCheckAt: { $lte: new Date() },
    })
      .sort({ nextCheckAt: 1 })
      .limit(20)
      .select("_id")
      .lean();

    const results: Record<string, number> = {};
    const details: Array<{
      paymentId: string;
      outcome: string;
    }> = [];

    // 4. Reconcile each payment.
    for (const payment of payments) {
      const paymentId = String(payment._id);

      try {
        console.info("[MPESA_RECONCILE_START]", {
          paymentId,
        });

        const outcome = await reconcilePayment(paymentId);

        console.info("[MPESA_RECONCILE_RESULT]", {
          paymentId,
          outcome: outcome ?? null,
          type: typeof outcome,
        });

        // 5. Handle missing or unexpected return values.
        const status =
          typeof outcome === "string" && outcome.length > 0
            ? outcome
            : "unexpected";

        results[status] = (results[status] ?? 0) + 1;

        details.push({
          paymentId,
          outcome: status,
        });

        if (status === "unexpected") {
          console.error("[MPESA_MISSING_RETURN]", {
            paymentId,
            message: "reconcilePayment returned no valid status",
          });
        }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Unknown reconciliation error";

        console.error("[MPESA_RECONCILE_FAILED]", {
          paymentId,
          message,
        });

        results.error = (results.error ?? 0) + 1;

        details.push({
          paymentId,
          outcome: "error",
        });

        // Schedule another check without changing
        // the payment's financial status.
        await Payment.updateOne(
          {
            _id: payment._id,
            status: { $in: PENDING_STATUSES },
          },
          {
            $set: {
              nextCheckAt: new Date(Date.now() + 60_000),
            },
          },
        );
      }
    }

    // 6. Return a useful diagnostic summary.
    return NextResponse.json({
      checked: payments.length,
      results,
      details,
    });
  } catch (error) {
    console.error("[MPESA_RECONCILE_ENDPOINT_ERROR]", {
      message: error instanceof Error ? error.message : "Unknown",
    });

    return NextResponse.json(
      { error: "Reconciliation unavailable" },
      { status: 503 },
    );
  }
}
