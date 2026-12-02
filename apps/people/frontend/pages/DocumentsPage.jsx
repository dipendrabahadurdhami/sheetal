// Staff documents for the Business app: /business/staff-documents (owners and accountants, or anyone given the permission) and /business/my-documents (every member).
// Where it fits: BusinessApp.jsx shows the first to people with people.documents.read; the server is apps/people/backend/documents.*.
// How it works: the manager page lists every staff member with how many documents they have and the nearest expiry, plus a "needs attention" panel for documents that
// expire within 30 days or already have; a person opens in a side panel with their documents, an upload form (file, kind, title, issue and expiry days, "the person
// can see it") and open, change and delete. My documents shows the person's own visible documents. Files are fetched with the sign-in (they are private) and opened in a new tab.
// Rules: the server checks everything (roles, one business, who sees which file); this page only shows what it is given.

import React, { useEffect, useRef, useState } from "react";
import { Badge, Button, Drawer, Empty, Field, Input, Loading, PageHead, Panel, Select, Table, Textarea, ToggleRow, useToast } from "@sheetal/ui/primitives";
import { bizApi } from "@sheetal/sdk/client";
import { can } from "@sheetal/shared/core/rbac";

const KINDS = [{ id: "contract", label: "Contract" }, { id: "id", label: "ID (citizenship, passport, licence)" }, { id: "certificate", label: "Certificate" }, { id: "other", label: "Other" }];
const STAGE = { "30": ["action", "Expires within 30 days"], "7": ["problem", "Expires within 7 days"], expired: ["problem", "Expired"] };
const MAX_MB = 10;
const run = (toast, p, after) => p.then((r) => { if (r?.message) toast(r.message); after?.(r); return r; }).catch((e) => { toast(e.message); throw e; });

function useGet(url, deps = []) {
  const [got, setGot] = useState({ url: null, data: null });
  const [err, setErr] = useState(null);
  const load = () => {
    if (!url) return undefined;
    let gone = false;
    setErr(null);
    bizApi("GET", url).then((r) => { if (!gone) setGot({ url, data: r.data ?? r }); }).catch((e) => { if (!gone) setErr(e.message); });
    return () => { gone = true; };
  };
  useEffect(load, [url, ...deps]);
  return [got.url === url ? got.data : null, load, err];
}

/** The file is private: fetch it with the sign-in, then open it from memory. */
async function openFile(id, toast) {
  try {
    const blob = await bizApi("GET", `/staff-docs/${id}/file`);
    window.open(URL.createObjectURL(blob), "_blank", "noopener");
  } catch (e) { toast(e.message || "The file couldn't open."); }
}
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = () => reject(new Error("The file couldn't be read."));
  r.readAsDataURL(file);
});
const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function DocList({ docs, onOpen, onEdit }) {
  return (
    <Table rows={docs} minWidth={420} empty={<Empty icon="file-text" title="No documents yet" />} columns={[
      { key: "t", label: "Document", render: (d) => <span className="pf-two"><b>{d.title}</b><small>{d.kindWord} · {d.fileType.toUpperCase()} · {size(d.sizeBytes)}{d.visibleToStaff ? "" : " · managers only"}</small></span> },
      { key: "e", label: "Expires", num: true, render: (d) => (d.stage ? <Badge tone={STAGE[d.stage][0]}>{d.expiresOn}</Badge> : d.expiresOn || <span className="muted">No expiry</span>) },
      { key: "a", label: "", align: "right", render: (d) => <span style={{ display: "inline-flex", gap: 6 }}><Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); onOpen(d); }}>Open</Button>{onEdit && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); onEdit(d); }}>Change</Button>}</span> },
    ]} />
  );
}

/** Every member's own documents. */
export function MyDocumentsPage({ tenant }) {
  const toast = useToast();
  const [docs, , err] = useGet("/staff-docs/mine", [tenant?.id]);
  return (
    <>
      <PageHead title="My documents" sub="Your contract, ID and certificates kept by your employer. Only you and the people who manage staff documents can see them." />
      {err ? <Empty icon="circle-alert" title="Your documents couldn't open">{err}</Empty> : !docs ? <Loading rows={4} />
        : <section className="card pf-panel"><DocList docs={docs} onOpen={(d) => openFile(d.id, toast)} /></section>}
    </>
  );
}

export function StaffDocumentsPage({ tenant, role }) {
  const toast = useToast();
  const canManage = can(role, "people.documents.manage");
  const [people, reload, err] = useGet("/staff-docs", [tenant?.id]);
  const [soon, reloadSoon] = useGet("/staff-docs/expiring", [tenant?.id]);
  const [open, setOpen] = useState(null);
  if (err) return <><PageHead title="Staff documents" /><Empty icon="circle-alert" title="Staff documents couldn't open">{err}</Empty></>;
  return (
    <>
      <PageHead title="Staff documents" sub="Contracts, IDs and certificates for each person, with a reminder before they expire." />
      {soon && soon.length > 0 && (
        <Panel title="Needs attention" sub="Documents that expire within 30 days or already have." pad>
          <DocList docs={soon.map((d) => ({ ...d, title: `${d.name}: ${d.title}` }))} onOpen={(d) => openFile(d.id, toast)} />
        </Panel>
      )}
      {!people ? <Loading rows={5} /> : (
        <section className="card pf-panel"><Table rows={people} rowKey="userId" onRowClick={(p) => setOpen(p)} minWidth={480} empty={<Empty icon="users" title="No staff yet" />} columns={[
          { key: "n", label: "Name", render: (p) => <span className="pf-two"><b>{p.name}</b><small>{p.role}</small></span> },
          { key: "c", label: "Documents", num: true, render: (p) => p.count },
          { key: "x", label: "Nearest expiry", num: true, render: (p) => (p.expiring ? <Badge tone="action">{p.nextExpiry}</Badge> : p.nextExpiry || <span className="muted">None</span>) },
        ]} /></section>
      )}
      <PersonDrawer person={open} canManage={canManage} onClose={() => { setOpen(null); reload(); reloadSoon(); }} />
    </>
  );
}

function PersonDrawer({ person, canManage, onClose }) {
  const toast = useToast();
  const [docs, reload] = useGet(person ? `/staff-docs/person/${person.userId}` : null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const pick = useRef(null);
  const blank = { kind: "contract", title: "", issuedOn: "", expiresOn: "", note: "", visibleToStaff: true, file: null };
  const save = async () => {
    setBusy(true);
    try {
      const body = { kind: form.kind, title: form.title, issuedOn: form.issuedOn || null, expiresOn: form.expiresOn || null, note: form.note || null, visibleToStaff: form.visibleToStaff };
      if (form.file) body.data = await toBase64(form.file);
      const r = form.id ? await bizApi("PATCH", `/staff-docs/${form.id}`, body) : await bizApi("POST", "/staff-docs", { ...body, userId: person.userId });
      toast(r.message || "Saved.");
      setForm(null); reload();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const chosen = (f) => {
    if (!f) return;
    if (f.size > MAX_MB * 1048576) { toast(`Files can be up to ${MAX_MB} MB.`); return; }
    setForm((x) => ({ ...x, file: f, title: x.title || f.name.replace(/\.[^.]+$/, "") }));
  };
  return (
    <>
      <Drawer open={!!person} onClose={onClose} title={person ? person.name : ""} sub="Documents kept for this person"
        footer={person && canManage && <Button icon="plus" onClick={() => setForm({ ...blank })}>Add a document</Button>}>
        {!docs ? <Loading rows={4} /> : <DocList docs={docs} onOpen={(d) => openFile(d.id, toast)} onEdit={canManage ? (d) => setForm({ id: d.id, kind: d.kind, title: d.title, issuedOn: d.issuedOn || "", expiresOn: d.expiresOn || "", note: d.note || "", visibleToStaff: d.visibleToStaff, file: null }) : undefined} />}
      </Drawer>
      <Drawer open={!!form} onClose={() => setForm(null)} title={form?.id ? "Change document" : "Add a document"} sub={person?.name}
        footer={form && <>
          {form.id && <Button variant="ghost" onClick={() => run(toast, bizApi("DELETE", `/staff-docs/${form.id}`), () => { setForm(null); reload(); }).catch(() => {})}>Delete</Button>}
          <Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
          <Button disabled={busy || form.title.trim().length < 2 || (!form.id && !form.file)} onClick={save}>Save</Button>
        </>}>
        {form && <div className="pf-stack">
          <Field label={form.id ? "Replace the file (optional)" : "File"} hint={`PDF, Word or a photo, up to ${MAX_MB} MB.`}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input ref={pick} type="file" accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp" hidden onChange={(e) => chosen(e.target.files?.[0])} />
              <Button variant="outline" icon="upload" onClick={() => pick.current?.click()}>{form.file ? "Choose another" : "Choose a file"}</Button>
              {form.file && <span className="small">{form.file.name} · {size(form.file.size)}</span>}
            </div>
          </Field>
          <Field label="What is it?"><Select value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={KINDS} /></Field>
          <Field label="Title"><Input value={form.title} placeholder="Employment contract 2083" onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <div className="pf-grid-2 tight">
            <Field label="Issued on"><Input type="date" value={form.issuedOn} onChange={(e) => setForm({ ...form, issuedOn: e.target.value })} /></Field>
            <Field label="Expires on" hint="You get a reminder 30 and 7 days before."><Input type="date" value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} /></Field>
          </div>
          <Field label="Note" optional><Textarea rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          <ToggleRow title="The person can see it" sub="Off for papers only managers should read." checked={form.visibleToStaff} onChange={(v) => setForm({ ...form, visibleToStaff: v })} />
        </div>}
      </Drawer>
    </>
  );
}
