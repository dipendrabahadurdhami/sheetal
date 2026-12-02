// Landing page of one Sheetal Group brand: logo, name, short general bio, how to reach us, and the other brands.
// Same centred, balanced layout on phone and PC. Data: data/brands.js.

import { Link, useParams } from "react-router-dom";
import { Phone, MessageCircle, Mail, ChevronRight } from "lucide-react";
import { BRAND_DATA, brandLink } from "../data/brands";
import { useSEO } from "../utils/seo";

export default function Brand() {
  const { slug } = useParams();
  const b = BRAND_DATA.find((x) => x.slug === slug);
  useSEO(b ? `${b.name}: ${b.tag}` : "Sheetal Group brands", b ? `${b.name}, ${b.tag.toLowerCase()}. A brand of Sheetal Group, Nepal.` : undefined);
  if (!b) return <div className="container br-page"><h1 className="br-name">Brand not found</h1><p className="br-tag"><Link to="/about">See all Sheetal Group brands</Link></p></div>;
  return (
    <div className="container br-page">
      <span className="br-logo"><img src={b.img} alt={`${b.name} logo`} /></span>
      <span className="br-kicker">A brand of Sheetal Group</span>
      <h1 className="br-name">{b.name}</h1>
      <p className="br-tag">{b.tag}</p>
      <div className="br-card">
        {b.bio.map((t) => <p key={t}>{t}</p>)}
        <p>Our brands share one standard: clear dealing, honest numbers and long-term relationships.</p>
      </div>
      <div className="br-get">
        <h2>Get in touch</h2>
        <p className="br-tag">For details, prices or partnerships, contact the Sheetal team and we will connect you with {b.name}.</p>
        <div className="br-actions">
          <a className="btn btn-primary" href="tel:+9779801136817"><Phone size={16} />Call us</a>
          <a className="btn btn-outline" href={`https://wa.me/9779801136817?text=${encodeURIComponent(`Hello Sheetal, I would like to know about ${b.name}`)}`} target="_blank" rel="noreferrer"><MessageCircle size={16} />WhatsApp</a>
          <a className="btn btn-outline" href="mailto:info@sheetalproperty.com"><Mail size={16} />Email</a>
        </div>
      </div>
      <div className="br-more">
        <h2>Other Sheetal Group brands</h2>
        <div className="br-logos">
          {BRAND_DATA.filter((x) => x.slug !== b.slug).map((x) => <Link key={x.slug} to={brandLink(x)} className="br-tile" aria-label={x.name} title={x.name}><img src={x.img} alt="" loading="lazy" /></Link>)}
        </div>
        <Link to="/about" className="br-back">About Sheetal Group <ChevronRight size={16} /></Link>
      </div>
    </div>
  );
}
