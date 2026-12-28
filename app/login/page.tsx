"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";

type AuthView =
  | "choose"
  | "signin"
  | "signup"
  | "verify"
  | "forgot_request"
  | "forgot_reset";

interface UsernameCheck {
  state: "idle" | "checking" | "available" | "taken" | "invalid";
  message: string;
}

export default function LoginPage() {
  const router = useRouter();
  const [view, setView] = useState<AuthView>("choose");
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Verification & Recovery states
  const [challengeId, setChallengeId] = useState("");
  const [verifyPurpose, setVerifyPurpose] = useState<"signup_verify" | "login_2fa">("signup_verify");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [targetHandle, setTargetHandle] = useState("");
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");

  const [recoveryIdentifier, setRecoveryIdentifier] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<UsernameCheck>({
    state: "idle",
    message: "",
  });

  // Live uniqueness & rule checker while typing username
  useEffect(() => {
    if (view !== "signup") return;
    const cleaned = handle.trim().replace(/^@+/, "");
    if (!cleaned) {
      setUsernameStatus({ state: "idle", message: "" });
      return;
    }

    setUsernameStatus({ state: "checking", message: "Checking availability..." });
    const timer = window.setTimeout(() => {
      fetch(`/api/auth/check-username?u=${encodeURIComponent(cleaned)}`)
        .then((r) => r.json())
        .then((d: { valid?: boolean; available?: boolean; message?: string }) => {
          if (!d.valid) {
            setUsernameStatus({
              state: "invalid",
              message: d.message ?? "Invalid username.",
            });
          } else if (!d.available) {
            setUsernameStatus({
              state: "taken",
              message: d.message ?? "Username is already taken.",
            });
          } else {
            setUsernameStatus({
              state: "available",
              message: d.message ?? "Username is available!",
            });
          }
        })
        .catch(() => {
          setUsernameStatus({ state: "idle", message: "" });
        });
    }, 250);

    return () => window.clearTimeout(timer);
  }, [handle, view]);

  const openView = (next: AuthView) => {
    setError(null);
    setInfoMsg(null);
    setView(next);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (view === "signup" && usernameStatus.state !== "available") {
      setError(usernameStatus.message || "Please choose a valid, unique username.");
      return;
    }

    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      const endpoint = view === "signin" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        view === "signin"
          ? { email, password }
          : { name, handle, email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message?: string;
        requiresVerification?: boolean;
        purpose?: "signup_verify" | "login_2fa";
        challengeId?: string;
        maskedEmail?: string;
        handle?: string;
        previewCode?: string;
      };

      if (!data.ok) {
        setError(
          data.message ??
            (view === "signin"
              ? "Wrong email or password. Please try again."
              : "Could not create your account. Please check your details.")
        );
      } else if (data.requiresVerification && data.challengeId) {
        setChallengeId(data.challengeId);
        setVerifyPurpose(data.purpose ?? "signup_verify");
        setMaskedEmail(data.maskedEmail ?? email);
        setTargetHandle(data.handle ?? "");
        setPreviewCode(data.previewCode ?? null);
        setOtpCode("");
        setView("verify");
      } else {
        router.push("/profile");
        router.refresh();
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          challengeId,
          purpose: verifyPurpose,
          code: otpCode,
        }),
      });
      const data = (await res.json()) as { ok: boolean; message?: string };
      if (!data.ok) {
        setError(data.message ?? "Invalid verification code.");
      } else {
        router.push("/profile");
        router.refresh();
      }
    } catch {
      setError("Verification failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resend",
          challengeId,
          purpose: verifyPurpose,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        challengeId?: string;
        previewCode?: string;
        message?: string;
      };
      if (data.ok && data.challengeId) {
        setChallengeId(data.challengeId);
        setPreviewCode(data.previewCode ?? null);
        setOtpCode("");
        setInfoMsg(data.message ?? "Sent a fresh 6-digit code.");
      } else {
        setError(data.message ?? "Could not resend code.");
      }
    } catch {
      setError("Could not resend code.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotRequest = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request",
          identifier: recoveryIdentifier,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        challengeId?: string;
        maskedEmail?: string;
        handle?: string;
        previewCode?: string;
        message?: string;
      };
      if (!data.ok || !data.challengeId) {
        setError(data.message ?? "Account not found.");
      } else {
        setChallengeId(data.challengeId);
        setMaskedEmail(data.maskedEmail ?? recoveryIdentifier);
        setTargetHandle(data.handle ?? "");
        setPreviewCode(data.previewCode ?? null);
        setOtpCode("");
        setNewPassword("");
        setConfirmPassword("");
        setView("forgot_reset");
      }
    } catch {
      setError("Could not start password recovery.");
    } finally {
      setLoading(false);
    }
  };

  const handleForgotReset = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset",
          challengeId,
          code: otpCode,
          newPassword,
        }),
      });
      const data = (await res.json()) as { ok: boolean; message?: string };
      if (!data.ok) {
        setError(data.message ?? "Could not reset password.");
      } else {
        router.push("/profile");
        router.refresh();
      }
    } catch {
      setError("Could not reset password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={
        {
          "--accent": "#eb6a52",
          "--bg-glow": "#6e2920",
          "--bg-deep": "#140c0c",
        } as React.CSSProperties
      }
      className="relative flex min-h-screen items-center justify-center p-6 text-white"
    >
      <div aria-hidden="true" className="mood-backdrop" />

      <div className="glass-panel relative z-10 grid w-full max-w-4xl overflow-hidden rounded-[28px] lg:grid-cols-[1.05fr_0.95fr]">
        {/* Left Visual Side */}
        <div className="relative flex min-h-[420px] flex-col justify-between p-10">
          <img
            src="https://images.unsplash.com/photo-1539020140153-e479b8c22e70?auto=format&fit=crop&w=1000&q=80"
            alt="Meridian"
            draggable={false}
            className="absolute inset-0 h-full w-full object-cover opacity-60"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/25" />

          <div className="relative z-10 flex items-center gap-3">
            <span
              className="h-3 w-3 rounded-full"
              style={{
                backgroundColor: "var(--accent)",
                boxShadow: "0 0 12px var(--accent)",
              }}
            />
            <span className="font-serif text-3xl text-white">Meridian</span>
          </div>

          <div className="relative z-10 space-y-2.5">
            <h1 className="font-serif text-4xl leading-tight text-white">
              See everyday moments from your closest people.
            </h1>
            <p className="text-sm text-neutral-200">
              Your personal photos, stories, reels, music, and messages in one calm place.
            </p>
          </div>
        </div>

        {/* Right Clean Action Card */}
        <div className="flex flex-col justify-center p-10">
          {view === "choose" && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h2 className="font-serif text-3xl text-white">Welcome</h2>
                <p className="text-sm text-neutral-300">
                  Choose how you want to continue.
                </p>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => openView("signin")}
                  className="flex w-full items-center justify-center gap-2 rounded-full py-3.5 text-sm font-semibold text-[#0b0c10] transition hover:brightness-110"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  Sign in
                  <ArrowRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => openView("signup")}
                  className="flex w-full items-center justify-center rounded-full border border-white/25 bg-white/5 py-3.5 text-sm font-semibold text-white transition hover:bg-white/12"
                >
                  Create account
                </button>
              </div>
            </div>
          )}

          {view === "signin" && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <button
                type="button"
                onClick={() => openView("choose")}
                className="flex items-center gap-1.5 text-xs text-neutral-400 transition hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>

              <div className="space-y-1">
                <h2 className="font-serif text-3xl text-white">Sign in</h2>
                <p className="text-sm text-neutral-400">
                  Enter your email or @username and password.
                </p>
              </div>

              <label className="block text-xs text-neutral-300">
                Email or @username
                <input
                  required
                  type="text"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com or @username"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-3 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-neutral-300">Password</span>
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryIdentifier(email);
                      openView("forgot_request");
                    }}
                    className="text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your password"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-3 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </div>

              {error && (
                <p className="rounded-xl bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-full py-3 text-sm font-semibold text-[#0b0c10] transition hover:brightness-110 disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {loading ? "Checking credentials..." : "Sign in"}
              </button>

              <p className="pt-1 text-center text-xs text-neutral-400">
                New here?{" "}
                <button
                  type="button"
                  onClick={() => openView("signup")}
                  className="font-medium text-white hover:text-[var(--accent)]"
                >
                  Create account
                </button>
              </p>
            </form>
          )}

          {view === "signup" && (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <button
                type="button"
                onClick={() => openView("choose")}
                className="flex items-center gap-1.5 text-xs text-neutral-400 transition hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>

              <div className="space-y-1">
                <h2 className="font-serif text-3xl text-white">Create account</h2>
                <p className="text-sm text-neutral-400">
                  Pick a unique username and verify your account.
                </p>
              </div>

              <label className="block text-xs text-neutral-300">
                Full name
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div>
                <label className="block text-xs text-neutral-300">
                  Username
                  <div className="relative mt-1">
                    <span className="pointer-events-none absolute left-3.5 top-2.5 text-sm text-neutral-400">
                      @
                    </span>
                    <input
                      required
                      maxLength={24}
                      value={handle}
                      onChange={(e) =>
                        setHandle(e.target.value.replace(/\s+/g, "").toLowerCase())
                      }
                      placeholder="your.name_01"
                      className={`w-full rounded-xl border bg-black/45 py-2.5 pl-8 pr-9 text-sm text-white outline-none ${
                        usernameStatus.state === "available"
                          ? "border-emerald-400/70"
                          : usernameStatus.state === "taken" ||
                            usernameStatus.state === "invalid"
                          ? "border-red-400/70"
                          : "border-white/15 focus:border-[var(--accent)]"
                      }`}
                    />
                    {usernameStatus.state === "available" && (
                      <CheckCircle2 className="absolute right-3 top-2.5 h-4 w-4 text-emerald-400" />
                    )}
                    {(usernameStatus.state === "taken" ||
                      usernameStatus.state === "invalid") && (
                      <XCircle className="absolute right-3 top-2.5 h-4 w-4 text-red-400" />
                    )}
                  </div>
                </label>
                <p className="mt-1 text-[11px] leading-snug text-neutral-400">
                  3–24 characters. Letters, numbers, dot (.), underscore (_), or
                  hyphen (-). Every username must be unique.
                </p>
                {usernameStatus.message && (
                  <p
                    className={`mt-1 text-[11px] ${
                      usernameStatus.state === "available"
                        ? "text-emerald-300"
                        : usernameStatus.state === "checking"
                        ? "text-neutral-400"
                        : "text-red-300"
                    }`}
                  >
                    {usernameStatus.message}
                  </p>
                )}
              </div>

              <label className="block text-xs text-neutral-300">
                Email
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="block text-xs text-neutral-300">
                Password
                <input
                  required
                  type="password"
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              {error && (
                <p className="rounded-xl bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={
                  loading ||
                  usernameStatus.state === "checking" ||
                  usernameStatus.state === "taken" ||
                  usernameStatus.state === "invalid"
                }
                className="w-full rounded-full py-3 text-sm font-semibold text-[#0b0c10] transition hover:brightness-110 disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {loading ? "Sending verification code..." : "Continue & Verify"}
              </button>

              <p className="pt-1 text-center text-xs text-neutral-400">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => openView("signin")}
                  className="font-medium text-white hover:text-[var(--accent)]"
                >
                  Sign in
                </button>
              </p>
            </form>
          )}

          {/* 2-STEP VERIFICATION VIEW (AFTER SIGNUP OR LOGIN) */}
          {view === "verify" && (
            <form onSubmit={handleVerifySubmit} className="space-y-4">
              <button
                type="button"
                onClick={() =>
                  openView(verifyPurpose === "signup_verify" ? "signup" : "signin")
                }
                className="flex items-center gap-1.5 text-xs text-neutral-400 transition hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>

              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {verifyPurpose === "signup_verify"
                    ? "Verify Your Email"
                    : "2-Step Login Verification"}
                </div>
                <h2 className="font-serif text-3xl text-white">Enter 6-digit code</h2>
                <p className="text-xs leading-relaxed text-neutral-300">
                  We issued a verification code for{" "}
                  <strong className="text-white">{targetHandle || maskedEmail}</strong>{" "}
                  ({maskedEmail}). Valid for 10 minutes.
                </p>
              </div>

              {previewCode && (
                <button
                  type="button"
                  onClick={() => setOtpCode(previewCode)}
                  className="flex w-full items-center justify-between rounded-2xl border border-emerald-400/35 bg-emerald-500/12 px-4 py-2.5 text-left transition hover:bg-emerald-500/20"
                >
                  <div className="flex items-center gap-2.5">
                    <MailCheck className="h-4 w-4 shrink-0 text-emerald-300" />
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-200">
                        Demo Inbox Code (Click to autofill)
                      </p>
                      <p className="font-mono text-lg font-bold tracking-[0.25em] text-white">
                        {previewCode}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-emerald-400/20 px-2.5 py-1 font-mono text-[10px] text-emerald-200">
                    Use code
                  </span>
                </button>
              )}

              <label className="block text-xs text-neutral-300">
                6-digit verification code
                <input
                  required
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-3 text-center font-mono text-xl tracking-[0.35em] text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              {infoMsg && (
                <p className="rounded-xl bg-emerald-500/15 px-3.5 py-2 text-xs text-emerald-200">
                  {infoMsg}
                </p>
              )}

              {error && (
                <p className="rounded-xl bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || otpCode.length !== 6}
                className="w-full rounded-full py-3 text-sm font-semibold text-[#0b0c10] transition hover:brightness-110 disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {loading ? "Verifying..." : "Verify & Enter Meridian"}
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={handleResendCode}
                className="flex w-full items-center justify-center gap-1.5 text-xs text-neutral-400 transition hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Resend verification code
              </button>
            </form>
          )}

          {/* FORGOT PASSWORD STEP 1: REQUEST RECOVERY CODE */}
          {view === "forgot_request" && (
            <form onSubmit={handleForgotRequest} className="space-y-4">
              <button
                type="button"
                onClick={() => openView("signin")}
                className="flex items-center gap-1.5 text-xs text-neutral-400 transition hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </button>

              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                  <KeyRound className="h-3.5 w-3.5" />
                  Account Recovery
                </div>
                <h2 className="font-serif text-3xl text-white">Forgot password?</h2>
                <p className="text-xs leading-relaxed text-neutral-400">
                  Enter the email address or @username linked to your account to receive a 6-digit recovery code.
                </p>
              </div>

              <label className="block text-xs text-neutral-300">
                Email or @username
                <input
                  required
                  value={recoveryIdentifier}
                  onChange={(e) => setRecoveryIdentifier(e.target.value)}
                  placeholder="you@example.com or @username"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-3 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              {error && (
                <p className="rounded-xl bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || !recoveryIdentifier.trim()}
                className="w-full rounded-full py-3 text-sm font-semibold text-[#0b0c10] transition hover:brightness-110 disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {loading ? "Sending recovery code..." : "Send Recovery Code"}
              </button>
            </form>
          )}

          {/* FORGOT PASSWORD STEP 2: ENTER CODE & SET NEW PASSWORD */}
          {view === "forgot_reset" && (
            <form onSubmit={handleForgotReset} className="space-y-3.5">
              <button
                type="button"
                onClick={() => openView("forgot_request")}
                className="flex items-center gap-1.5 text-xs text-neutral-400 transition hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>

              <div className="space-y-1">
                <h2 className="font-serif text-3xl text-white">Reset password</h2>
                <p className="text-xs text-neutral-300">
                  Recovering <strong className="text-[var(--accent)]">{targetHandle}</strong> ({maskedEmail}).
                </p>
              </div>

              {previewCode && (
                <button
                  type="button"
                  onClick={() => setOtpCode(previewCode)}
                  className="flex w-full items-center justify-between rounded-2xl border border-emerald-400/35 bg-emerald-500/12 px-4 py-2 text-left transition hover:bg-emerald-500/20"
                >
                  <div className="flex items-center gap-2.5">
                    <MailCheck className="h-4 w-4 shrink-0 text-emerald-300" />
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-200">
                        Demo Inbox Recovery Code (Click to autofill)
                      </p>
                      <p className="font-mono text-base font-bold tracking-[0.25em] text-white">
                        {previewCode}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-emerald-400/20 px-2.5 py-1 font-mono text-[10px] text-emerald-200">
                    Use
                  </span>
                </button>
              )}

              <label className="block text-xs text-neutral-300">
                6-digit recovery code
                <input
                  required
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-center font-mono text-lg tracking-[0.35em] text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="block text-xs text-neutral-300">
                New password
                <input
                  required
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="block text-xs text-neutral-300">
                Confirm new password
                <input
                  required
                  type="password"
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--accent)]"
                />
              </label>

              {error && (
                <p className="rounded-xl bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || otpCode.length !== 6 || newPassword.length < 6}
                className="w-full rounded-full py-3 text-sm font-semibold text-[#0b0c10] transition hover:brightness-110 disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {loading ? "Resetting password..." : "Reset Password & Sign In"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
