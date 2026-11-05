"use client";
import { useEffect, useState } from "react";
type State =
  | "idle"
  | "creating"
  | "requesting"
  | "pending"
  | "uncertain"
  | "review"
  | "success"
  | "failed";
export default function Checkout() {
  const [phone, setPhone] = useState("");
  const [state, setState] = useState<State>("idle");
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  async function pay() {
    setState("creating");
    setMessage("");
    try {
      const orderRes = await fetch("/api/orders", { method: "POST" });
      const order = await orderRes.json();
      if (!orderRes.ok) throw new Error(order.error || "Order creation failed");
      setState("requesting");
      const response = await fetch("/api/mpesa/stk-push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.orderId, phone }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Payment request failed");
      setPaymentId(result.paymentId);
      setState(result.status === "uncertain" ? "uncertain" : "pending");
    } catch (error) {
      setState("failed");
      setMessage(error instanceof Error ? error.message : "Unknown error");
    }
  }
  useEffect(() => {
    if (!paymentId || (state !== "pending" && state !== "uncertain")) return;
    const interval = setInterval(async () => {
      try {
        const response = await fetch(`/api/mpesa/status/${paymentId}`, {
          cache: "no-store",
        });
        if (!response.ok) return;
        const result = await response.json();
        if (
          ["success", "failed", "uncertain", "review"].includes(result.status)
        ) {
          setState(result.status);
          setMessage(result.message ?? "");
        }
      } catch {
        /* keep waiting; network interruptions are not payment failures */
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [paymentId, state]);
  return (
    <main className="mx-auto max-w-md p-8 mt-12 bg-white shadow-sm rounded-2xl">
      <h1 className="text-2xl font-bold">M-Pesa Express Checkout</h1>
      <p className="mt-3 text-slate-600">Demo item · KES 1</p>
      <label className="block mt-6 text-sm font-semibold" htmlFor="phone">
        M-Pesa phone number
      </label>
      <input
        id="phone"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder="0712345678"
        disabled={state !== "idle" && state !== "failed"}
        className="w-full mt-2 p-3 border border-slate-300 rounded-lg"
      />
      <button
        onClick={pay}
        disabled={!phone || !["idle", "failed"].includes(state)}
        className="mt-5 w-full rounded-lg bg-green-700 p-3 text-white disabled:opacity-50"
      >
        {state === "creating" || state === "requesting"
          ? "Please wait..."
          : "Pay KES 1"}
      </button>
      {state === "pending" && (
        <p className="mt-4">
          Check your phone and enter your M-Pesa PIN. Waiting for
          confirmation...
        </p>
      )}
      {state === "uncertain" && (
        <p className="mt-4 text-amber-700">
          Payment outcome is uncertain. Do not pay again until it is reconciled.
        </p>
      )}
      {state === "review" && (
        <p className="mt-4 text-amber-700">
          Payment requires manual verification. Please contact support before
          retrying.
        </p>
      )}
      {state === "success" && (
        <p className="mt-4 text-green-700">Payment confirmed.</p>
      )}
      {state === "failed" && (
        <p className="mt-4 text-red-700">Payment request failed. {message}</p>
      )}
      {message && state !== "failed" && (
        <p className="mt-2 text-sm text-slate-600">{message}</p>
      )}
      <p className="mt-8 text-xs text-slate-500">
        Payment confirmation is subject to merchant settlement reconciliation.
      </p>
    </main>
  );
}
