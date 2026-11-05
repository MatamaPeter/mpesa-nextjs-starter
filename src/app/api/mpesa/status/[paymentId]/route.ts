import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import { getSession } from "@/lib/checkout-auth";
import { Payment } from "@/models/Payment";
import { Order } from "@/models/Order";
export const runtime = "nodejs";
export async function GET(_req: NextRequest, { params }: { params: Promise<{ paymentId: string }> }) {
 const sessionId = await getSession();
 if (!sessionId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
 const { paymentId } = await params;
 if (!mongoose.isValidObjectId(paymentId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
 await connectDB();
 const payment = await Payment.findById(paymentId).select("orderId status resultDescription").lean();
 if (!payment) return NextResponse.json({ error: "Not found" }, { status: 404 });
 const order = await Order.findOne({ _id: payment.orderId, sessionId }).select("_id").lean();
 if (!order) return NextResponse.json({ error: "Not found" }, { status: 404 });
 return NextResponse.json({ status: payment.status, message: payment.resultDescription || null }, { headers: { "Cache-Control": "no-store" } });
}
