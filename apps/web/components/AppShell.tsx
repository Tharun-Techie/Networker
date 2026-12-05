"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Building2,
  Database,
  FileText,
  FileUp,
  History,
  Landmark,
  MapPin,
  Table,
  LayoutDashboard,
  Menu,
  Network,
  Plus,
  Search,
  Settings,
  Users,
  Waypoints,
  X,
  type LucideIcon,
} from "lucide-react";
import GlobalSearch from "./GlobalSearch";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
}

const ITEMS: NavItem[] = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/", label: "Explore Graph", icon: Network, exact: true },
  { href: "/search", label: "Search", icon: Search },
  { href: "/people", label: "People", icon: Users },
  { href: "/organizations", label: "Organizations", icon: Building2 },
  { href: "/institutions", label: "Institutions", icon: Landmark },
  { href: "/relationships", label: "Relationships", icon: Waypoints },
  { href: "/matrix", label: "Matrix", icon: Table },
  { href: "/timeline", label: "Timeline", icon: History },
  { href: "/locations", label: "Locations", icon: MapPin },
  { href: "/data", label: "Data", icon: Database },
  { href: "/import", label: "Import Data", icon: FileUp },
  { href: "/sources", label: "Sources", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings },
];

const COLLAPSE_KEY = "networker.sidebar.collapsed";

/**
 * Shared application shell: compact collapsible sidebar, global search
 * topbar, workspace. Every page renders inside this — no per-page nav.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* private mode: stay expanded */
    }
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [path]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try {
        window.localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  const isActive = (item: NavItem) =>
    item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);

  return (
    <div className={`shell${collapsed ? " collapsed" : ""}`}>
      {mobileOpen && (
        <div className="side-overlay" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}
      <aside className={`sidebar${mobileOpen ? " open" : ""}`} aria-label="Primary">
        <div className="side-brand">
          <Link href="/overview" className="side-brand-link">
            <span className="nw-brand-mark">N</span>
            <span className="side-label">Networker</span>
          </Link>
          <button
            type="button"
            className="btn-sm btn-ghost side-collapse"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand" : "Collapse"}
          >
            <Menu size={15} />
          </button>
          <button
            type="button"
            className="btn-sm btn-ghost side-mobile-close"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X size={15} />
          </button>
        </div>
        <nav className="side-nav">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={isActive(item) ? "active" : ""}
                title={collapsed ? item.label : undefined}
                aria-current={isActive(item) ? "page" : undefined}
              >
                <Icon size={16} />
                <span className="side-label">{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="side-foot">
          <Link href="/add" className="side-add">
            <Plus size={16} />
            <span className="side-label">Add</span>
          </Link>
        </div>
      </aside>
      <div className="shell-main">
        <header className="topbar">
          <button
            type="button"
            className="btn-sm topbar-menu"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
          >
            <Menu size={15} />
          </button>
          <GlobalSearch />
        </header>
        <div className={path === "/" ? "workspace workspace-flush" : "workspace"}>{children}</div>
      </div>
    </div>
  );
}
