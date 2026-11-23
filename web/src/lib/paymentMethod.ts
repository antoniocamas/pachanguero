import type { PaymentMethod } from '../api';

/**
 * The methods in the order the select offers them; the first is preselected. An invitation is
 * not among them: it is not a way of paying, and has its own action.
 */
export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'efectivo',
  'bizum',
  'otro',
];

const LABELS: Record<PaymentMethod, string> = {
  efectivo: 'Efectivo',
  bizum: 'Bizum',
  otro: 'Otro',
  invitacion: 'Invitación',
};

/** A method as the organiser reads it; an unknown one is shown as it is. */
export const paymentMethodLabel = (method: string): string =>
  LABELS[method as PaymentMethod] ?? method;
