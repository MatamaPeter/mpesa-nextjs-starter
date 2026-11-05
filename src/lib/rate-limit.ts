import "server-only";
import { connectDB } from "@/lib/db";
import { RateLimit } from "@/models/RateLimit";
export async function enforceRateLimit(key: string, max: number, seconds: number) {
 await connectDB();
 const window = Math.floor(Date.now() / (seconds * 1000));
 const id = `${key}:${window}`;
 const record = await RateLimit.findOneAndUpdate({ _id: id }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * seconds * 1000) } }, { upsert: true, new: true });
 return record.count <= max;
}
