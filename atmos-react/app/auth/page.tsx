"use client";
/* ============================================================================
   Auth — ported from app/js/views/auth.js
   Full-screen split sign-in that renders OUTSIDE the app shell (no sidebar /
   topbar): a dark brand/marketing panel on the left, the sign-in form on the
   right. Static structure uses the real atmosphor classes verbatim; the
   interactive form (email, password, Continue, SSO) goes through atmos-ui so
   the primitives stay consistent by construction. On submit we route to "/".
   ============================================================================ */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Label, Input, useToast } from "@/components/atmos-ui";
import Icon from "@/components/Icon";

export default function Page() {
  const router = useRouter();
  const toast = useToast();
  const [email, setEmail] = useState("alberto@acme.co");
  const [password, setPassword] = useState("••••••••••••");

  function signIn() {
    toast("Signed in", { kind: "success" });
    router.push("/");
  }
  function sso() {
    toast("Redirecting to SSO…", { kind: "accent" });
    setTimeout(() => router.push("/"), 700);
  }

  return (
    <div className="auth">
      <div className="auth__brand">
        <div className="row gap2">
          <span className="brand__mark" style={{ width: 30, height: 30 }}>
            <i style={{ width: 13, height: 13 }} />
          </span>
          <span style={{ fontSize: 17, fontWeight: 600, color: "#fff", letterSpacing: "-.02em" }}>
            Atmos
          </span>
        </div>
        <div>
          <div className="eyebrow" style={{ marginBottom: 18 }}>— PRECISION AI FOR INSTITUTIONS</div>
          <div className="auth__line">
            Delegate the repetitive work.{" "}
            <span style={{ color: "var(--on-panel-2)" }}>Keep the judgement.</span>
          </div>
        </div>
        <div className="row gap1">
          {Array.from({ length: 9 }).map((_, i) => (
            <span
              key={i}
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: i === 2 ? "var(--accent)" : "rgba(255,255,255,.18)",
              }}
            />
          ))}
        </div>
      </div>

      <div className="auth__form">
        <div style={{ width: 300 }}>
          <h2 style={{ fontSize: 22, marginBottom: 6 }}>Sign in</h2>
          <p className="faint" style={{ fontSize: "var(--t-sm)", marginBottom: 22 }}>
            Welcome back. Use your work account.
          </p>

          <div style={{ marginBottom: 14 }}>
            <Field>
              <Label>Work email</Label>
              <Input
                id="auth-email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                style={{ height: 38 }}
              />
            </Field>
          </div>

          <div style={{ marginBottom: 18 }}>
            <Field>
              <div className="row between">
                <Label>Password</Label>
                <a
                  className="bracket"
                  href="javascript:void 0"
                  style={{ fontSize: "var(--t-xs)" }}
                  onClick={(e) => {
                    e.preventDefault();
                    toast("Password reset link sent");
                  }}
                >
                  Forgot?
                </a>
              </div>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ height: 38 }}
              />
            </Field>
          </div>

          <Button
            variant="primary"
            size="lg"
            pill
            id="auth-continue"
            onClick={signIn}
            style={{ width: "100%", justifyContent: "center" }}
          >
            Continue <Icon name="arrowR" size={14} />
          </Button>

          <div className="auth__or">
            <span className="hairline grow" />
            <span className="eyebrow">OR</span>
            <span className="hairline grow" />
          </div>

          <Button
            size="lg"
            pill
            id="auth-sso"
            onClick={sso}
            style={{ width: "100%", justifyContent: "center" }}
          >
            <Icon name="settings" size={14} />
            Continue with SSO
          </Button>

          <p
            className="faint"
            style={{ fontSize: "var(--t-sm)", marginTop: 20, textAlign: "center" }}
          >
            New to Atmos?{" "}
            <a
              className="bracket"
              href="javascript:void 0"
              onClick={(e) => {
                e.preventDefault();
                toast("Request access (prototype)");
              }}
            >
              Request access
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
