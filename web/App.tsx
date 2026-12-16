import { useEffect, useState } from 'react';
import { api, type Me } from './api';
import { Icon } from './ui';
import { TimePage } from './Time';
import { ProjectsPage, ProjectPage } from './Projects';
import { QuotesPage } from './Quotes';
import { BillsPage } from './Bills';
import { SuppliersPage, SupplierPage } from './Suppliers';
import { TeamPage } from './Team';
import { HomePage } from './Home';

/** Tiny router: the address bar path picks the page. */
export function navigate(to: string) {
  if (location.pathname + location.search === to) return;
  history.pushState(null, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}
export function Link({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) {
  return <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); navigate(to); }}>{children}</a>;
}
function usePath() {
  const [p, setP] = useState(location.pathname);
  useEffect(() => { const f = () => setP(location.pathname); window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, []);
  return p;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [appName, setAppName] = useState('Greenhaven Studios');
  useEffect(() => { api<{ user: Me | null; appName: string }>('/api/me').then((r) => { setMe(r.user); setAppName(r.appName); }).catch(() => setMe(null)); }, []);
  if (me === undefined) return null;
  if (!me) return <SignIn appName={appName} />;
  return <Shell me={me} appName={appName} />;
}

function SignIn({ appName }: { appName: string }) {
  const err = new URLSearchParams(location.search).get('signin_error');
  return (
    <div className="signin">
      <div className="card">
        <img src="/favicon.svg" alt="" />
        <h1>{appName}</h1>
        <p className="muted" style={{ margin: 0 }}>Sign in with your Google account.</p>
        {err && <div className="error">{err}</div>}
        <a className="gbtn" href="/auth/google">
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
          Sign in with Google
        </a>
      </div>
    </div>
  );
}

const MENU: { path: string; label: string; icon: string; admin?: boolean }[] = [
  { path: '/home', label: 'Home', icon: 'home', admin: true },
  { path: '/time', label: 'Time', icon: 'clock' },
  { path: '/projects', label: 'Projects', icon: 'folder' },
  { path: '/quotes', label: 'Quotes', icon: 'quote', admin: true },
  { path: '/bills', label: 'Bills', icon: 'bill', admin: true },
  { path: '/suppliers', label: 'Suppliers', icon: 'truck', admin: true },
  { path: '/team', label: 'Team', icon: 'team', admin: true },
];

export const signOut = () => api('/auth/logout', { body: {} }).finally(() => { location.href = '/'; });

function Shell({ me, appName }: { me: Me; appName: string }) {
  const path = usePath();
  const admin = me.role === 'admin';
  const items = MENU.filter((m) => admin || !m.admin);
  const home = admin ? '/home' : '/time';
  useEffect(() => { if (path === '/' || (!admin && !items.some((m) => path.startsWith(m.path)))) history.replaceState(null, '', home); }, [path]); // eslint-disable-line
  const seg = path.split('/').filter(Boolean);
  const idNum = Number(seg[1]);
  let page: React.ReactNode;
  switch (seg[0]) {
    case 'time': page = <TimePage me={me} />; break;
    case 'projects': page = idNum ? <ProjectPage id={idNum} me={me} /> : <ProjectsPage me={me} />; break;
    case 'quotes': page = admin && <QuotesPage />; break;
    case 'bills': page = admin && <BillsPage />; break;
    case 'suppliers': page = admin && (idNum ? <SupplierPage id={idNum} /> : <SuppliersPage />); break;
    case 'team': page = admin && <TeamPage me={me} />; break;
    default: page = admin ? <HomePage /> : <TimePage me={me} />;
  }
  const current = '/' + (seg[0] ?? home.slice(1));
  return (
    <div className="shell">
      <aside className="menu">
        <div className="logo"><img src="/favicon.svg" alt="" /><div>{appName.split(' ')[0]}<small>{appName.split(' ').slice(1).join(' ') || 'Studios'}</small></div></div>
        <nav aria-label="Menu">
          {items.map((m) => (
            <Link key={m.path} to={m.path} className={`menu-item${current === m.path || (current === '/' && m.path === home) ? ' on' : ''}`}><Icon name={m.icon} /><span>{m.label}</span></Link>
          ))}
        </nav>
        <div className="menu-foot">
          <div className="who">{me.name ?? me.email}</div>
          <button className="link small" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="view">{page}</main>
    </div>
  );
}
