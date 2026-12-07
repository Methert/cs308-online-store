import { useEffect, useState } from 'react';
import { API_URL, request } from '../state/api.js';
import { useShop } from '../state/ShopContext.jsx';

const SUPPORT_KEY = 'peko-cards-support-chat-v1';

function readSavedChat() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SUPPORT_KEY));
    if (raw && typeof raw === 'object' && raw.conversationId) return raw;
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveChat(value) {
  try {
    if (!value) window.localStorage.removeItem(SUPPORT_KEY);
    else window.localStorage.setItem(SUPPORT_KEY, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

export function SupportChatWidget() {
  const { user, authorizedRequest } = useShop();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(readSavedChat);
  const [conversation, setConversation] = useState(null);
  const [guestName, setGuestName] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const callSupport = async (path, options = {}) => {
    if (user) return authorizedRequest(path, options);
    return request(path, { ...options, guestToken: saved?.guestToken });
  };

  // Load existing conversation when opened
  useEffect(() => {
    if (!open || !saved?.conversationId) return;
    const controller = new AbortController();
    callSupport(`/support/conversations/${saved.conversationId}`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted && data?.conversation) {
          setConversation(data.conversation);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && (err.status === 403 || err.status === 404)) {
          saveChat(null);
          setSaved(null);
          setConversation(null);
        }
      });
    return () => controller.abort();
  }, [open, saved?.conversationId, user?.id]);

  // Real-time updates while chat is open and not closed (SSE for guests, polling fallback for all)
  useEffect(() => {
    if (!open || !conversation?.id || conversation.status === 'closed') return;

    let eventSource;
    if (!user && saved?.guestToken && typeof window.EventSource === 'function') {
      const url = `${API_URL}/api/support/conversations/${conversation.id}/stream?guestToken=${encodeURIComponent(saved.guestToken)}`;
      eventSource = new window.EventSource(url);
      eventSource.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(event.data);
          setConversation((current) => {
            if (!current || current.messages.some((m) => m.id === msg.id)) return current;
            return { ...current, messages: [...current.messages, msg] };
          });
        } catch {
          // ignore malformed event
        }
      });
      eventSource.addEventListener('claimed', () => {
        setConversation((current) => (current ? { ...current, status: 'active' } : current));
      });
      eventSource.addEventListener('closed', () => {
        setConversation((current) => (current ? { ...current, status: 'closed' } : current));
      });
    }

    const timer = window.setInterval(() => {
      callSupport(`/support/conversations/${conversation.id}`)
        .then((data) => {
          if (data?.conversation) setConversation(data.conversation);
        })
        .catch(() => {});
    }, 3000);

    return () => {
      eventSource?.close();
      window.clearInterval(timer);
    };
  }, [open, conversation?.id, conversation?.status, user?.id, saved?.guestToken]);

  async function handleStart(event) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        message: draft.trim(),
        ...(!user && guestName.trim() ? { guestName: guestName.trim() } : {}),
        ...(!user && saved?.guestToken ? { guestToken: saved.guestToken } : {}),
      };
      const data = await callSupport('/support/conversations', { method: 'POST', body: payload });
      const nextSaved = { conversationId: data.conversation.id, guestToken: data.guestToken ?? saved?.guestToken ?? null };
      saveChat(nextSaved);
      setSaved(nextSaved);
      setConversation(data.conversation);
      setDraft('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSend(event) {
    event.preventDefault();
    if (busy || !draft.trim() || !conversation?.id) return;
    setBusy(true);
    setError('');
    try {
      const data = await callSupport(`/support/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: { body: draft.trim(), ...(!user && saved?.guestToken ? { guestToken: saved.guestToken } : {}) },
      });
      setConversation((current) =>
        current
          ? {
              ...current,
              messages: current.messages.some((m) => m.id === data.message.id)
                ? current.messages
                : [...current.messages, data.message],
            }
          : current,
      );
      setDraft('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseChat() {
    if (busy || !conversation?.id) return;
    setBusy(true);
    setError('');
    try {
      const data = await callSupport(`/support/conversations/${conversation.id}/close`, {
        method: 'PATCH',
        body: !user && saved?.guestToken ? { guestToken: saved.guestToken } : {},
      });
      setConversation(data.conversation);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleNewChat() {
    saveChat(null);
    setSaved(null);
    setConversation(null);
    setError('');
  }

  if (user?.role === 'support_agent') return null;

  return (
    <div className="support-widget">
      {!open ? (
        <button
          type="button"
          className="support-launcher"
          onClick={() => setOpen(true)}
          aria-label="Open live support chat"
        >
          Live Support
        </button>
      ) : (
        <section className="support-panel" aria-label="Live support chat">
          <header className="support-header">
            <div>
              <h2>Live Support</h2>
              <p className="support-status">
                {!conversation && (user ? `Signed in as ${user.name}` : 'Chatting as guest')}
                {conversation?.status === 'waiting' && 'Waiting for a support agent...'}
                {conversation?.status === 'active' && 'Connected with support'}
                {conversation?.status === 'closed' && 'Conversation closed'}
              </p>
            </div>
            <button
              type="button"
              className="close"
              onClick={() => setOpen(false)}
              aria-label="Minimize support chat"
            >
              ×
            </button>
          </header>

          {!conversation ? (
            <form className="support-form" onSubmit={handleStart}>
              {!user && (
                <label>
                  Your name (optional)
                  <input
                    type="text"
                    placeholder="Guest"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                  />
                </label>
              )}
              <label>
                How can we help?
                <textarea
                  rows={3}
                  placeholder="Ask about an order, card condition, or delivery..."
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </label>
              {error && <p className="account-error" role="alert">{error}</p>}
              <button className="add" type="submit" disabled={busy || !draft.trim()}>
                {busy ? 'Starting...' : 'Start chat'}
              </button>
            </form>
          ) : (
            <>
              <ul className="support-messages">
                {(conversation.messages ?? []).map((msg) => (
                  <li
                    key={msg.id}
                    className={`support-msg ${msg.senderType === 'agent' ? 'support-msg-agent' : 'support-msg-customer'}`}
                  >
                    <span className="support-msg-author">
                      {msg.senderType === 'agent' ? 'Support Agent' : user?.name ?? guestName ?? 'You'}
                    </span>
                    <p>{msg.body}</p>
                  </li>
                ))}
              </ul>

              {error && <p className="account-error" role="alert">{error}</p>}

              {conversation.status === 'closed' ? (
                <div className="support-closed-actions">
                  <button type="button" className="add" onClick={handleNewChat}>
                    Start new chat
                  </button>
                </div>
              ) : (
                <form className="support-reply" onSubmit={handleSend}>
                  <input
                    type="text"
                    aria-label="Support message"
                    placeholder="Type a message..."
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  <button type="submit" className="add" disabled={busy || !draft.trim()}>
                    Send
                  </button>
                  <button
                    type="button"
                    className="small-button danger"
                    onClick={handleCloseChat}
                    disabled={busy}
                  >
                    End
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}