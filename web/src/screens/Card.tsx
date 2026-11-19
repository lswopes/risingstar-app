import { useEffect, useState } from 'react';
import { api, type Share } from '../api';
import type { Ctx } from '../App';
import { ErrorBox } from '../ui';
import { canEdit } from '../lib/format';

const CARD_CATEGORIES = ['allergies', 'medications', 'conditions', 'insurance'];

const WalletGlyph = () => (
  <svg viewBox="0 0 26 20" aria-hidden="true">
    <rect x="1" y="1" width="24" height="18" rx="3.5" fill="#fff" />
    <rect x="1" y="3" width="24" height="5" rx="1.5" fill="#3ba3f0" /><rect x="1" y="6" width="24" height="5" rx="1.5" fill="#f9b42d" />
    <rect x="1" y="9" width="24" height="5" rx="1.5" fill="#ee4e46" /><path d="M1 12h8a4 4 0 0 0 8 0h8v5a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" fill="#d9d9d9" />
  </svg>
);

export function CardScreen({ ctx }: { ctx: Ctx }) {
  const { profile, meta } = ctx;
  const [card, setCard] = useState<Share | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [walletNote, setWalletNote] = useState<string | null>(null);
  const edit = canEdit(profile.access);

  const load = () => api.get<{ shares: Share[] }>(`/api/profiles/${ctx.profileId}/shares`).then((r) => setCard(r.shares.find((s) => s.isCard && s.active) ?? null));
  useEffect(() => { load(); }, [ctx.profileId]);

  async function create() {
    setError(null);
    try {
      setCard(await api.post<Share>(`/api/profiles/${ctx.profileId}/shares`, { categories: CARD_CATEGORIES, isCard: true }));
    } catch (err: any) { setError(err.message); }
  }
  async function cancel() {
    if (!card) return;
    await api.post(`/api/shares/${card.id}/revoke`);
    ctx.toast('Wallet card cancelled. The printed card and Wallet pass no longer work.');
    load();
  }
  async function addToWallet() {
    if (!card) return;
    if (meta.walletEnabled) { location.href = `/api/shares/${card.id}/pkpass`; return; }
    // Ask the server anyway so the message comes from one place.
    try { await api.get(`/api/shares/${card.id}/pkpass`); } catch (err: any) { setWalletNote(err.message); }
  }

  if (card === undefined) return <p className="muted">Loading…</p>;
  return (
    <>
      <p className="muted no-print">A card for {profile.relationship === 'self' && profile.access === 'owner' ? 'your' : `${profile.givenName}'s`} wallet or phone. In an emergency, staff can scan it to see allergies, medications, conditions and insurance. It lasts one year, and you can cancel it at any time.</p>
      <ErrorBox error={error} />
      {card ? (
        <>
          <div className="wallet">
            <div className="qr">{card.qrPng && <img src={card.qrPng} alt="Wallet card QR code" />}</div>
            <div className="stack" style={{ gap: 4 }}>
              <p className="eyebrow">RisingStar emergency card</p>
              <strong style={{ fontSize: 18 }}>{profile.givenName} {profile.familyName}</strong>
              {profile.birthDate && <span className="small">Born {profile.birthDate}</span>}
              <span className="muted small">Scan for allergies, medications, conditions and insurance. Valid until {card.expiresAt?.slice(0, 10)}.</span>
            </div>
          </div>
          <div className="stack no-print">
            <button className="wallet-btn" onClick={addToWallet}><WalletGlyph />Add to Apple Wallet</button>
            {walletNote && <div className="notice-muted" role="status">{walletNote}</div>}
            <button className="btn btn-primary" onClick={() => window.print()}>Print card</button>
            {edit && <button className="btn btn-danger" onClick={cancel}>Cancel this card</button>}
          </div>
        </>
      ) : edit ? (
        <button className="btn btn-primary btn-big" onClick={create}>Create wallet card</button>
      ) : (
        <div className="notice-muted">No wallet card yet. Someone with full access can create one.</div>
      )}
    </>
  );
}
