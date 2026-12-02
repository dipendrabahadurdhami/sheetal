// The website's pages and routes, inside the shared header, footer and tab bar.
// How it works: one route per page; /business and /admin are separate apps, so links there do a full page load.
// A business's online form (/f/:slug) and the agreement signing page (/sign/:token) open on their own, without the
// site header and footer. The main site sits inside SiteGate (Google tags and the maintenance page).

import { config as platformConfig } from "@sheetal/shared/core/config";
platformConfig.embedPublic = true;
// /admin and /business are separate apps: links there do a full page load
platformConfig.owns = (p) => !/^\/(admin|business)(\/|$)/.test(p);
import { lazy, Suspense, useEffect } from "react";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import { Header, Footer, TabBar, SourceBadge, WhatsAppButton } from "./components/Layout";
import { AuthModal } from "./components/AuthModal";
import { Onboarding } from "./components/Onboarding";
import { SiteGate } from "./components/SiteGate";
import { HomeEntry } from "./pages/PhoneHome";

// Every page is its own file, loaded when it is opened: the first visit downloads only what it shows.
const PlatformApp = lazy(() => import("./market/PlatformApp"));
const Home = lazy(() => import("./pages/Home"));
const Listings = lazy(() => import("./pages/Listings"));
const PropertyDetail = lazy(() => import("./pages/PropertyDetail"));
const ListingDetail = lazy(() => import("./pages/ListingDetail"));
const Partners = lazy(() => import("./pages/Partners"));
const AgencyProfile = lazy(() => import("./pages/AgencyProfile"));
const AppDetailPage = lazy(() => import("./pages/Apps").then((m) => ({ default: m.AppDetailPage })));
const AppsPage = lazy(() => import("./pages/Apps").then((m) => ({ default: m.AppsPage })));
const Profile = lazy(() => import("./pages/Profile"));
const Login = lazy(() => import("./pages/Login"));
const PostProperty = lazy(() => import("./pages/PostProperty"));
const Blog = lazy(() => import("./pages/Blog").then((m) => ({ default: m.Blog })));
const BlogPost = lazy(() => import("./pages/Blog").then((m) => ({ default: m.BlogPost })));
const Careers = lazy(() => import("./pages/Careers").then((m) => ({ default: m.Careers })));
const JobDetail = lazy(() => import("./pages/Careers").then((m) => ({ default: m.JobDetail })));
const Technology = lazy(() => import("./pages/Technology").then((m) => ({ default: m.Technology })));
const SoftwareList = lazy(() => import("./pages/SoftwarePage").then((m) => ({ default: m.SoftwareList })));
const SoftwarePage = lazy(() => import("./pages/SoftwarePage").then((m) => ({ default: m.SoftwarePage })));
const GetApp = lazy(() => import("./pages/GetApp").then((m) => ({ default: m.GetApp })));
const Services = lazy(() => import("./pages/Services"));
const HomeLoan = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.HomeLoan })));
const LegalHelp = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.LegalHelp })));
const LegalService = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.LegalService })));
const PropertyManagement = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.PropertyManagement })));
const ManagementService = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.ManagementService })));
const PayRent = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.PayRent })));
const Valuation = lazy(() => import("./pages/ServicePages").then((m) => ({ default: m.Valuation })));
const RatesTrends = lazy(() => import("./pages/RatesTrends"));
const Project = lazy(() => import("./pages/InvestHub").then((m) => ({ default: m.Project })));
const Contact = lazy(() => import("./pages/Contact"));
const Brand = lazy(() => import("./pages/Brand"));
const Gallery = lazy(() => import("./pages/InvestHub").then((m) => ({ default: m.Gallery })));
const MapSearch = lazy(() => import("./pages/MapSearch"));
const Catalog = lazy(() => import("./pages/Catalog"));
const VerifyEmail = lazy(() => import("./pages/Account").then((m) => ({ default: m.VerifyEmail })));
const ResetPassword = lazy(() => import("./pages/Account").then((m) => ({ default: m.ResetPassword })));
const GoogleReturn = lazy(() => import("./pages/Account").then((m) => ({ default: m.GoogleReturn })));
const Tools = lazy(() => import("./pages/Tools"));
const About = lazy(() => import("./pages/About"));
const Requirement = lazy(() => import("./pages/Requirement").then((m) => ({ default: m.Requirement })));
const Demands = lazy(() => import("./pages/Requirement").then((m) => ({ default: m.Demands })));
const DemandDetail = lazy(() => import("./pages/Requirement").then((m) => ({ default: m.DemandDetail })));
const Legal = lazy(() => import("./pages/Static").then((m) => ({ default: m.Legal })));
const NotFound = lazy(() => import("./pages/Static").then((m) => ({ default: m.NotFound })));
const PublicForm = lazy(() => import("./pages/PublicForm"));
const SignAgreement = lazy(() => import("./pages/SignAgreement"));
// While a page's code arrives: a quiet skeleton of rows, so the screen never looks switched off.
const Wait = () => (
  <div className="container" style={{ minHeight: "60vh", paddingTop: 16 }} aria-busy="true">
    <div className="sk" style={{ height: 48, marginBottom: 14 }} />
    {Array.from({ length: 6 }, (_, i) => <div key={i} className="sk" style={{ height: 92, marginBottom: 10, borderRadius: 14 }} />)}
  </div>
);

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    // A soft fade-in of the new page (no remount: the class is re-applied to <main>); off for people who ask for less motion.
    const m = document.querySelector("body main");
    if (m) { m.classList.remove("page-in"); void m.offsetWidth; m.classList.add("page-in"); }
  }, [pathname]);
  return null;
}
// Phones: the top bar and the tab bar slide away while you scroll down and come back the moment you scroll up (CSS does the sliding).
function ScrollDir() {
  useEffect(() => {
    let last = window.scrollY;
    const root = document.documentElement;
    const on = () => {
      if (root.classList.contains("pa-lock")) return;
      const y = window.scrollY, d = y - last;
      if (Math.abs(d) > 8) { root.dataset.scroll = d > 0 && y > 96 ? "down" : "up"; last = y; }
      if (y <= 16 || window.innerHeight + y >= root.scrollHeight - 8) root.dataset.scroll = "up"; // at the very top or bottom the bars are shown
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return null;
}
const To = ({ to }) => <Navigate to={to} replace />;
const InvestDetail = () => <Navigate to="/investment" replace />;

// Old URLs from the current site keep working.
const LEGACY = [
  ["/homeLone", "/services/home-loan"], ["/homeLone/applyOnline", "/services/home-loan/apply"], ["/payRentOnline", "/services/pay-rent"],
  ["/LegalHelp", "/services/legal-help"], ["/rateandtrend", "/rates-and-trends"], ["/investment/export", "/investment/explore"],
  ["/investment/viewallproduct", "/investment"], ["/galery", "/gallery"], ["/propertyDemand", "/property-demand"], ["/requirementForm", "/requirement"],
  ["/productSearch", "/search"], ["/About", "/about"], ["/ShetalLeadExtractor", "/business/inbox?extract=1"], ["/lead-extractor", "/business/inbox?extract=1"], ["/my-profile/messages", "/my-profile?tab=messages"],
  ["/tools/unit-converter", "/tools/units"], ["/tools/emi-calculator", "/tools/emi"], ["/tools/roi-calculator", "/tools/roi"],
  ["/tools/land-estimator", "/tools/land-price"],
];

// agency workspaces open the agency profile (one profile layout for every agency)
const AGENCY_OF_TENANT = { t3: 1, t7: 2, t11: 3 };
// A real business (its id from the server) opens its live profile with all its listings; the old sample businesses keep the sample page.
function SiteOrAgency() {
  const { tid } = useParams();
  if (AGENCY_OF_TENANT[tid]) return <Navigate to={`/agency/${AGENCY_OF_TENANT[tid]}`} replace />;
  if (/^c[a-z0-9]{20,}$/.test(tid || "")) return <Navigate to={`/agency/${tid}`} replace />;
  return <PlatformApp />;
}

// old /agent/:id links keep working
function OldAgencyLink() { const { id } = useParams(); return <Navigate to={`/agency/${id}`} replace />; }

export default function App() {
  const { pathname } = useLocation();
  const bare = pathname === "/map";
  if (/^\/(admin|business)(\/|$)/.test(pathname)) return <Suspense fallback={<Wait />}><PlatformApp /></Suspense>;
  if (/^\/f\/[^/]+\/?$/.test(pathname)) return <Suspense fallback={<Wait />}><Routes><Route path="/f/:slug" element={<PublicForm />} /></Routes></Suspense>;
  if (/^\/sign\/[^/]+\/?$/.test(pathname)) return <Suspense fallback={<Wait />}><Routes><Route path="/sign/:token" element={<SignAgreement />} /></Routes></Suspense>;
  return (
    <SiteGate>
      <ScrollTop />
      <ScrollDir />
      <Header />
      <main>
        <Suspense fallback={<Wait />}>
        <Routes>
          <Route path="/" element={<HomeEntry Desktop={Home} />} />
          <Route path="/sale" element={<Listings purpose="sale" />} />
          <Route path="/rent" element={<Listings purpose="rent" />} />
          <Route path="/investment" element={<Catalog kind="invest" />} />
          <Route path="/investment/explore" element={<Catalog kind="invest" />} />
          <Route path="/investDetail/:id" element={<InvestDetail />} />
          <Route path="/search" element={<Listings purpose="search" />} />
          <Route path="/properties" element={<Listings purpose="search" />} />
          <Route path="/map" element={<MapSearch />} />
          <Route path="/property/:id" element={<PropertyDetail />} />
          <Route path="/listing/:id" element={<ListingDetail />} />
          <Route path="/featured" element={<Project />} />
          <Route path="/project" element={<Catalog kind="project" />} />
          <Route path="/gallery" element={<Gallery />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/brands/:slug" element={<Brand />} />
          <Route path="/agencies" element={<Navigate to="/partners?type=agency" replace />} />
          <Route path="/agents" element={<Navigate to="/partners?type=agency" replace />} />
          {/* Phase 3 (P3-FE-5): the app catalog. /plans stays until the move to apps is signed off. */}
          <Route path="/apps" element={<AppsPage />} />
          <Route path="/apps/:id" element={<AppDetailPage />} />
          {/* Prices are the Starter / Business / Pro packs on the Sheetal Technologies page (owner, 30 Nov 2026); the old per-app table is retired. */}
          <Route path="/pricing" element={<Navigate to="/technology#plans" replace />} />
          {/* The Starter / Business / Pro plans page is retired (16 Nov): a business starts free and pays app by app, so the old links land on Pricing. */}
          <Route path="/plans" element={<Navigate to="/technology#plans" replace />} />
          <Route path="/become-agency" element={<Navigate to="/technology#plans" replace />} />
          <Route path="/become-agent" element={<Navigate to="/become-agency" replace />} />
          <Route path="/agency/:id" element={<AgencyProfile />} />
          <Route path="/agent/:id" element={<OldAgencyLink />} />
          <Route path="/my-profile" element={<Profile />} />
          <Route path="/login" element={<Login />} />
          <Route path="/post-property" element={<PostProperty />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog/category/:slug" element={<Blog />} />
          <Route path="/blog/:slug" element={<BlogPost />} />
          <Route path="/careers" element={<Careers />} />
          <Route path="/technology" element={<Technology />} />
          <Route path="/technology/software" element={<SoftwareList />} />
          <Route path="/technology/software/:id" element={<SoftwarePage />} />
          <Route path="/app" element={<GetApp />} />
          <Route path="/careers/:slug" element={<JobDetail />} />
          <Route path="/services" element={<Services />} />
          <Route path="/services/home-loan" element={<HomeLoan />} />
          <Route path="/services/home-loan/apply" element={<HomeLoan apply />} />
          <Route path="/services/legal-help/:slug" element={<LegalService />} />
          <Route path="/services/legal-help" element={<LegalHelp />} />
          <Route path="/services/management/:slug" element={<ManagementService />} />
          <Route path="/services/management" element={<PropertyManagement />} />
          <Route path="/services/pay-rent" element={<PayRent />} />
          <Route path="/services/valuation" element={<Valuation />} />
          <Route path="/rates-and-trends" element={<RatesTrends />} />
          <Route path="/tools/:tool" element={<Tools />} />
          <Route path="/about" element={<About />} />
          <Route path="/requirement" element={<Requirement />} />
          <Route path="/property-demand" element={<Demands />} />
          <Route path="/property-demand/:id" element={<DemandDetail />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/google-signin" element={<GoogleReturn />} />
          <Route path="/reset-password/:token" element={<ResetPassword />} />
          <Route path="/privacy-policy" element={<Legal kind="privacy" />} />
          <Route path="/privacy" element={<Navigate to="/privacy-policy" replace />} />
          <Route path="/terms-and-conditions" element={<Legal kind="terms" />} />
          <Route path="/data-deletion" element={<Legal kind="deletion" />} />
          {LEGACY.map(([from, to]) => <Route key={from} path={from} element={<To to={to} />} />)}
          <Route path="/stays" element={<Catalog kind="stay" />} />
          <Route path="/stays/:id" element={<PlatformApp />} />
          <Route path="/project/:id" element={<PlatformApp />} />
          <Route path="/investment/:id" element={<PlatformApp />} />
          <Route path="/partners" element={<Partners />} />
          <Route path="/partners/:id" element={<PlatformApp />} />
          <Route path="/site/:tid" element={<SiteOrAgency />} />
          <Route path="/site/*" element={<PlatformApp />} />
          <Route path="/book/:id" element={<PlatformApp />} />
          <Route path="/reserve/:id" element={<PlatformApp />} />
          <Route path="/invest/:id" element={<PlatformApp />} />
          <Route path="/account" element={<Navigate to="/my-profile?tab=orders" replace />} />
          <Route path="/saved" element={<Navigate to="/my-profile?tab=saved" replace />} />
          <Route path="/request" element={<PlatformApp />} />
          <Route path="/pay/:code" element={<PlatformApp />} />
          <Route path="/offers" element={<PlatformApp />} />
          <Route path="/offers/:slug" element={<PlatformApp />} />
          <Route path="/explore-map" element={<Navigate to="/map" replace />} />
          <Route path="/help/:topic" element={<PlatformApp />} />
          <Route path="/legal/:page" element={<PlatformApp />} />
          <Route path="*" element={<NotFound />} />
      </Routes>
        </Suspense>
      </main>
      {!bare && <Footer />}
      <TabBar />
      <SourceBadge />
      {!bare && <WhatsAppButton />}
      <AuthModal />
      <Onboarding />
    </SiteGate>
  );
}