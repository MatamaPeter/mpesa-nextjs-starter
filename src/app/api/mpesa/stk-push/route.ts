import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import { normalizePhone, stkPush } from "@/lib/mpesa";
import { getSession, checkOrigin } from "@/lib/checkout-auth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { Order } from "@/models/Order";
import { Payment } from "@/models/Payment";
export const runtime = "nodejs";
const schema = z.object({ orderId: z.string(), phone: z.string() });
export async function POST(req: NextRequest) {
 try {
  if (!checkOrigin(req)) return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  const sessionId = await getSession();
  if (!sessionId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!await enforceRateLimit(`stk:${sessionId}`, 5, 3600)) return NextResponse.json({ error: "Too many payment requests" }, { status: 429 });
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success || !mongoose.isValidObjectId(parsed.data.orderId)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  let phone: string;
  try { phone = normalizePhone(parsed.data.phone); } catch { return NextResponse.json({ error: "Invalid phone" }, { status: 400 }); }
  await connectDB();
  const order = await Order.findOne({ _id: parsed.data.orderId, sessionId, status: "unpaid", activePaymentId: null });
  if (!order) return NextResponse.json({ error: "Order unavailable or payment already active" }, { status: 409 });
  const id = new mongoose.Types.ObjectId();
  // Claim order atomically. On failure do not create a payment.
  const claim = await Order.updateOne({ _id: order._id, sessionId, status: "unpaid", activePaymentId: null }, { $set: { activePaymentId: id } });
  if (claim.modifiedCount !== 1) return NextResponse.json({ error: "Payment already active" }, { status: 409 });
  let payment;
  try {
   payment = await Payment.create({ _id: id, orderId: order._id, phone, amount: order.amount, reference: String(order._id).slice(-12).toUpperCase(), status: "initiating", nextCheckAt: new Date(Date.now() + 30000) });
  } catch { await Order.updateOne({ _id: order._id, activePaymentId: id }, { $set: { activePaymentId: null } }); throw new Error("Payment reservation failed"); }
  try {
   const result = await stkPush(phone, order.amount, payment.reference);
   await Payment.updateOne({ _id: id, status: { $in: ["initiating", "uncertain"] } }, { $set: { checkoutRequestId: result.checkoutRequestId, merchantRequestId: result.merchantRequestId, status: "pending" } });
   return NextResponse.json({ paymentId: String(id), status: "pending" }, { status: 202 });
  } catch {
   // Ambiguous failures remain locked; reconciliation/manual review required.
   await Payment.updateOne({ _id: id, status: "initiating" }, { $set: { status: "uncertain", resultDescription: "STK initiation outcome unknown" } });
   return NextResponse.json({ paymentId: String(id), status: "uncertain" }, { status: 202 });
  }
 } catch { return NextResponse.json({ error: "Unable to start payment" }, { status: 500 }); }
}
