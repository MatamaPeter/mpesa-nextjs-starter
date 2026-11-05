import { Schema, model, models } from "mongoose";
const schema = new Schema({
 sessionId: { type: String, required: true, index: true },
 productName: { type: String, required: true },
 amount: { type: Number, required: true, min: 1 },
 status: { type: String, enum: ["unpaid", "paid"], default: "unpaid", required: true },
 activePaymentId: { type: Schema.Types.ObjectId, default: null },
 paidAt: Date,
}, { timestamps: true });
export const Order = models.Order || model("Order", schema);
