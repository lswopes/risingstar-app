import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { api, ApiError, type Me, type Meta, type Profile } from './api';
import { Badge, Icon, go, useHashRoute } from './ui';
import { initials } from './lib/format';
import { AuthScreen } from './screens/Auth';
import { HomeScreen } from './screens/Home';
import { RecordScreen } from './screens/Record';
import { AddScreen } from './screens/Add';
import { ShareScreen } from './screens/Share';
import { ActivityScreen } from './screens/Activity';
import { PeopleScreen } from './screens/People';
import { CardScreen } from './screens/Card';
import { InboxScreen } from './screens/Inbox';
import { ThreadScreen } from './screens/Thread';
import { FormScreen } from './screens/Form';
import { NoteScreen } from './screens/Note';

export interface Ctx {
  me: Me; meta: Meta; profileId: string; profile: Profile; setProfileId: (id: string) => void;
  reloadMe: () => Promise<void>; toast: (msg: string) => void;
}

const TABS = [
  { route: 'home', label: 'Home', icon: 'home' },
  { route: 'record', label: 'Record', icon: 'record' },
  { route: 'share', label: 'Share', icon: 'share' },
  { route: 'inbox', label: 'Inbox', icon: 'inbox' },
  { route: 'activity', label: 'Activity', icon: 'activity' }
];
const TAB_OF: Record<string, string> = { add: 'record', card: 'share' };
const TITLES: Record<string, string> = {
  home: 'RisingStar', record: 'Record', add: 'Add information', share: 'Share', activity: 'Activity',
  people: 'People', card: 'Wallet card', inbox: 'Inbox'
};

export function App() {
  const { screen: route, params } = useHashRoute();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [profileId, setProfileIdState] = useState<string>(() => { try { return localStorage.getItem('rs-profile') || ''; } catch { return ''; } });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const reloadMe = useCallback(async () => {
    try { setMe(await api.get<Me>('/api/me')); } catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); else throw e; }
  }, []);
  useEffect(() => { reloadMe(); api.get<Meta>('/api/meta').then(setMeta); }, [reloadMe]);
  // Refresh badges now and then so new messages and forms show up without a reload.
  useEffect(() => { if (!me) return; const t = setInterval(reloadMe, 20000); return () => clearInterval(t); }, [!!me, reloadMe]);

  const setProfileId = (id: string) => { setProfileIdState(id); try { localStorage.setItem('rs-profile', id); } catch { /* storage unavailable */ } };
  const toast = useCallback((msg: string) => { setToastMsg(msg); setTimeout(() => setToastMsg(null), 3200); }, []);

  if (me === undefined || !meta) return <div className="auth"><p className="muted">Loading…</p></div>;
  if (me === null) return <AuthScreen onDone={async () => { await reloadMe(); go('home'); }} />;

  const pid = me.profiles.some((p) => p.id === profileId) ? profileId : me.profiles[0].id;
  const profile = me.profiles.find((p) => p.id === pid)!;
  const ctx: Ctx = { me, meta, profileId: pid, profile, setProfileId, reloadMe, toast };
  const inboxCount = profile.badges.unreadMessages + profile.badges.formsToSign + profile.badges.updatesToReview;
  const othersCount = me.profiles.filter((p) => p.id !== pid).reduce((n, p) => n + p.badges.unreadMessages + p.badges.formsToSign + p.badges.updatesToReview, 0) + me.pendingConnections;

  const signOut = async () => { await api.post('/api/auth/logout'); setMe(null); };
  const screens: Record<string, () => ReactElement> = {
    home: () => <HomeScreen ctx={ctx} />,
    record: () => params[0] === 'note' && params[1] ? <NoteScreen ctx={ctx} noteId={params[1]} /> : <RecordScreen ctx={ctx} />,
    add: () => <AddScreen ctx={ctx} />,
    share: () => <ShareScreen ctx={ctx} />,
    activity: () => <ActivityScreen ctx={ctx} />,
    people: () => <PeopleScreen ctx={ctx} onSignOut={signOut} />,
    profiles: () => <PeopleScreen ctx={ctx} onSignOut={signOut} />,
    card: () => <CardScreen ctx={ctx} />,
    inbox: () =>
      params[0] === 'thread' && params[1] ? <ThreadScreen ctx={ctx} clinicId={params[1]} /> :
      params[0] === 'form' && params[1] ? <FormScreen ctx={ctx} formId={params[1]} /> :
      <InboxScreen ctx={ctx} />
  };
  const current = screens[route] ? (route === 'profiles' ? 'people' : route) : 'home';
  const tab = TAB_OF[current] ?? current;

  return (
    <div className="shell">
      <header className="topbar">
        <h1>{TITLES[current]}</h1>
        <a className="who" href="#/people" aria-label={`Viewing ${profile.givenName}'s record. Switch person or manage people`}>
          <span className="avatar">{initials(profile.givenName, profile.familyName)}</span>
          {profile.givenName}
          <Badge n={othersCount} label="waiting for other people or requests" />
        </a>
      </header>
      <main className="main" key={current + params.join('/') + pid}>{screens[current]()}</main>
      <footer className="tabbar">
        <nav aria-label="Main">
          {TABS.map((t) => (
            <a key={t.route} href={`#/${t.route}`} aria-current={tab === t.route ? 'page' : undefined}>
              <Icon name={t.icon} />{t.label}
              {t.route === 'inbox' && <Badge n={inboxCount} label="items waiting" />}
            </a>
          ))}
        </nav>
      </footer>
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}
