import { useState } from 'react';
import { daysBetween } from '../state/sales-api.js';

// From/to days for the invoice list and the revenue chart, both days are included.
// onChange only gets a range that makes sense. maxDays is optional, the invoice list has no limit.
export function DateRangeForm({ range, onChange, submitLabel, maxDays }) {
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [error, setError] = useState('');

  function submit(event) {
    event.preventDefault();
    if (!from || !to) {
      setError('Choose both days.');
      return;
    }
    // "2026-11-03" texts compare in date order
    if (from > to) {
      setError('The first day must be on or before the last day.');
      return;
    }
    if (maxDays && daysBetween(from, to).length > maxDays) {
      setError(`Choose at most ${maxDays} days.`);
      return;
    }
    setError('');
    onChange({ from, to });
  }

  return <form className="date-range" onSubmit={submit} noValidate>
    <div className="account-field">
      <label htmlFor="range-from">From</label>
      <input id="range-from" type="date" value={from} onChange={event => setFrom(event.target.value)} />
    </div>
    <div className="account-field">
      <label htmlFor="range-to">To</label>
      <input id="range-to" type="date" value={to} onChange={event => setTo(event.target.value)} />
    </div>
    <button className="secondary" type="submit">{submitLabel}</button>
    {error && <p className="account-error" role="alert">{error}</p>}
  </form>;
}
