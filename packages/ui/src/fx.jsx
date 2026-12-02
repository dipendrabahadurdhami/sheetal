// Rows, tiles and meters used by the list pages of Payroll, Staff documents, Files and Posting rules (the "Areas" look).
// Where it fits: imported as "@sheetal/ui/fx" next to the shared primitives; styles are in fx.css (own .fx-* classes, no change to the shared page look).
// How it works: FxList holds FxRow lines (a picture or icon, a title with a small line under it, and the figure or badge on the right). A row is a button when it has onClick.
// On a phone a row keeps its picture and text on top and moves the figure under them, so nothing is cut off or scrolls sideways. FxMeter shows "used of limit" with a bar.
// Rules: only the theme's own colours (the logo's red, slate, silver); no text of its own; every control keeps a visible name for screen readers.

import React from "react";
import { Icon } from "@sheetal/shared/core/icons";
import { Avatar } from "./primitives.jsx";
import "./fx.css";

export const FxList = ({ children, ...p }) => <div className="fx-list" {...p}>{children}</div>;

/** The round picture at the left of a row: an icon in a soft tile, or a person's initials. */
export function FxLead({ icon, name, plain, size = 20 }) {
  if (name) return <Avatar name={name} size={40} />;
  return <span className={`fx-lead${plain ? " is-plain" : ""}`} aria-hidden="true"><Icon name={icon || "file-text"} size={size} /></span>;
}

export function FxRow({ icon, name, plain, title, sub, aside, onClick, alert, children, label }) {
  const body = (
    <>
      <FxLead icon={icon} name={name} plain={plain} />
      <span className="fx-main"><span className="fx-title">{title}</span>{sub && <span className="fx-sub">{sub}</span>}</span>
      {(aside != null || onClick) && <span className="fx-aside">{aside}{onClick && <Icon name="chevron-right" size={16} className="fx-go" />}</span>}
      {children}
    </>
  );
  const cls = `fx-row${alert ? " is-alert" : ""}`;
  return onClick ? <button type="button" className={cls} onClick={onClick} aria-label={label}>{body}</button> : <div className={cls}>{body}</div>;
}

/** A small heading above a group of rows. */
export const FxLabel = ({ children, right }) => <div className="fx-label"><span>{children}</span>{right && <b>{right}</b>}</div>;

/** A pressable tile (a folder). */
export function FxTile({ icon, title, sub, aside, onClick }) {
  return (
    <button type="button" className="fx-tile" onClick={onClick}>
      <FxLead icon={icon} />
      <span className="fx-main"><span className="fx-title">{title}</span>{sub && <span className="fx-sub">{sub}</span>}</span>
      {aside}
    </button>
  );
}

/** "Used of limit" with a bar. `pct` 0 to 100; at 100 the bar turns to the danger colour. */
export function FxMeter({ icon = "archive", big, of, label, note, pct, right }) {
  const p = Math.max(0, Math.min(100, pct || 0));
  return (
    <div className="fx-meter">
      <div className="fx-meter-top">
        <FxLead icon={icon} />
        <span className="fx-main"><span className="fx-sub">{label}</span><span className="fx-meter-big">{big}{of && <small> {of}</small>}</span></span>
        {right && <span className="fx-aside">{right}</span>}
      </div>
      <div className={`fx-bar${p >= 100 ? " is-full" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label={label}><i style={{ width: `${p}%` }} /></div>
      {note && <p className="fx-fine">{note}</p>}
    </div>
  );
}

/** A line of a payslip or summary: a label and a figure. */
export const FxLine = ({ label, value, total }) => <div className={`fx-line${total ? " is-total" : ""}`}><span>{label}</span><span>{value}</span></div>;
