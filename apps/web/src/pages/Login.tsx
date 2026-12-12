import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ApiError, api, setToken, type Merchant } from "../api";
import { useAuth } from "../auth";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(o: {
            client_id: string;
            callback: (r: { credential: string }) => void;
            ux_mode?: string;
          }): void;
          renderButton(el: HTMLElement, o: Record<string, unknown>): void;
        };
      };
    };
  }
}

let gsi: Promise<void> | null = null;
const loadGoogle = () =>
  (gsi ??= new Promise<void>((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => ok();
    s.onerror = () => {
      gsi = null;
      fail(new Error("gsi"));
    };
    document.head.appendChild(s);
  }));

export function GoogleButton() {
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const { setMerchant } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [{ googleClientId }] = await Promise.all([
          api<{ googleClientId: string }>("/config"),
          loadGoogle(),
        ]);
        if (cancelled || !ref.current) return;
        window.google!.accounts.id.initialize({
          client_id: googleClientId,
          callback: async ({ credential }) => {
            try {
              const r = await api<{ token: string; merchant: Merchant }>(
                "/auth/google",
                { method: "POST", body: { credential } },
              );
              setToken(r.token);
              setMerchant(r.merchant);
              nav("/dashboard", { replace: true });
            } catch (e) {
              setError(
                e instanceof ApiError && e.code === "email_not_verified"
                  ? "Your Google email isn't verified. Verify it with Google, then try again."
                  : "Google sign-in didn't complete. Try again.",
              );
            }
          },
        });
        window.google!.accounts.id.renderButton(ref.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "continue_with",
          shape: "rectangular",
          width: 320,
        });
      } catch {
        if (!cancelled)
          setError(
            "Couldn't load Google sign-in. Check your connection and reload the page.",
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nav, setMerchant]);

  return (
    <div>
      <div ref={ref} className="gbtn" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default function Login() {
  const { merchant, loading } = useAuth();
  if (!loading && merchant) return <Navigate to="/dashboard" replace />;
  return (
    <main className="login">
      <div className="login-panel">
        <Link to="/" className="wordmark">
          Xavier
        </Link>
        <h1>Sign in to Xavier</h1>
        <p className="muted">
          New here? Signing in with Google creates your merchant account and
          your API keys.
        </p>
        <GoogleButton />
        <p className="fine">We only read your name, email and profile photo.</p>
      </div>
      <aside className="login-aside" aria-hidden="true">
        <div className="ticket">
          <span>Customer pays</span>
          <strong className="naira">₦3,214,500.00</strong>
          <span>You receive</span>
          <strong className="usd">2,000.00 USDC</strong>
        </div>
      </aside>
    </main>
  );
}
