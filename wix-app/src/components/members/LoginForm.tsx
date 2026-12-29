// Shipped custom login form — the member signs in on THIS site's page, never on a Wix login page.
// On managed Astro a SUCCESS navigates through Wix's authorization step and returns to `returnTo`
// (the store does that); elsewhere the tokens land in place and this form navigates itself.
import { type FormEvent, useState } from "react";
import { useMember } from "../../hooks/members/useMember";
import { PROFILE_ON_SIGNUP } from "../../wix/members/auth";

export interface LoginFormProps {
  onSuccess?: () => void;
}

export default function LoginForm({ onSuccess }: LoginFormProps) {
  const { login, register, verifyEmail, error } = useMember();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [code, setCode] = useState("");
  const [verification, setVerification] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);

  // Where a SUCCESS lands: ?returnTo when it is a same-site path, else /account. With onSuccess the
  // form stays put on manual auth; on managed Astro the round trip returns to this very page.
  function returnTo(): string {
    const wanted = new URLSearchParams(window.location.search).get("returnTo");
    if (wanted?.startsWith("/") && !wanted.startsWith("//")) return wanted;
    return onSuccess ? window.location.pathname + window.location.search : "/account";
  }

  function done() {
    if (onSuccess) return onSuccess();
    window.location.assign(returnTo());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const options = { returnTo: returnTo() };
      const result =
        mode === "login"
          ? await login(email, password, options)
          : await register(email, password, PROFILE_ON_SIGNUP ? { firstName, lastName } : undefined, options);
      if (result.state === "SUCCESS" && result.redirectUrl) return; // navigating to Wix and back
      if (result.state === "SUCCESS") done();
      if (result.state === "EMAIL_VERIFICATION_REQUIRED") setVerification(true);
      if (result.state === "OWNER_APPROVAL_REQUIRED") setPending(true);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await verifyEmail(code);
      if (result.state === "SUCCESS" && result.redirectUrl) return; // navigating to Wix and back
      if (result.state === "SUCCESS") done();
      if (result.state === "OWNER_APPROVAL_REQUIRED") setPending(true);
    } finally {
      setBusy(false);
    }
  }

  if (pending)
    return (
      <p className="rounded-xl border border-white/14 bg-white/[0.04] p-4 text-sm text-white/85">
        Your account is awaiting approval.
      </p>
    );
  if (verification) {
    return (
      <form onSubmit={submitCode} className="space-y-4">
        <label className="block text-sm">
          <span className="mb-1.5 block text-white/80">Verification code</span>
          <input
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
            className="brandzy-input"
          />
        </label>
        {error && <p className="rounded-lg border border-red-400/30 bg-red-950/35 px-3 py-2 text-sm text-red-200">{error}</p>}
        <button disabled={busy} className="brandzy-btn-primary w-full">
          {busy ? "Verifying…" : "Verify"}
        </button>
      </form>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid grid-cols-2 rounded-full border border-white/12 bg-black/40 p-1">
        <button
          type="button"
          onClick={() => setMode("login")}
          className={`rounded-full py-2 text-xs font-semibold transition-colors cursor-pointer ${
            mode === "login" ? "bg-[#D5D0C8] text-[#000000]" : "text-white/65 hover:text-white"
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => setMode("register")}
          className={`rounded-full py-2 text-xs font-semibold transition-colors cursor-pointer ${
            mode === "register" ? "bg-[#D5D0C8] text-[#000000]" : "text-white/65 hover:text-white"
          }`}
        >
          Sign up
        </button>
      </div>
      {mode === "register" && PROFILE_ON_SIGNUP && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1.5 block text-white/80">First name</span>
            <input
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              className="brandzy-input"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block text-white/80">Last name</span>
            <input
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
              className="brandzy-input"
            />
          </label>
        </div>
      )}
      <label className="block text-sm">
        <span className="mb-1.5 block text-white/80">Email</span>
        <input
          required
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="brandzy-input"
          placeholder="you@brand.com"
        />
      </label>
      <label className="block text-sm">
        <span className="mb-1.5 block text-white/80">Password</span>
        <input
          required
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="brandzy-input"
          placeholder="••••••••"
        />
      </label>
      {error && (
        <p className="rounded-lg border border-red-400/30 bg-red-950/35 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}
      <button disabled={busy} className="brandzy-btn-primary w-full">
        {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
      </button>
    </form>
  );
}
