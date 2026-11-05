import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
const cookieName = "checkout_session";
function secret() { const s = process.env.CHECKOUT_COOKIE_SECRET; if (!s || s.length < 32) throw new Error("CHECKOUT_COOKIE_SECRET must have at least 32 characters"); return s; }
function sign(value: string) { return createHmac("sha256", secret()).update(value).digest("hex"); }
export async function getSession() {
 const raw = (await cookies()).get(cookieName)?.value;
 if (!raw) return null;
 const [id, mac] = raw.split(".");
 if (!id || !mac || !/^[a-f0-9]{64}$/.test(mac)) return null;
 const expected = Buffer.from(sign(id), "hex");
 if (!timingSafeEqual(expected, Buffer.from(mac, "hex"))) return null;
 return id;
}
export async function ensureSession() {
 const existing = await getSession(); if (existing) return existing;
 const id = randomBytes(24).toString("hex");
 (await cookies()).set(cookieName, `${id}.${sign(id)}`, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 60 * 60 * 24 });
 return id;
}
export function checkOrigin(request: Request) {
 const origin = request.headers.get("origin");
 const allowed = process.env.APP_ORIGIN;
 return Boolean(origin && allowed && origin === allowed);
}
