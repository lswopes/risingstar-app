import { useEffect, useState } from 'react';
import { api, type Share } from '../api';
import type { Ctx } from '../App';
import { ErrorBox } from '../ui';

const CARD_CATEGORIES = ['allergies', 'medications', 'conditions', 'insurance'];

export function CardScreen({ ctx }: { ctx: Ctx }) {
  const profile = ctx.me.profiles.find((p) => p.id === ctx.profileId)!;
  const [card, setCard] = useState<Share | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = () => api.get<{ shares: Share[] }>(`/api/profiles/${ctx.profileId}/shares`).then((r) => setCard(r.shares.find((s) => s.isCard && s.active) ?? null));
  useEffect(() => { load(); }, [ctx.profileId]);

  async function create() {
    setError(null);
    try {
      setCard(await api.post<Share>(`/api/profiles/${ctx.profileId}/shares`, { facility: 'Emergency wallet card', categories: CARD_CATEGORIES, hours: 24 * 365, isCard: true }));
    } catch (err: any) { setError(err.message); }
  }
  async function cancel() {
    if (!card) return;
    await api.post(`/api/shares/${card.id}/revoke`);
    ctx.toast('Wallet card cancelled. The printed QR no longer works.');
    load();
  }

  if (card === undefined) return <p className="muted">Loading…</p>;
  return (
    <>
      <p className="muted no-print">A printable card for your wallet. In an emergency, staff can scan it to see allergies, medications, conditions and insurance. It lasts one year, and you can cancel it at any time.</p>
      <ErrorBox error={error} />
      {card ? (
        <>
          <div className="wallet">
            <div className="qr">{card.qrPng && <img src={card.qrPng} alt="Wallet card QR code" />}</div>
            <div className="stack" style={{ gap: 4 }}>
              <p className="eyebrow">RisingStar emergency card</p>
              <strong style={{ fontSize: 18 }}>{profile.givenName} {profile.familyName}</strong>
              {profile.birthDate && <span className="small">Born {profile.birthDate}</span>}
              <span className="muted small">Scan for allergies, medications, conditions and insurance. Valid until {card.expiresAt.slice(0, 10)}.</span>
            </div>
          </div>
          <button className="btn btn-primary no-print" onClick={() => window.print()}>Print card</button>
          <button className="btn btn-danger no-print" onClick={cancel}>Cancel this card</button>
        </>
      ) : (
        <button className="btn btn-primary btn-big" onClick={create}>Create wallet card</button>
      )}
    </>
  );
}
