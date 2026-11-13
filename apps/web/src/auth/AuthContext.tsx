import { useQueryClient } from "@tanstack/react-query";
import { getCurrentUser, signIn as amplifySignIn, signOut as amplifySignOut, signUp as amplifySignUp } from "aws-amplify/auth";
import { Hub } from "aws-amplify/utils";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

type AuthState = { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; email: string };

type AuthApi = {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthApi | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const queryClient = useQueryClient();

  // Asks Amplify who is signed in (from the stored tokens) and mirrors it in React state.
  const refresh = useCallback(async () => {
    try {
      const user = await getCurrentUser();
      setState({ status: "signedIn", email: user.signInDetails?.loginId ?? "" });
    } catch {
      setState({ status: "signedOut" });
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Sign-out (also from another tab) or a refresh token that no longer works: forget everything cached.
    return Hub.listen("auth", ({ payload }) => {
      if (payload.event === "signedOut" || payload.event === "tokenRefresh_failure") {
        queryClient.clear();
        setState({ status: "signedOut" });
      }
    });
  }, [refresh, queryClient]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const result = await amplifySignIn({ username: email, password });
      if (!result.isSignedIn) throw new Error(`Extra sign-in step required (${result.nextStep.signInStep}), which this app does not support.`);
      await refresh();
    },
    [refresh]
  );

  const signUp = useCallback(
    async (name: string, email: string, password: string) => {
      // The pool auto-confirms new users (pre-sign-up trigger), so there is no email code: sign in right away.
      const result = await amplifySignUp({ username: email, password, options: { userAttributes: { email, name } } });
      if (!result.isSignUpComplete) throw new Error("This account needs a confirmation step, which this app does not support.");
      await signIn(email, password);
    },
    [signIn]
  );

  const signOut = useCallback(async () => {
    await amplifySignOut();
    queryClient.clear();
    setState({ status: "signedOut" });
  }, [queryClient]);

  const value = useMemo(() => ({ state, signIn, signUp, signOut }), [state, signIn, signUp, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthApi => {
  const api = useContext(AuthContext);
  if (!api) throw new Error("useAuth must be used inside AuthProvider");
  return api;
};
