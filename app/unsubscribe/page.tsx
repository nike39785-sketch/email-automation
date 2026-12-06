"use client";

import { useEffect, useState } from "react";

export default function UnsubscribePage() {
  const [token, setToken] = useState("");
  const [state, setState] = useState<"ready" | "loading" | "done" | "error">("ready");
  const [message, setMessage] = useState("");

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") || "");
  }, []);

  async function unsubscribe() {
    setState("loading");
    try {
      const response = await fetch("/api/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not unsubscribe.");
      setMessage(result.message);
      setState("done");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not unsubscribe.");
      setState("error");
    }
  }

  return (
    <main className="gradient-border mx-auto w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-deep">
      <h1 className="text-2xl font-bold text-slate-900">Email preferences</h1>
      {state === "ready" && (
        <>
          <p className="mt-3 text-slate-600">Confirm that you want to stop receiving marketing email from this workspace.</p>
          <button onClick={unsubscribe} disabled={!token} className="mt-6 rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-50">Unsubscribe</button>
        </>
      )}
      {state === "loading" && <p className="mt-4 text-slate-600">Updating preferences...</p>}
      {(state === "done" || state === "error") && <p role="status" className={`mt-4 ${state === "error" ? "text-red-700" : "text-emerald-700"}`}>{message}</p>}
    </main>
  );
}
