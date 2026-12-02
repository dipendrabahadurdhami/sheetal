// Loads something from the API for a phone screen: { loading, data, error, reload }. Errors become a plain sentence.
import { useCallback, useEffect, useState } from "react";

export function useLoad(load, deps) {
  const [state, set] = useState({ loading: true, data: null, error: "" });
  const run = useCallback(() => {
    set((s) => ({ ...s, loading: true, error: "" }));
    return Promise.resolve().then(load).then((data) => set({ loading: false, data, error: "" }), (e) => set({ loading: false, data: null, error: e?.message || "Something went wrong." }));
  }, deps);  
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
}
