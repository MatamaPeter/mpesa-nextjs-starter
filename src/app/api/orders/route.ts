import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Order } from "@/models/Order";
import { ensureSession, checkOrigin } from "@/lib/checkout-auth";
import { enforceRateLimit } from "@/lib/rate-limit";
export const runtime = "nodejs";
export async function POST(req: NextRequest) {
  try {
    if (!checkOrigin(req))
      return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
    const sessionId = await ensureSession();
    if (!(await enforceRateLimit(`order:${sessionId}`, 10, 3600)))
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    await connectDB();
    // Fixed server-side demo SKU. Replace with authenticated cart and server-side pricing.
    const order = await Order.create({
      sessionId,
      productName: "Demo item",
      amount: 1,
      status: "unpaid",
    });
    return NextResponse.json(
      {
        orderId: String(order._id),
        amount: order.amount,
        productName: order.productName,
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { error: "Could not create order" },
      { status: 500 },
    );
  }
}
