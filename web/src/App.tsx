import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { api, ApiError, type Me, type Meta } from './api';
import { Icon, go, useHashRoute } from './ui';
import { initials } from './lib/format';
import { AuthScreen } from './screens/Auth';
import { HomeScreen } from './screens/Home';
import { RecordScreen } from './screens/Record';
import { AddScreen } from './screens/Add';
import { ShareScreen } from './screens/Share';
import { ActivityScreen } from './screens/Activity';
import { ProfilesScreen } from './screens/Profiles';
import { CardScreen } from './screens/Card';

export interface Ctx {
  me: Me; meta: Meta; profileId: string; setProfileId: (id: string) => void;
  reloadMe: () => Promise<void>; toast: (msg: string) => void;
}

const TABS = [
  { route: 'home', label: 'Home', icon: 'home' },
  { route: 'record', label: 'Record', icon: 'record' },
  { route: 'share', label: 'Share', icon: 'share' },
  { route: 'activity', label: 'Activity', icon: 'activity' }
];
const TITLES: Record<string, string> = { home: 'RisingStar', record: 'Your record', add: 'Add information', share: 'Share', activity: 'Activity', profiles: 'People', card: 'Wallet card' };

export function App() {
  const route = useHashRoute();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profileId, setProfileIdState] = useState<string>(() => { try { return localStorage.getItem('rs-profile') || ''; } catch { return ''; } });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const reloadMe = useCallback(async () => {
    try { setMe(await api.get<Me>('/api/me')); } catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); else throw e; }
  }, []);
  useEffect(() => { reloadMe(); api.get<Meta>('/api/meta').then(setMeta); }, [reloadMe]);

  const setProfileId = (id: string) => { setProfileIdState(id); try { localStorage.setItem('rs-profile', id); } catch { /* storage unavailable */ } };
  const toast = useCallback((msg: string) => { setToastMsg(msg); setTimeout(() => setToastMsg(null), 3200); }, []);

  if (me === undefined || !meta) return <div className="auth"><p className="muted">Loading…</p></div>;
  if (me === null) return <AuthScreen onDone={async () => { await reloadMe(); go('home'); }} />;

  const pid = me.profiles.some((p) => p.id === profileId) ? profileId : me.profiles[0].id;
  const profile = me.profiles.find((p) => p.id === pid)!;
  const ctx: Ctx = { me, meta, profileId: pid, setProfileId, reloadMe, toast };

  const screens: Record<string, ReactElement> = {
    home: <HomeScreen ctx={ctx} />,
    record: <RecordScreen ctx={ctx} />,
    add: <AddScreen ctx={ctx} />,
    share: <ShareScreen ctx={ctx} />,
    activity: <ActivityScreen ctx={ctx} />,
    profiles: <ProfilesScreen ctx={ctx} onSignOut={async () => { await api.post('/api/auth/logout'); setMe(null); }} />,
    card: <CardScreen ctx={ctx} />
  };
  const screen = screens[route] ?? screens.home;
  const current = screens[route] ? route : 'home';

  return (
    <div className="shell">
      <header className="topbar">
        <h1>{TITLES[current]}</h1>
        <a className="who" href="#/profiles" aria-label={`Viewing ${profile.givenName}. Switch person`}>
          <span className="avatar">{initials(profile.givenName, profile.familyName)}</span>
          {profile.givenName}
        </a>
      </header>
      <main className="main" key={current + pid}>{screen}</main>
      <footer className="tabbar">
        <nav aria-label="Main">
          {TABS.map((t) => (
            <a key={t.route} href={`#/${t.route}`} aria-current={current === t.route || (t.route === 'record' && current === 'add') ? 'page' : undefined}>
              <Icon name={t.icon} />{t.label}
            </a>
          ))}
        </nav>
      </footer>
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}
