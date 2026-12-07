import { useQueryClient } from "@tanstack/react-query";
import { getCurrentUser, signIn as amplifySignIn, signOut as amplifySignOut } from "aws-amplify/auth";
import { Hub } from "aws-amplify/utils";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// notice: a line the sign in page shows once after a sign out that had a reason, such as `Your account was deleted.`
type AuthState = { status: "loading" } | { status: "signedOut"; notice?: string } | { status: "signedIn"; email: string };

type AuthApi = {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: (notice?: string) => Promise<void>;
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

  const signOut = useCallback(
    async (notice?: string) => {
      await amplifySignOut();
      queryClient.clear();
      setState(notice ? { status: "signedOut", notice } : { status: "signedOut" });
    },
    [queryClient]
  );

  const value = useMemo(() => ({ state, signIn, signOut }), [state, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthApi => {
  const api = useContext(AuthContext);
  if (!api) throw new Error("useAuth must be used inside AuthProvider");
  return api;
};
