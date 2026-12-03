import { DeepSubject } from "subjecto";
import type { AuthState } from "@/store/types";

// One $subject per domain. Components read them with useDeepSubject / useSubject and never write:
// actions (src/store/actions) decide, handlers (src/store/handlers) apply results to state.

export const initialAuthState = (): AuthState => ({
  status: "unknown",
  user: null,
  submitting: false,
  error: null,
});

export const $auth = new DeepSubject<AuthState>(initialAuthState(), { name: "auth" });
