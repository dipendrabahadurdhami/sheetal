// Account pages reached from email links: messages, confirm email and reset password.

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Loader2, Send, MessageSquare, Eye, EyeOff } from "lucide-react";
import { api } from "../api/endpoints";
import { useApp } from "../context/AppContext";
import { Avatar, Empty } from "../components/ui";
import { listThreads, addMessage } from "../utils/threads";
import { timeAgo } from "../utils/format";
import { useSEO } from "../utils/seo";
import { AFTER_VERIFY, safeNext } from "./Login";

export function Messages() {
  useSEO("Messages", undefined, { noindex: true });
  const [threads, setThreads] = useState(listThreads);
  const [active, setActive] = useState(threads[0]?.id);
  const [text, setText] = useState("");
  const { toast, user } = useApp();
  useEffect(() => { const h = () => setThreads(listThreads()); window.addEventListener("sheetal:threads", h); return () => window.removeEventListener("sheetal:threads", h); }, []);
  const t = threads.find((x) => x.id === active) || threads[0];
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() || !t) return;
    addMessage({ ...t, text });
    setText("");
    try { await api.contactAgent({ agent_id: t.agentId, property_id: t.propertyId, name: user?.user_name || "", email: user?.email || "", phone: user?.phone || "", contact_form: `Property: ${t.propertyName || ""} | Message: ${text}`, terms_agrement: "yes" }); }
    catch { toast("Saved here, but could not reach the agent right now."); }
  };
  if (!threads.length) return <Empty icon={MessageSquare} title="No messages yet">Contact an agent from any property page and the conversation appears here. <Link to="/search">Browse listings</Link></Empty>;
  return (
    <div className="chat">
      <div className="chat-list">
        {threads.map((x) => (
          <button key={x.id} className={x.id === t?.id ? "on" : ""} onClick={() => setActive(x.id)}>
            <Avatar src={x.agentPhoto} name={x.agentName} size={40} logo />
            <span style={{ minWidth: 0 }}>
              <b style={{ display: "block", fontWeight: 500, color: "var(--text-strong)" }}>{x.agentName}</b>
              <span className="tiny muted" style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{x.propertyName || "General enquiry"}</span>
            </span>
            <span className="tiny muted" style={{ marginLeft: "auto", whiteSpace: "nowrap" }}>{timeAgo(x.updated)}</span>
          </button>
        ))}
      </div>
      <div className="chat-body">
        <div className="row" style={{ padding: "14px 20px", borderBottom: "1px solid var(--line)" }}>
          <b style={{ fontWeight: 500, color: "var(--text-strong)" }}>{t.agentName}</b>
          {t.propertyId && <Link to={`/property/${t.propertyId}`} className="link small" style={{ marginLeft: "auto" }}>View property</Link>}
        </div>
        <div className="chat-msgs">{t.messages.map((m, i) => <div key={i} className={`bubble ${m.me ? "me" : ""}`}>{m.text}<div className="tiny" style={{ opacity: .7, marginTop: 4 }}>{timeAgo(m.at)}</div></div>)}</div>
        <form className="row" style={{ padding: 12, borderTop: "1px solid var(--line)", gap: 8 }} onSubmit={send}>
          <input className="input" placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn btn-primary btn-icon" aria-label="Send"><Send size={16} /></button>
        </form>
      </div>
    </div>
  );
}

// Where Google sends the person back to after "Continue with Google": the API puts the session token (or a short error word) after the # in the address.
const GOOGLE_ERRORS = {
  cancelled: "You cancelled the Google sign-in. You can try again, or use your email and password.",
  expired: "That sign-in took too long or was already used. Please try Continue with Google again.",
  unverified: "Google says this email address is not verified, so we could not sign you in.",
  staff: "Sheetal staff sign in with their email and password, not with Google.",
  suspended: "This account is suspended. Please contact Sheetal support.",
  off: "Sign in with Google is not available right now. Please use your email and password.",
  failed: "Google sign-in did not work. Please try again, or use your email and password.",
  noemail: "Your Facebook account did not give us an email address. Please create your account with your email.",
  exists: "This email already has a Sheetal account. Sign in with your password or with Google.",
};
export function GoogleReturn() {
  useSEO("Signing in", undefined, { noindex: true });
  const nav = useNavigate();
  const { loadUser, toast } = useApp();
  const [state, setState] = useState("Signing you in…");
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    window.history.replaceState(null, "", window.location.pathname); // take the token out of the address bar and the history
    const token = h.get("token");
    const via = h.get("via") === "facebook" ? "Facebook" : "Google"; // the same page serves both
    if (!token) {
      const code = h.get("error"), said = GOOGLE_ERRORS[code] || GOOGLE_ERRORS.failed;
      setState(via === "Facebook" && code !== "exists" ? said.replace(/Google/g, via) : said);
      return;
    }
    localStorage.setItem("sheetal_token", token);
    loadUser().then(() => { toast(`You are signed in with ${via}.`); nav("/", { replace: true }); });
  }, []);
  return <div className="container"><Empty icon={Loader2} title={state}><Link to="/">Go to home</Link></Empty></div>;
}

export function VerifyEmail() {
  useSEO("Verify email", undefined, { noindex: true });
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { loadUser, toast } = useApp();
  const [state, setState] = useState("Verifying your account…");
  const started = useRef(false); // a link works once; don't send it twice
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const run = async () => {
      // New links use ?token=; old-site links used ?queryURL=.
      const q = params.get("token") || params.get("queryURL");
      if (!q) { setState("This verification link is not valid."); return; }
      try {
        const res = await api.verifyEmail(q);
        if (res?.token) {
          localStorage.setItem("sheetal_token", res.token); await loadUser(); toast("Email verified. You are logged in.");
          // Back to where the person was going when they made the account (their team invite, for example).
          let after = null;
          try { after = localStorage.getItem(AFTER_VERIFY); localStorage.removeItem(AFTER_VERIFY); } catch { /* storage off */ }
          const to = after ? safeNext(after) : null;
          if (to && to !== "/my-profile") window.location.replace(to); else nav("/");
        }
        else { setState(res?.message || "Email verified. You can log in now."); }
      } catch (e) { setState(e.message || "Verification failed. The link may have expired."); }
    };
    run();
  }, []);  
  return <div className="container"><Empty icon={Loader2} title={state}><Link to="/">Go to home</Link></Empty></div>;
}

export function ResetPassword() {
  useSEO("Reset password", undefined, { noindex: true });
  const { token } = useParams();
  const nav = useNavigate();
  const { toast, setAuth } = useApp();
  const [f, setF] = useState({ email: "", password: "", password_confirmation: "" });
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault(); setErr("");
    if (f.password !== f.password_confirmation) return setErr("Passwords do not match.");
    try { const r = await api.resetPassword({ token, ...f }); toast(r?.message || "Password reset."); nav("/"); setAuth("login"); }
    catch (x) { setErr(x.errors ? Object.values(x.errors).flat()[0] : x.message); }
  };
  return (
    <div className="container section" style={{ maxWidth: 480 }}>
      <form className="card card-pad stack" onSubmit={submit}>
        <h2>Set a new password</h2>
        <div className="field"><label>Email</label><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="field"><label>New password</label><div style={{ position: "relative" }}><input className="input" type={show ? "text" : "password"} required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><button type="button" className="btn btn-ghost btn-icon" style={{ position: "absolute", right: 3, top: 3 }} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></div>
        <div className="field"><label>Confirm password</label><input className="input" type="password" required value={f.password_confirmation} onChange={(e) => setF({ ...f, password_confirmation: e.target.value })} /></div>
        {err && <p className="error">{err}</p>}
        <button className="btn btn-primary btn-lg">Reset password</button>
      </form>
    </div>
  );
}
