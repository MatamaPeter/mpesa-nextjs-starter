import "server-only";
import mongoose from "mongoose";
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is missing");
const globalForMongoose = globalThis as unknown as { mongooseCache?: { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null } };
const cache = globalForMongoose.mongooseCache ??= { conn: null, promise: null };
export async function connectDB() {
 if (cache.conn) return cache.conn;
 cache.promise ??= mongoose.connect(uri!, { bufferCommands: false });
 try { cache.conn = await cache.promise; } catch (error) { cache.promise = null; throw error; }
 return cache.conn;
}
