import { useRef, useState } from 'react';
import { money } from '../state/cart.js';
import { useShop } from '../state/ShopContext.jsx';
import { RequestError } from './RequestState.jsx';

const returnWindow = 30 * 24 * 60 * 60 * 1000;

export function ReturnRequestForm({ order }) {
  const { authorizedRequest } = useShop();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [quantities, setQuantities] = useState({});
  const [requested, setRequested] = useState({});
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);
  const date = Date.parse(order.date);
  const items = order.items.filter(item => item.quantity > (requested[item.id] ?? 0));
  const selection = items.filter(item => quantities[item.id] > 0);
  const estimate = selection.reduce((total, item) => total + item.price * quantities[item.id], 0);
  const formId = `return-form-${order.id}`;

  if (Number.isFinite(date) && Date.now() - date > returnWindow) {
    return <p className="field-help order-return">The 30-day return window has closed.</p>;
  }

  async function submit(event) {
    event.preventDefault();
    if (pending.current || unknown || !selection.length) return;
    const lines = selection.map(item => ({ orderItemId: item.id, quantity: quantities[item.id] }));
    pending.current = true;
    setSubmitting(true);
    setConfirmation('');
    setError('');
    try {
      const data = await authorizedRequest(`/orders/${order.id}/return`, {
        method: 'POST',
        body: { items: lines, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      });
      setRequested(previous => {
        const next = { ...previous };
        for (const { orderItemId, quantity } of lines) next[orderItemId] = (next[orderItemId] ?? 0) + quantity;
        return next;
      });
      setConfirmation(data.message || 'Your return request was sent for review.');
      setOpen(false);
      setQuantities({});
      setReason('');
    } catch (failure) {
      const uncertain = failure.status === 0 || failure.status >= 500;
      setUnknown(uncertain);
      setError(uncertain ? `${failure.message} Your request may have been received. Check with support before submitting it again.` : failure.message);
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  return <div className="order-return">
    {confirmation && <p role="status">{confirmation}</p>}
    {items.length > 0 && <button className="secondary" type="button" aria-expanded={open} aria-controls={open ? formId : undefined}
      disabled={submitting} onClick={() => setOpen(!open)}>
      {open ? 'Close return form' : 'Request a return'}
    </button>}
    {open && <form id={formId} onSubmit={submit}>
      <fieldset className="account-fields return-fields" disabled={submitting || unknown}>
        <legend>Choose what to return</legend>
        {items.map(item => {
          const max = Math.min(99, item.quantity - (requested[item.id] ?? 0));
          const id = `return-quantity-${item.id}`;
          return <div className="account-field" key={item.id}>
            <label htmlFor={id}>{item.name} quantity</label>
            <select id={id} value={quantities[item.id] ?? 0}
              onChange={event => setQuantities({ ...quantities, [item.id]: Number(event.target.value) })}>
              <option value={0}>Do not return</option>
              {Array.from({ length: max }, (_, index) => index + 1).map(quantity => <option key={quantity} value={quantity}>{quantity}</option>)}
            </select>
          </div>;
        })}
        <div className="account-field">
          <label htmlFor={`return-reason-${order.id}`}>Reason (optional)</label>
          <textarea id={`return-reason-${order.id}`} value={reason} maxLength={500}
            onChange={event => setReason(event.target.value)} />
        </div>
        {selection.length > 0 && <p>Refund if approved: <strong>{money(estimate)}</strong></p>}
        <button className="add" type="submit" disabled={!selection.length || submitting || unknown}>
          {submitting ? 'Sending…' : 'Submit return request'}
        </button>
      </fieldset>
      {error && <RequestError message={error} />}
    </form>}
  </div>;
}
