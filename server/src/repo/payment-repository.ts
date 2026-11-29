import type Database from 'better-sqlite3';
import { PlayerLabelSql } from './player-label-sql.js';
import type { PaymentMethod } from '../domain/payment-method.js';
import type { MemberKey } from '../domain/types.js';
import { ShareKey } from '../domain/share-key.js';
import { ShareRowMember, type ShareRow } from './share-rows.js';

const LABEL = new PlayerLabelSql();

export interface PaymentRow extends ShareRow {
  id: number;
  payer_player_id: number;
  paid_on: string;
  method: PaymentMethod;
  /** The Bizum that paid it; null for a payment made by hand. */
  bizum_id: number | null;
}

/** A settled share with the game and the payer's name a player's own list needs. */
export interface PaidShare {
  gameId: number;
  playedOn: string;
  gameLabel: string | null;
  holderId: number;
  payerId: number;
  payerName: string;
  /** The player the share is for; null for an anonymous plus-one. */
  beneficiaryId: number | null;
  amountCents: number;
  paidOn: string;
  method: PaymentMethod;
}

/** Shares settled: who paid each, how much and when. Append-only except for undo. */
export class PaymentRepository {
  private readonly members = new ShareRowMember();

  constructor(private readonly conn: Database.Database) {}

  list(gameId: number): PaymentRow[] {
    return this.conn
      .prepare('SELECT * FROM payments WHERE game_id = ? ORDER BY id')
      .all(gameId) as PaymentRow[];
  }

  find(paymentId: number): PaymentRow | null {
    return (
      (this.conn
        .prepare('SELECT * FROM payments WHERE id = ?')
        .get(paymentId) as PaymentRow | undefined) ?? null
    );
  }

  /** Every payment a Bizum made, in the order they were made. */
  byBizum(bizumId: number): PaymentRow[] {
    return this.conn
      .prepare('SELECT * FROM payments WHERE bizum_id = ? ORDER BY id')
      .all(bizumId) as PaymentRow[];
  }

  findByMember(gameId: number, member: MemberKey): PaymentRow | null {
    const [beneficiary, ordinal] = this.members.columnsOf(member);
    const holder = 'hostPlayerId' in member ? member.hostPlayerId : null;
    return (
      (this.conn
        .prepare(
          `SELECT * FROM payments
            WHERE game_id = @gameId
              AND ((@beneficiary IS NOT NULL AND beneficiary_player_id = @beneficiary)
                OR (@ordinal IS NOT NULL AND guest_ordinal = @ordinal
                    AND holder_player_id = @holder))`
        )
        .get({ gameId, beneficiary, ordinal, holder }) as
        PaymentRow | undefined) ?? null
    );
  }

  append(payment: {
    gameId: number;
    member: MemberKey;
    holderId: number;
    payerId: number;
    amountCents: number;
    paidOn: string;
    method: PaymentMethod;
    bizumId?: number;
  }): PaymentRow {
    const [beneficiary, ordinal] = this.members.columnsOf(payment.member);
    const info = this.conn
      .prepare(
        `INSERT INTO payments
           (game_id, holder_player_id, beneficiary_player_id, guest_ordinal,
            payer_player_id, amount_cents, paid_on, method, bizum_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        payment.gameId,
        payment.holderId,
        beneficiary,
        ordinal,
        payment.payerId,
        payment.amountCents,
        payment.paidOn,
        payment.method,
        payment.bizumId ?? null
      );
    return this.find(Number(info.lastInsertRowid))!;
  }

  /** What a player paid or had paid for them, most recent first. */
  paidFor(playerId: number): PaidShare[] {
    return this.conn
      .prepare(
        `SELECT p.game_id AS gameId, g.played_on AS playedOn, g.label AS gameLabel,
                p.holder_player_id AS holderId, p.payer_player_id AS payerId,
                ${LABEL.full('q')} AS payerName, p.beneficiary_player_id AS beneficiaryId,
                p.amount_cents AS amountCents, p.paid_on AS paidOn,
                p.method AS method
           FROM payments p
           JOIN games g   ON g.id = p.game_id
           JOIN players q ON q.id = p.payer_player_id
          WHERE p.payer_player_id = @playerId OR p.beneficiary_player_id = @playerId
          ORDER BY p.paid_on DESC, p.id DESC`
      )
      .all({ playerId }) as PaidShare[];
  }

  delete(paymentId: number): void {
    this.conn.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
  }

  keysOf(gameId: number): string[] {
    return this.list(gameId).map(p =>
      new ShareKey(this.members.keyOf(p)).toString()
    );
  }
}
