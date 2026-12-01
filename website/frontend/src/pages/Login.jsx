// /login?next=/web/admin/ : the sign-in page other parts use (the admin panels send people here). It opens the sign-in box and,
// once signed in, goes back to "next" (only an address on this site, never another website).
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { LogIn } from "lucide-react";
import { useApp } from "../context/AppContext";
import { Empty } from "../components/ui";

export const safeNext = (n) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/my-profile");
// Where to go after a new account's email is confirmed (an invite, an admin panel): kept on this device until then.
export const AFTER_VERIFY = "sheetal_after_verify";

export default function Login() {
  const { user, setAuth } = useApp();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  useEffect(() => {
    if (user) { window.location.replace(next); return; }
    if (params.get("next")) { try { localStorage.setItem(AFTER_VERIFY, next); } catch { /* storage off */ } }
    setAuth("login");
  }, [user, next, setAuth, params]);
  return (
    <div className="container"><Empty icon={LogIn} title={user ? "Signed in. Opening…" : "Sign in to continue"}>
      {!user && <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => setAuth("login")}>Log in</button>}
    </Empty></div>
  );
}
