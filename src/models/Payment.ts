import { Schema, model, models } from "mongoose";
const schema = new Schema({
 orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
 phone: { type: String, required: true }, amount: { type: Number, required: true },
 reference: { type: String, required: true },
 checkoutRequestId: { type: String, unique: true, sparse: true },
 merchantRequestId: String,
 receipt: { type: String, unique: true, sparse: true },
 status: { type: String, enum: ["initiating", "pending", "success", "failed", "uncertain", "review"], default: "initiating" },
 resultCode: Number, resultDescription: String,
 callbackPayload: Schema.Types.Mixed,
 queriedAt: Date, nextCheckAt: Date,
}, { timestamps: true });
schema.index({ status: 1, nextCheckAt: 1 });
export const Payment = models.Payment || model("Payment", schema);
