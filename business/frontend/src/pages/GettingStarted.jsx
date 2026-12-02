// Getting started: a guided, one-step-at-a-time setup for a new business.
// Where it fits: /business/start in BusinessApp.jsx; opened by itself once after the first sign-in (SetupWelcome in Setup.jsx), and from the Home banner, the side bar chip, the tour and Help.
// How it works: GET /setup (via useSetupStatus) says which steps are done, worked out from the business's real data (details, logo, first listing or rooms, payment QR, branches, team,
// email, verification, apps). The page shows a progress card, the list of steps (done ones ticked) and the open step with why it matters, plain steps and a button that opens the real
// screen. Coming back to the page (or to the browser tab) looks again, so the step just done ticks itself off. Optional steps can be skipped; nothing is forced.
// Rules: no sample data; progress comes only from the business's own data; "Skip for now" never marks a step done; the page keeps a phone layout (list above, step below).

import { useEffect, useState } from "react";
import { useRouter } from "@sheetal/shared/core/router";
import { Badge, Button, PageHead } from "@sheetal/shared/core/ui";
import { Icon } from "@sheetal/shared/core/icons";
import { FxLabel, FxList, FxMeter, FxRow } from "@sheetal/ui/fx";
import { useSetupStatus } from "./Setup";
import { nextStep, withWords } from "./setupGuide";

export function GettingStarted({ tenant }) {
  const { navigate } = useRouter();
  const { data, reload } = useSetupStatus(tenant);
  const [at, setAt] = useState(null);
  const [skipped, setSkipped] = useState([]);
  // Coming back from another screen or tab: look again, so the step just done is ticked.
  useEffect(() => {
    const f = () => reload();
    const v = () => { if (document.visibilityState === "visible") reload(); };
    window.addEventListener("focus", f); document.addEventListener("visibilitychange", v);
    return () => { window.removeEventListener("focus", f); document.removeEventListener("visibilitychange", v); };
  }, [reload]);

  const head = <PageHead title="Getting started" sub={`Let's set up ${tenant.name}, one step at a time.`} />;
  if (!data) return <>{head}<div className="sk" style={{ height: 260, borderRadius: "var(--r)" }} /></>;

  const steps = withWords(data.type, data.steps);
  const open = steps.filter((s) => !s.done && !skipped.includes(s.id));
  const nextId = nextStep(data.steps)?.id;
  const current = steps.find((s) => s.id === (at || (open.find((s) => s.id === nextId) || open[0])?.id));
  const pct = Math.round((data.done / data.total) * 100);
  const doneAll = steps.filter((s) => s.done).length;

  return (
    <>
      {head}
      <FxMeter icon={data.complete ? "circle-check" : "map"} label={data.complete ? "You're ready" : "Your setup"} big={data.complete ? "The basics are ready" : `${data.done} of ${data.total} basics done`}
        of={data.complete ? "" : "to start working"} pct={pct} right={<Badge tone="neutral">{doneAll} of {steps.length} steps ticked</Badge>}
        note={data.complete ? "Everything below is optional and makes your business work better." : "The basics are the first steps. Everything else can wait."} />

      <div className="fx-cols" style={{ gridTemplateColumns: "minmax(0, 5fr) minmax(0, 7fr)" }}>
        <div>
          <FxLabel right={`${steps.length} steps`}>Steps</FxLabel>
          <FxList>
            {steps.map((s, i) => (
              <FxRow key={s.id} icon={s.done ? "check" : s.icon} plain={!s.done} title={<>{i + 1}. {s.title}</>} sub={s.optional ? "Optional" : "Needed to start"}
                alert={!s.done && current?.id === s.id} onClick={s.done ? undefined : () => setAt(s.id)} aside={s.done ? <Badge tone="done">Done</Badge> : skipped.includes(s.id) ? <span className="fx-sub">Skipped</span> : current?.id === s.id ? <Badge tone="action">Now</Badge> : null} />
            ))}
          </FxList>
        </div>

        {current ? (
          <section className="card pf-panel pf-pad" style={{ alignSelf: "start" }}>
            <div className="pf-stack">
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <span className="fx-lead" aria-hidden="true"><Icon name={current.icon} size={22} /></span>
                <div><b style={{ fontSize: 17 }}>{current.title}</b><p className="fx-fine" style={{ marginTop: 2 }}>{current.optional ? "Optional: you can do this later." : "Needed to get started."}</p></div>
              </div>
              <p style={{ margin: 0 }}>{current.why}</p>
              <ol style={{ margin: 0, paddingLeft: 20 }}>{current.how.map((h) => <li key={h} style={{ marginBottom: 4 }}>{h}</li>)}</ol>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button icon={current.icon} onClick={() => navigate(current.to)}>{current.cta}</Button>
                <Button variant="outline" onClick={() => { setSkipped([...skipped, current.id]); setAt(null); }}>Skip for now</Button>
                <Button variant="ghost" icon="refresh-cw" onClick={reload}>I did it, check again</Button>
              </div>
              <p className="fx-fine">When you finish on that screen, come back here (the Setup button in the side bar). The step ticks itself off.</p>
            </div>
          </section>
        ) : (
          <section className="card pf-panel pf-pad" style={{ alignSelf: "start" }}>
            <div className="pf-stack">
              <b style={{ fontSize: 17 }}>All steps are done or skipped</b>
              <p style={{ margin: 0 }}>You can start working now. Need more? Add apps from the Marketplace, or open Help for how-to guides.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Button onClick={() => navigate("/business")}>Go to my Home</Button>
                <Button variant="outline" onClick={() => navigate("/business/marketplace")}>Open the Marketplace</Button>
                <Button variant="ghost" onClick={() => navigate("/business/help")}>Open Help</Button>
              </div>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
