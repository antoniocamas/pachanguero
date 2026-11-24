import { useState } from 'react';
import { canReplace, replacementChoices } from '../lib/replacePlayer';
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
  onReplace: (fromId: number, toId: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const [from, setFrom] = useState<number | ''>('');
  const [to, setTo] = useState<number | ''>('');
  const nameOf = (id: number) => everyone.find(p => p.id === id)?.name ?? '';

  return (
    <ResolveDialog open={open} title="Cambiar un jugador" onClose={onClose}>
      <p className="muted">
        Todo lo de este partido ({gameLabel}) que figura a nombre de uno pasa al
        otro: lista, puntos, deudas y pagos. Los demás partidos no cambian. Si
        ya hay convocatoria, créala de nuevo después para recalcular las plazas.
        Si ya hay convocatoria, créala de nuevo después para recalcular las
        plazas.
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
              {p.name}
            </option>
          ))}
        </select>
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
        <button
          className="btn"
          disabled={busy || !canReplace(from, to)}
          onClick={async () => {
            if (from === '' || to === '' || !canReplace(from, to)) return;
            if (
              !window.confirm(
                `¿Cambiar a ${nameOf(from)} por ${nameOf(to)} en ${gameLabel}? Sus puntos, deudas y pagos de este partido pasan a ${nameOf(to)}.`
              )
            )
              return;
            if (await onReplace(from, to)) {
              setFrom('');
              setTo('');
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
