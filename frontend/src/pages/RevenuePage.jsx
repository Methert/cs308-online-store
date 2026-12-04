import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { DateRangeForm } from '../components/DateRangeForm.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { money } from '../state/cart.js';
import { formatDate } from '../state/orders.js';
import { lastDays, loadRevenue, MAX_REVENUE_DAYS, shortDay, sumTotals } from '../state/sales-api.js';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

// size of the chart picture; the SVG scales it to the width of the page
const chart = { width: 720, height: 260, left: 64, right: 12, top: 16, bottom: 32 };

// a round step for the y axis (1, 2 or 5 times 10, 100, ... cents), about 4 steps fill the chart
function niceStep(range) {
  const rough = range / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map(number => number * power).find(step => step >= rough);
}

// "$20" on the axis, cents are only shown when the step is smaller than a dollar
function axisMoney(cents, step) {
  const digits = step % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(cents / 100);
}

// a bar from the zero line to the value: square on the zero line, rounded at the value end
// (M = move to, V = vertical line, Q = curve for a corner, H = horizontal line, Z = close)
function barPath(x, width, zeroY, valueY) {
  const radius = Math.min(4, width / 2, Math.abs(valueY - zeroY));
  // 1 when the bar goes up from the zero line, -1 when it goes down (a loss)
  const direction = valueY < zeroY ? 1 : -1;
  const corner = valueY + direction * radius;
  return `M${x},${zeroY} V${corner} Q${x},${valueY} ${x + radius},${valueY} H${x + width - radius} Q${x + width},${valueY} ${x + width},${corner} V${zeroY} Z`;
}

// Two bars per day on one money axis: revenue and profit. A loss goes below the zero line.
function RevenueChart({ days }) {
  const values = days.flatMap(day => [day.revenue, day.profit]);
  const highest = Math.max(...values, 0);
  const lowest = Math.min(...values, 0);
  const step = niceStep(Math.max(highest - lowest, 100));
  // at least one step above zero, so the chart has a height even when every value is 0
  const top = Math.max(Math.ceil(highest / step) * step, step);
  const bottom = Math.floor(lowest / step) * step;
  const plotWidth = chart.width - chart.left - chart.right;
  const plotHeight = chart.height - chart.top - chart.bottom;
  // cents -> y in the picture (in SVG, y grows downwards)
  const y = cents => chart.top + ((top - cents) / (top - bottom)) * plotHeight;
  const ticks = [];
  for (let value = bottom; value <= top; value += step) ticks.push(value);
  const band = plotWidth / days.length;
  // two bars per day with a 2px gap between them, each at most 24px wide
  // (and at least 1px, so a long range like a whole year still draws something)
  const barWidth = Math.max(1, Math.min(24, (band * 0.7 - 2) / 2));
  // only every few days get a date, so the dates do not run into each other
  const labelEvery = Math.ceil(days.length / 8);

  return <svg className="revenue-chart" viewBox={`0 0 ${chart.width} ${chart.height}`} role="img"
    aria-label="Revenue and profit for each day. The table below has the same numbers.">
    {ticks.map(value => <g key={value}>
      <line className={value === 0 ? 'zero-line' : undefined} x1={chart.left} x2={chart.width - chart.right} y1={y(value)} y2={y(value)} />
      <text x={chart.left - 8} y={y(value) + 4} textAnchor="end">{axisMoney(value, step)}</text>
    </g>)}
    {days.map((day, index) => {
      const x = chart.left + index * band;
      const middle = x + band / 2;
      return <g key={day.date} className="chart-day">
        {/* the browser shows the title when the mouse is over the day */}
        <title>{`${shortDay(day.date)}: revenue ${money(day.revenue)}, cost ${money(day.cost)}, ${day.profit < 0 ? 'loss' : 'profit'} ${money(Math.abs(day.profit))}`}</title>
        <rect className="chart-hit" x={x} y={chart.top} width={band} height={plotHeight} />
        <path className="bar-revenue" d={barPath(middle - barWidth - 1, barWidth, y(0), y(day.revenue))} />
        <path className="bar-profit" d={barPath(middle + 1, barWidth, y(0), y(day.profit))} />
        {index % labelEvery === 0 && <text x={middle} y={chart.height - 10} textAnchor="middle">{shortDay(day.date)}</text>}
      </g>;
    })}
  </svg>;
}

// Sales manager screen (Req. 11): revenue, cost and profit or loss between two days, with a chart.
export function RevenuePage() {
  const { user, authStatus, authorizedRequest } = useShop();
  const [range, setRange] = useState(() => lastDays(30));
  const [resource, setResource] = useState({ status: 'loading', days: [] });
  const [reload, setReload] = useState(0);
  const isSalesManager = user?.role === 'sales_manager';

  useEffect(() => {
    if (!isSalesManager || authStatus !== 'ready') return;
    const controller = new AbortController();
    setResource({ status: 'loading', days: [] });
    loadRevenue(authorizedRequest, range, controller.signal)
      .then(days => { if (!controller.signal.aborted) setResource({ status: 'ready', days }); })
      .catch(err => { if (!controller.signal.aborted) setResource({ status: 'error', days: [], error: err.message }); });
    return () => controller.abort();
  }, [isSalesManager, user?.id, authStatus, authorizedRequest, range, reload]);

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (!isSalesManager) return <section className="page empty">
    <h1>Sales manager access required</h1><p>Sign in with a sales manager account to open this page.</p>
    {!user && <Link className="secondary" to="/sign-in" state={{ from: '/revenue' }}>Sign in</Link>}
  </section>;

  // every day of the range is in the list, the days without orders have 0 revenue
  const totals = sumTotals(resource.days);
  let content;
  if (resource.status === 'loading') {
    content = <Loading>Loading revenue...</Loading>;
  } else if (resource.status === 'error') {
    content = <RequestError message={`Revenue could not be loaded. ${resource.error}`} onRetry={() => setReload(count => count + 1)} />;
  } else if (totals.revenue === 0) {
    content = <div className="empty"><h2>No sales in these days</h2><p>Orders that customers place show up here.</p></div>;
  } else {
    const margin = totals.revenue > 0 ? Math.round((totals.profit / totals.revenue) * 100) : 0;
    content = <>
      <div className="stats">
        <div className="stat"><p>Revenue</p><strong>{money(totals.revenue)}</strong></div>
        <div className="stat"><p>Cost</p><strong>{money(totals.cost)}</strong></div>
        <div className="stat"><p>{totals.profit < 0 ? 'Loss' : 'Profit'}</p><strong className={totals.profit < 0 ? 'loss' : undefined}>{money(Math.abs(totals.profit))}</strong></div>
        <div className="stat"><p>Profit margin</p><strong>{margin}%</strong></div>
      </div>
      <figure className="chart-card">
        <figcaption>Revenue and profit per day</figcaption>
        <ul className="chart-legend">
          <li><span className="chart-key revenue" />Revenue</li>
          <li><span className="chart-key profit" />Profit (below the zero line: loss)</li>
        </ul>
        <div className="chart-scroll"><RevenueChart days={resource.days} /></div>
      </figure>
      <div className="toolbar"><h2>Days with sales</h2></div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <th scope="col">Day</th><th scope="col" className="number">Revenue</th>
            <th scope="col" className="number">Cost</th><th scope="col" className="number">Profit or loss</th>
          </tr></thead>
          <tbody>
            {/* the chart has every day, the table leaves out the days that are only zeros */}
            {/* T00:00:00 reads the day in the browser's time zone, so it is not shown as the day before */}
            {resource.days.filter(day => day.revenue > 0).map(day => <tr key={day.date}>
              <th scope="row">{formatDate(`${day.date}T00:00:00`)}</th>
              <td className="number">{money(day.revenue)}</td>
              <td className="number">{money(day.cost)}</td>
              <td className="number">{money(day.profit)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </>;
  }

  return <section className="page" aria-labelledby="revenue-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="revenue-title">Revenue and profit</h1>
        <p>Money from the orders of the chosen days, cancelled orders are not counted. When a card has no cost entered, its cost is half of the sale price.</p>
      </div>
    </div>
    <DateRangeForm range={range} onChange={setRange} submitLabel="Show revenue" maxDays={MAX_REVENUE_DAYS} />
    {content}
  </section>;
}
