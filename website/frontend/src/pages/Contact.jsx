// Contact page: every way to reach Sheetal as big, tappable rows with a fitting icon (call, WhatsApp, email, visit, social).
// Built like an app screen: a short title, rows with a round icon, a label, the value and an arrow.

import { Link } from "react-router-dom";
import { Phone, MessageCircle, Mail, MapPin, Facebook, Instagram, ChevronRight, ClipboardList, Clock } from "lucide-react";
import { useSEO } from "../utils/seo";

const ROWS = [
  [Phone, "Call us", "+977 980-1136817", "tel:+9779801136817"],
  [Phone, "Call us (second line)", "+977 980-1000434", "tel:+9779801000434"],
  [MessageCircle, "WhatsApp", "Chat with us now", "https://wa.me/9779801136817?text=Hello%20Sheetal%20Property", true],
  [Mail, "Email", "info@sheetalproperty.com", "mailto:info@sheetalproperty.com"],
  [MapPin, "Visit our office", "Maharajgunj, Kathmandu", "https://www.google.com/maps/place/Sheetal+Real+Estate/@27.7441799,85.3412356,17z", true],
  [Facebook, "Facebook", "facebook.com/shetalestate", "https://www.facebook.com/shetalestate", true],
  [Instagram, "Instagram", "@shetal_realestate", "https://www.instagram.com/shetal_realestate/", true],
];

export default function Contact() {
  useSEO("Contact us", "Call, WhatsApp, email or visit Sheetal Property in Maharajgunj, Kathmandu.");
  return (
    <div className="container ct-page">
      <h1 className="ct-title">Contact us</h1>
      <p className="ct-sub">We answer calls and messages every day. Pick the way that is easiest for you.</p>
      <div className="ct-list">
        {ROWS.map(([Icon, label, value, href, ext]) => (
          <a key={label} href={href} className="ct-row" {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
            <span className="ct-ico"><Icon size={20} /></span>
            <span className="ct-t"><b>{label}</b><small>{value}</small></span>
            <ChevronRight size={18} className="ct-go" />
          </a>
        ))}
      </div>
      <div className="ct-note"><Clock size={16} /><span>Office hours: Sunday to Friday, 10 am to 6 pm</span></div>
      <Link to="/requirement" className="ct-row ct-alt">
        <span className="ct-ico"><ClipboardList size={20} /></span>
        <span className="ct-t"><b>Tell us what you need</b><small>Post a requirement and we will find it</small></span>
        <ChevronRight size={18} className="ct-go" />
      </Link>
    </div>
  );
}
