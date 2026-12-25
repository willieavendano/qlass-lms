"use client";

import { getProviders, signIn, signOut } from "next-auth/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function LoginPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(
    params.get("error")
      ? "That sign-in was refused. Try the method you used before, or ask your administrator."
      : ""
  );
  const [loading, setLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const callbackUrl = params.get("callbackUrl") ?? "/dashboard";

  useEffect(() => {
    getProviders()
      .then((providers) => setGoogleEnabled(Boolean(providers?.google)))
      .catch(() => {});
  }, []);

  async function continueWithGoogle() {
    setLoading(true);
    try {
      // Don't leave the last person to use this browser signed in if this
      // sign-in is abandoned. The server ignores their session either way.
      await signOut({ redirect: false });
      await signIn("google", { callbackUrl });
    } catch {
      setError("Could not start Google sign-in. Try again.");
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await signIn("credentials", {
      email,
      password,
      redirect: false,
    });
    setLoading(false);
    if (res?.error) {
      setError("Invalid email or password");
      return;
    }
    router.push(callbackUrl);
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-md items-center px-4 py-12">
      <Card className="w-full animate-slide-up">
        <CardHeader className="items-center text-center">
          <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-soft">
            <GraduationCap className="h-7 w-7" aria-hidden />
          </span>
          <CardTitle className="text-xl">Welcome back</CardTitle>
          <CardDescription>Sign in to your Qlass account</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error && (
              <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Signing in…" : "Sign in"}
            </Button>
          </form>
          {googleEnabled && (
            <>
              <Button
                variant="outline"
                className="mt-3 w-full"
                disabled={loading}
                onClick={continueWithGoogle}
              >
                Continue with Google
              </Button>
              <p className="mt-2 text-center text-xs text-slate-500">
                If your account has a password or another linked sign-in, your
                first Google sign-in with the same email replaces them and
                removes saved AI provider settings.
              </p>
            </>
          )}
          <p className="mt-4 text-center text-sm text-slate-600 dark:text-slate-400">
            No account?{" "}
            <Link href="/register" className="text-teal-700 hover:underline dark:text-teal-400">
              Register
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
