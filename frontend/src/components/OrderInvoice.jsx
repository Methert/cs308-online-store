import { useEffect, useRef, useState } from 'react';
import { RequestError } from './RequestState.jsx';
import { useShop } from '../state/ShopContext.jsx';

export function OrderInvoice({ invoice }) {
  const { authorizedRequest } = useShop();
  const active = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => active.current?.abort(), []);

  async function download() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setDownloading(true);
    setError('');
    try {
      const pdf = await authorizedRequest(`/invoices/${encodeURIComponent(invoice.id)}/pdf?download=1`, {
        signal: controller.signal, responseType: 'pdf',
      });
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(pdf);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${invoice.invoiceNumber}.pdf`;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(URL.revokeObjectURL.bind(URL), 60000, url);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(`Invoice download failed. ${failure.message}`);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  return <div className="order-invoice">
    <div className="order-invoice-row">
      <p>{invoice ? <>Invoice <strong>{invoice.invoiceNumber}</strong></> : 'Invoice unavailable'}</p>
      {invoice?.pdfUrl
        ? <button className="secondary" type="button" onClick={download} disabled={downloading}>{downloading ? 'Downloading…' : 'Download PDF'}</button>
        : invoice && <p className="field-help">PDF unavailable</p>}
    </div>
    {error && <RequestError message={error} />}
  </div>;
}
