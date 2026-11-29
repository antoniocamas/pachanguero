import { useState } from 'react';
import {
  canReplace,
  canReplaceWithGuest,
  replacementChoices,
} from '../lib/replacePlayer';
import { ResolveDialog } from './ResolveDialog';

type Named = { id: number; name: string };

/**
 * Changes who a player of this game really is: everything the game recorded for one player
 * (list, points, debts, payments) becomes another player's. Other games are not touched.
 */
export function ReplacePlayerDialog({
  open,
  gameLabel,
  inGame,
  everyone,
  busy,
  onReplace,
  onClose,
}: {
  open: boolean;
  gameLabel: string;
  /** The players the game has. */
  inGame: readonly Named[];
  everyone: readonly Named[];
  busy: boolean;
  /** Resolves true when the server accepted it. */
  onReplace: (
    fromId: number,
    to: number | { name: string; hostId: number }
  ) => Promise<boolean>;
  onClose: () => void;
}) {
  const [from, setFrom] = useState<number | ''>('');
  const [to, setTo] = useState<number | ''>('');
  // The usual case: the real player is somebody's guest, not in the database yet.
  const [isNew, setIsNew] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [host, setHost] = useState<number | ''>('');
  const nameOf = (id: number) => everyone.find(p => p.id === id)?.name ?? '';

  return (
    <ResolveDialog open={open} title="Cambiar un jugador" onClose={onClose}>
      <p className="muted">
        Todo lo de este partido ({gameLabel}) que figura a nombre de uno pasa al
        otro: lista, puntos y deudas. Los pagos hechos por o para el jugador
        sustituido se deshacen (vuelven a ser deuda, y un Bizum queda
        pendiente). Los demás partidos no cambian. Si ya hay convocatoria,
        créala de nuevo después para recalcular las plazas. Si ya hay
        convocatoria, créala de nuevo después para recalcular las plazas.
      </p>
      <div className="actions">
        <select
          aria-label="Jugador mal identificado"
          value={from}
          onChange={e => setFrom(e.target.value ? Number(e.target.value) : '')}
        >
          <option value="">Figura como…</option>
          {inGame.map(p => (
            <option key={p.id} value={p.id}>
              {nameOf(p.id) || p.name}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={isNew}
            onChange={e => setIsNew(e.target.checked)}
          />{' '}
          Es un invitado nuevo
        </label>
        {isNew ? (
          <>
            <input
              aria-label="Nombre del invitado"
              placeholder="Nombre del invitado"
              value={guestName}
              onChange={e => setGuestName(e.target.value)}
            />
            <select
              aria-label="Quién lo trae"
              value={host}
              onChange={e =>
                setHost(e.target.value ? Number(e.target.value) : '')
              }
            >
              <option value="">Lo trae…</option>
              {everyone
                .filter(p => p.id !== from)
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </>
        ) : (
          <select
            aria-label="Jugador correcto"
            value={to}
            onChange={e => setTo(e.target.value ? Number(e.target.value) : '')}
          >
            <option value="">y en realidad es…</option>
            {replacementChoices(everyone, inGame).map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <button
          className="btn"
          disabled={
            busy ||
            (isNew
              ? !canReplaceWithGuest(from, guestName, host)
              : !canReplace(from, to))
          }
          onClick={async () => {
            if (from === '') return;
            let target: number | { name: string; hostId: number };
            let who: string;
            if (isNew) {
              if (!canReplaceWithGuest(from, guestName, host) || host === '')
                return;
              target = { name: guestName.trim(), hostId: host };
              who = `${target.name} (invitado nuevo; lo trae ${nameOf(host)})`;
            } else {
              if (to === '' || !canReplace(from, to)) return;
              target = to;
              who = nameOf(to);
            }
            if (
              !window.confirm(
                `¿Cambiar a ${nameOf(from)} por ${who} en ${gameLabel}? Sus puntos y deudas de este partido pasan a ${isNew ? 'él' : nameOf(to as number)}, y se deshacen sus pagos.`
              )
            )
              return;
            if (await onReplace(from, target)) {
              setFrom('');
              setTo('');
              setIsNew(false);
              setGuestName('');
              setHost('');
              onClose();
            }
          }}
        >
          Cambiar
        </button>
      </div>
    </ResolveDialog>
  );
}
