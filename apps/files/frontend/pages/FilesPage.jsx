// Files for the Business app: /business/files. Docs: apps/files/app.manifest.ts; the server is apps/files/backend.
// Where it fits: BusinessApp.jsx shows it to every member of a business that has the Files app (free: 100 MB; more with a pack or extra storage).
// How it works: a list page (List template): a storage bar, a path of folders you can click back along, "New folder" and "Upload" (or drop files on the list), then
// folders and files. A folder opens; a file opens in a side panel with a preview (PDF and photos), Download, Rename, Move to, Share and Delete. Share asks "everyone in the
// business" or chosen people. People who may only look see the same list without the change buttons. Files are private, so they are fetched with the sign-in and opened from memory.
// Rules: the server decides who sees and changes what (and refuses uploads past the storage limit); this page only shows what it is given.

import React, { useEffect, useRef, useState } from "react";
import { Badge, Button, Confirm, Drawer, Empty, Field, Input, Loading, Meter, PageHead, Select, Table, ToggleRow, useToast } from "@sheetal/ui/primitives";
import { bizApi } from "@sheetal/sdk/client";
import { Icon } from "@sheetal/shared/core/icons";

const MB = 1048576;
const MAX_MB = 20;
const size = (b) => (b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ICON = { pdf: "file-text", jpg: "image", jpeg: "image", png: "image", webp: "image", gif: "image" };
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = () => reject(new Error("The file couldn't be read."));
  r.readAsDataURL(file);
});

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

export function FilesPage({ tenant }) {
  const toast = useToast();
  const [folderId, setFolderId] = useState(null);
  const [page, reload, err] = useGet(`/files/list${folderId ? `?folderId=${folderId}` : ""}`, [tenant?.id]);
  const [usage, reloadUsage] = useGet("/files/usage", [tenant?.id]);
  const [open, setOpen] = useState(null);
  const [newFolder, setNewFolder] = useState(null);
  const [folderShare, setFolderShare] = useState(null);
  const [folderEdit, setFolderEdit] = useState(null);
  const [folderDel, setFolderDel] = useState(false);
  const [busy, setBusy] = useState("");
  const [over, setOver] = useState(false);
  const pick = useRef(null);
  const refresh = () => { reload(); reloadUsage(); };

  const upload = async (list) => {
    const files = [...list];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f.size > MAX_MB * MB) { toast(`${f.name} is over ${MAX_MB} MB.`); continue; }
      setBusy(`Uploading ${i + 1} of ${files.length}…`);
      try { await bizApi("POST", "/files", { name: f.name, folderId, data: await toBase64(f) }); } catch (e) { toast(e.message); if (e.status === 402) break; }
    }
    setBusy("");
    toast(files.length > 1 ? "Uploads finished." : "Uploaded.");
    refresh();
  };

  const rows = page ? [...page.folders.map((f) => ({ ...f, kind: "folder" })), ...page.files.map((f) => ({ ...f, kind: "file" }))] : [];
  const into = (id) => setFolderId(id);

  return (
    <>
      <PageHead title="Files" sub="Your business files in folders. Share them with your team."
        actions={page?.canUpload && <>
          <Button variant="outline" icon="folder-plus" onClick={() => setNewFolder({ name: "" })}>New folder</Button>
          <Button icon="upload" disabled={!!busy} onClick={() => pick.current?.click()}>{busy || "Upload"}</Button>
          <input ref={pick} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
        </>} />
      {usage && (
        <section className="card pf-panel pf-pad">
          <Meter label={`Storage${usage.pack ? ` · ${usage.pack} pack` : ""}`} used={Math.round(usage.usedBytes / MB)} limit={usage.quotaMb} />
          <p className="small muted" style={{ margin: "6px 0 0" }}>{usage.files} file{usage.files === 1 ? "" : "s"}. MB used / MB you can keep.{usage.percent >= 90 ? " Almost full: delete files, choose a bigger pack or add storage in Apps and billing." : ""}</p>
        </section>
      )}
      <section className={`card pf-panel${over ? " is-over" : ""}`}
        onDragOver={(e) => { if (page?.canUpload) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (page?.canUpload && e.dataTransfer.files.length) upload(e.dataTransfer.files); }}>
        <nav className="pf-toolbar pf-pad-x" aria-label="Folders" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", paddingBlock: 12 }}>
          <Button size="sm" variant={folderId ? "ghost" : "outline"} icon="archive" onClick={() => into(null)}>All files</Button>
          {(page?.path || []).map((p, i) => (
            <React.Fragment key={p.id}><Icon name="chevron-right" size={14} /><Button size="sm" variant={i === page.path.length - 1 ? "outline" : "ghost"} onClick={() => into(p.id)}>{p.name}</Button></React.Fragment>
          ))}
          {page?.here?.canChange && <span style={{ marginLeft: "auto", display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
            <Button size="sm" variant="outline" icon="share-2" onClick={() => bizApi("GET", `/files/share?targetType=folder&targetId=${page.here.id}`).then((r) => bizApi("GET", "/files/people").then((p) => setFolderShare({ ...r.data, people: p.data }))).catch((e) => toast(e.message))}>Share folder</Button>
            <Button size="sm" variant="ghost" icon="pencil" onClick={() => setFolderEdit({ name: page.here.name })}>Rename</Button>
            <Button size="sm" variant="ghost" icon="trash-2" onClick={() => setFolderDel(true)}>Delete folder</Button>
          </span>}
        </nav>
        {err ? <Empty icon="circle-alert" title="Files couldn't open" sub={err} action={<Button variant="outline" onClick={reload}>Try again</Button>} />
          : !page ? <Loading rows={5} />
          : <Table rows={rows} rowKey="id" minWidth={560} onRowClick={(r) => (r.kind === "folder" ? into(r.id) : setOpen(r.id))}
              empty={<Empty icon="folder" title={folderId ? "This folder is empty" : "No files yet"} sub={page.canUpload ? "Upload files or drop them here." : "Files shared with you appear here."}
                action={page.canUpload ? <Button icon="upload" onClick={() => pick.current?.click()}>Upload</Button> : undefined} />}
              columns={[
                { key: "n", label: "Name", render: (r) => <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><Icon name={r.kind === "folder" ? "folder" : ICON[r.ext] || "file-text"} size={18} /><span className="pf-two"><b>{r.name}</b><small>{r.kind === "folder" ? `${r.items} item${r.items === 1 ? "" : "s"}` : `${r.ext.toUpperCase()} · ${size(r.sizeBytes)}`}</small></span></span> },
                { key: "s", label: "Shared", render: (r) => (r.shared ? <Badge tone="done">Shared</Badge> : !r.mine ? <Badge tone="neutral">{r.by || "Team"}</Badge> : <span className="muted">Private</span>) },
                { key: "d", label: "Added", num: true, render: (r) => (r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-CA") : "") },
              ]} />}
      </section>
      <Drawer open={!!newFolder} onClose={() => setNewFolder(null)} title="New folder" sub={page?.path?.length ? `Inside ${page.path[page.path.length - 1].name}` : "At the top"}
        footer={newFolder && <><Button variant="ghost" onClick={() => setNewFolder(null)}>Cancel</Button><Button disabled={!newFolder.name.trim()} onClick={() => bizApi("POST", "/files/folders", { name: newFolder.name, parentId: folderId }).then((r) => { toast(r.message); setNewFolder(null); refresh(); }).catch((e) => toast(e.message))}>Make folder</Button></>}>
        {newFolder && <Field label="Folder name"><Input autoFocus value={newFolder.name} placeholder="Contracts" onChange={(e) => setNewFolder({ name: e.target.value })} /></Field>}
      </Drawer>
      <Drawer open={!!folderEdit} onClose={() => setFolderEdit(null)} title="Rename folder"
        footer={folderEdit && <><Button variant="ghost" onClick={() => setFolderEdit(null)}>Cancel</Button><Button disabled={!folderEdit.name.trim()} onClick={() => bizApi("PATCH", `/files/folders/${page.here.id}`, { name: folderEdit.name }).then((r) => { toast(r.message); setFolderEdit(null); refresh(); }).catch((e) => toast(e.message))}>Save</Button></>}>
        {folderEdit && <Field label="Folder name"><Input autoFocus value={folderEdit.name} onChange={(e) => setFolderEdit({ name: e.target.value })} /></Field>}
      </Drawer>
      <Drawer open={!!folderShare} onClose={() => setFolderShare(null)} title="Share folder" sub={`${page?.here?.name || ""}: everything inside is shared too.`}
        footer={folderShare && <><Button variant="ghost" onClick={() => setFolderShare(null)}>Cancel</Button><Button onClick={() => bizApi("PUT", "/files/share", { targetType: "folder", targetId: page.here.id, everyone: folderShare.everyone, userIds: folderShare.userIds }).then((r) => { toast(r.message); setFolderShare(null); refresh(); }).catch((e) => toast(e.message))}>Save sharing</Button></>}>
        {folderShare && <SharePeople value={folderShare} onChange={setFolderShare} />}
      </Drawer>
      <Confirm open={folderDel} onClose={() => setFolderDel(false)} danger title="Delete this folder?" confirmLabel="Delete folder"
        onConfirm={() => bizApi("DELETE", `/files/folders/${page.here.id}`).then((r) => { toast(r.message); setFolderDel(false); const up = page.path.length > 1 ? page.path[page.path.length - 2].id : null; setFolderId(up); refresh(); }).catch((e) => { toast(e.message); setFolderDel(false); })}>
        Everything inside {page?.here?.name} is deleted too, and the space comes back. This can't be undone.
      </Confirm>
      <ItemDrawer id={open} page={page} onClose={() => setOpen(null)} onChange={refresh} />
    </>
  );
}

/** One file: preview, download, rename, move, share, delete. */
function ItemDrawer({ id, page, onClose, onChange }) {
  const toast = useToast();
  const file = page?.files.find((f) => f.id === id) || null;
  const [url, setUrl] = useState(null);
  const [form, setForm] = useState(null);       // rename / move
  const [share, setShare] = useState(null);
  const [del, setDel] = useState(false);
  useEffect(() => {
    setUrl(null);
    if (!file?.previewable) return undefined;
    let gone = false, made = null;
    bizApi("GET", `/files/${file.id}/file`).then((blob) => { if (!gone) { made = URL.createObjectURL(blob); setUrl(made); } }).catch(() => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [file?.id]);
  const download = async () => {
    try { const blob = await bizApi("GET", `/files/${file.id}/file?download=1`); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } catch (e) { toast(e.message); }
  };
  const done = (r) => { if (r?.message) toast(r.message); onChange(); };
  return (
    <>
      <Drawer open={!!file} onClose={onClose} title={file?.name || ""} sub={file ? `${file.ext.toUpperCase()} · ${size(file.sizeBytes)}${file.by ? ` · ${file.by}` : ""}` : ""}
        footer={file && <>
          {file.canChange && <Button variant="ghost" icon="trash-2" onClick={() => setDel(true)}>Delete</Button>}
          {file.canChange && <Button variant="outline" icon="share-2" onClick={() => bizApi("GET", `/files/share?targetType=file&targetId=${file.id}`).then((r) => bizApi("GET", "/files/people").then((p) => setShare({ ...r.data, people: p.data }))).catch((e) => toast(e.message))}>Share</Button>}
          <Button icon="download" onClick={download}>Download</Button>
        </>}>
        {file && <div className="pf-stack">
          {file.previewable ? (!url ? <Loading rows={4} /> : file.ext === "pdf" ? <iframe title={file.name} src={url} style={{ width: "100%", height: 460, border: "1px solid var(--line)", borderRadius: 8 }} /> : <img src={url} alt={file.name} style={{ maxWidth: "100%", borderRadius: 8 }} />)
            : <Empty icon="file-text" title="No preview for this kind of file" sub="Download it to open it." />}
          {file.canChange && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="outline" icon="pencil" onClick={() => setForm({ mode: "rename", name: file.name.replace(/\.[^.]+$/, "") })}>Rename</Button>
            <Button size="sm" variant="outline" icon="folder" onClick={() => bizApi("GET", "/files/folders").then((r) => setForm({ mode: "move", folders: r.data, to: "" })).catch((e) => toast(e.message))}>Move to…</Button>
          </div>}
          {file.shared && <Badge tone="done">Shared with others</Badge>}
        </div>}
      </Drawer>
      <Drawer open={!!form} onClose={() => setForm(null)} title={form?.mode === "move" ? "Move to" : "Rename file"}
        footer={form && <><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
          <Button onClick={() => bizApi("PATCH", `/files/${file.id}`, form.mode === "move" ? { folderId: form.to || null } : { name: form.name }).then((r) => { setForm(null); done(r); if (form.mode === "move") onClose(); }).catch((e) => toast(e.message))}>Save</Button></>}>
        {form?.mode === "rename" && <Field label="Name" hint={`It keeps .${file?.ext}.`}><Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>}
        {form?.mode === "move" && <Field label="Folder"><Select value={form.to} onChange={(v) => setForm({ ...form, to: v })} options={[{ id: "", label: "All files (the top)" }, ...form.folders.map((f) => ({ id: f.id, label: f.path }))]} /></Field>}
      </Drawer>
      <Drawer open={!!share} onClose={() => setShare(null)} title="Share" sub={file?.name}
        footer={share && <><Button variant="ghost" onClick={() => setShare(null)}>Cancel</Button>
          <Button onClick={() => bizApi("PUT", "/files/share", { targetType: "file", targetId: file.id, everyone: share.everyone, userIds: share.userIds }).then((r) => { setShare(null); done(r); }).catch((e) => toast(e.message))}>Save sharing</Button></>}>
        {share && <SharePeople value={share} onChange={setShare} />}
      </Drawer>
      <Confirm open={del} onClose={() => setDel(false)} danger title="Delete this file?" confirmLabel="Delete" onConfirm={() => bizApi("DELETE", `/files/${file.id}`).then((r) => { setDel(false); onClose(); done(r); }).catch((e) => toast(e.message))}>
        {file?.name} is deleted for everyone it is shared with, and the space comes back. This can't be undone.
      </Confirm>
    </>
  );
}

function SharePeople({ value, onChange }) {
  const toggle = (id) => onChange({ ...value, userIds: value.userIds.includes(id) ? value.userIds.filter((x) => x !== id) : [...value.userIds, id] });
  return (
    <div className="pf-stack">
      <ToggleRow title="Everyone in your business" sub="Everyone who works here can open it (they can't change it)." checked={value.everyone} onChange={(v) => onChange({ ...value, everyone: v })} />
      {!value.everyone && (
        <div className="pf-stack" style={{ gap: 4 }}>
          <b>Or choose people</b>
          {value.people.length === 0 && <p className="small muted" style={{ margin: 0 }}>You are the only person here. Invite your team first (People → Team).</p>}
          {value.people.map((p) => (
            <label key={p.userId} className="check pf-check"><input type="checkbox" checked={value.userIds.includes(p.userId)} onChange={() => toggle(p.userId)} /><span>{p.name}</span></label>
          ))}
        </div>
      )}
    </div>
  );
}
