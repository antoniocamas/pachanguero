import { useCallback } from 'react';
import { api, type MemberKey, type PaymentMethod } from '../api';
import { useGuarded } from './useGuarded';

/** Recording and undoing payments of the shares of a played game. */
export function usePayments(
  gameId: number,
  reload: () => Promise<void>,
  report: (message: string | null) => void
) {
  const { busy, run } = useGuarded(report);

  const pay = useCallback(
    (
      shares: MemberKey[],
      payerPlayerId: number,
      method: PaymentMethod,
      amountCents?: number
    ) =>
      run(async () => {
        await api.pay(gameId, { shares, payerPlayerId, amountCents, method });
        await reload();
      }),
    [gameId, run, reload]
  );

  const invite = useCallback(
    (share: MemberKey, payerPlayerId: number) =>
      run(async () => {
        await api.invite(gameId, share, payerPlayerId);
        await reload();
      }),
    [gameId, run, reload]
  );

  const undo = useCallback(
    (paymentId: number) =>
      run(async () => {
        await api.undoPayment(gameId, paymentId);
        await reload();
      }),
    [gameId, run, reload]
  );

  return { busy, pay, invite, undo };
}
