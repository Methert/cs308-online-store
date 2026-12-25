import { useEffect, useRef, useState } from 'react';
import { API_URL } from '../state/api.js';
import { useShop } from '../state/ShopContext.jsx';

const supportedTypes = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'video/mp4', 'video/webm', 'video/quicktime',
]);

function FilePreview({ attachment, url, downloadUrl }) {
  const { fileName, mimeType } = attachment;
  if (mimeType.startsWith('image/')) {
    return <a href={url} target="_blank" rel="noreferrer" className="support-attachment-link">
      <img src={url} alt={fileName} className="support-attachment-image" />
    </a>;
  }
  if (mimeType.startsWith('video/')) {
    return <video src={url} controls aria-label={fileName} className="support-attachment-video" />;
  }
  return <div className="support-attachment-file">
    <a href={url} target="_blank" rel="noreferrer">{fileName}</a>
    <a href={downloadUrl} download={fileName}>Download</a>
  </div>;
}

export function ChatAttachment({ attachment, guestToken }) {
  const { user, authorizedRequest } = useShop();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(null);
  const path = `/support/attachments/${encodeURIComponent(attachment.id)}`;

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (url) return () => URL.revokeObjectURL(url);
  }, [url]);

  async function loadFile() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    try {
      const file = await authorizedRequest(path, { responseType: 'blob', signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!file.size || file.type !== attachment.mimeType || !supportedTypes.has(file.type)) {
        throw new Error('The shop returned an invalid file.');
      }
      setUrl(URL.createObjectURL(file));
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  if (!user && guestToken) {
    const guestUrl = `${API_URL}/api${path}?guestToken=${encodeURIComponent(guestToken)}`;
    return <FilePreview attachment={attachment} url={guestUrl} downloadUrl={`${guestUrl}&download=1`} />;
  }
  if (!user) return null;
  if (url) return <FilePreview attachment={attachment} url={url} downloadUrl={url} />;

  return <div className="support-attachment">
    <button type="button" className="secondary" disabled={loading} onClick={loadFile}>
      {loading ? 'Loading…' : `${error ? 'Retry' : 'Load'} ${attachment.fileName}`}
    </button>
    {error && <p className="account-error" role="alert">{error}</p>}
  </div>;
}
