import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { AccessRequired } from '../components/AccessRequired.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import {
  claimChat,
  closeConversation,
  formatTime,
  loadAgentQueue,
  loadConversation,
  loadCustomerContext,
  sendAgentAttachment,
  sendAgentMessage,
  watchAgentQueue,
} from '../state/support-api.js';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

// if the live stream stops (for example the API restarted), the page connects again after this time
const RECONNECT_DELAY = 5000;

const liveTexts = {
  connecting: 'Connecting to live updates...',
  live: 'Live: new chats show up here without refreshing.',
  stopped: 'Live updates stopped. Trying again in a few seconds...',
};

// the newest message of a chat for the table, a long one is cut
function messagePreview(message) {
  if (!message) return 'No messages yet';
  const text = message.text || 'Sent a file';
  const short = text.length > 120 ? `${text.slice(0, 117)}...` : text;
  return message.fromAgent ? `You: ${short}` : short;
}

// who wrote: a customer with their ID, or a guest (the API names a guest who typed no name "Guest")
function ChatFrom({ chat }) {
  return <td>{chat.from}<small className="id-note">{chat.customerId ? `Customer · ID ${chat.customerId}` : 'Not signed in'}</small></td>;
}

// Support agent screen with the chats that wait for an answer (Req. 13).
// The list updates by itself: the API sends an event on the agent stream whenever the queue changes.
export function SupportPage() {
  const { user, authStatus, authorizedRequest } = useShop();
  const [resource, setResource] = useState({ status: 'loading', waiting: [], active: [] });
  const [reload, setReload] = useState(0);
  // 'connecting', 'live' or 'stopped'
  const [live, setLive] = useState('connecting');
  // id of the chat that is being claimed right now
  const [claiming, setClaiming] = useState(null);
  const [activeChatId, setActiveChatId] = useState(null);
  const [chatDetail, setChatDetail] = useState(null);
  const [customerContext, setCustomerContext] = useState(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const fileInputRef = useRef(null)
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const chatPanel = useRef(null);
  const messageList = useRef(null);
  const isAgent = user?.role === 'support_agent';
  const messageCount = chatDetail?.messages?.length ?? 0;
  // the chat cannot be changed while a claim, a reply or a close is on its way
  const busy = sending || claiming !== null;
  const isClosed = chatDetail?.status === 'closed';

  useEffect(() => {
    if (!isAgent || authStatus !== 'ready') return;
    const controller = new AbortController();
    // a live update keeps the old list on the screen until the new one is here, so nothing blinks
    setResource(current => (current.status === 'ready' && current.userId === user.id ? current : { status: 'loading', waiting: [], active: [] }));
    loadAgentQueue(authorizedRequest, controller.signal)
      .then(queue => { if (!controller.signal.aborted) setResource({ status: 'ready', userId: user.id, ...queue }); })
      .catch(err => { if (!controller.signal.aborted) setResource({ status: 'error', waiting: [], active: [], error: err.message }); });
    return () => controller.abort();
  }, [isAgent, user?.id, authStatus, authorizedRequest, reload]);

  useEffect(() => {
    if (!isAgent || authStatus !== 'ready') return;
    const controller = new AbortController();
    let timer;
    async function connect() {
      let end = 'closed';
      try {
        end = await watchAgentQueue(() => {
          // an event only has the ID of the chat that changed, so the queue is loaded again
          // ("connected" too: after a new connection nothing that happened in between is missed)
          setLive('live');
          setReload(count => count + 1);
        }, controller.signal);
      } catch {
        // the API could not be reached or did not accept the stream
      }
      if (controller.signal.aborted) return;
      if (end === 'quiet') {
        // nothing came for a long time, maybe the stream is dead: a new one is opened right away.
        // If the API is fine it answers "connected" again and nothing changes on the screen.
        connect();
        return;
      }
      setLive('stopped');
      timer = setTimeout(connect, RECONNECT_DELAY);
    }
    setLive('connecting');
    connect();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isAgent, user?.id, authStatus]);

  useEffect(() => {
    if (!isAgent || authStatus !== 'ready' || !activeChatId) return;
    const controller = new AbortController();
    Promise.all([
      loadConversation(authorizedRequest, activeChatId, controller.signal),
      loadCustomerContext(authorizedRequest, activeChatId, controller.signal).catch(() => null),
    ])
      .then(([conversation, context]) => {
        if (controller.signal.aborted) return;
        setChatDetail(conversation);
        setCustomerContext(context);
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [isAgent, authStatus, activeChatId, authorizedRequest, reload]);

  // the open chat is under the tables, so the page moves down to it (tests have no scrollIntoView)
  useEffect(() => {
    chatPanel.current?.scrollIntoView?.({ block: 'nearest' });
  }, [chatDetail?.id]);

  // the newest message is the last one, keep it in view when a message comes
  useEffect(() => {
    if (messageList.current) messageList.current.scrollTop = messageList.current.scrollHeight;
  }, [chatDetail?.id, messageCount, resource.status]);

  // Opens a chat in the panel, null hides the panel. The old chat and the unsent reply are cleared
  // right away, so a reply can never go to another chat than the one on the screen.
  function showChat(id) {
    if (id !== activeChatId) {
      setActiveChatId(id);
      setChatDetail(null);
      setCustomerContext(null);
      setReplyDraft('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    setError('');
    // also loads the same chat again when it could not be loaded the first time
    setReload(count => count + 1);
  }

  // a claimed chat leaves the queue of every other support agent
  async function claim(chat) {
    setClaiming(chat.id);
    setMessage('');
    setError('');
    try {
      const claimed = await claimChat(authorizedRequest, chat.id);
      setMessage(`You claimed chat #${claimed.id} with ${claimed.from}. It is now in My chats.`);
      showChat(claimed.id);
    } catch (err) {
      // 409 means another agent was faster (or the chat was closed), the next load takes it off the list
      setError(`Chat #${chat.id}: ${err.message}`);
    } finally {
      setClaiming(null);
      // the queue changed either way, load it again without waiting for the stream
      setReload(count => count + 1);
    }
  }

  async function handleSendReply(event) {
    event.preventDefault();
    const body = replyDraft.trim();
    if ((!body && !selectedFile) || !activeChatId || busy) return;
    setSending(true);
    setError('');
    try {
      const sent = selectedFile
        ? await sendAgentAttachment(authorizedRequest, activeChatId, selectedFile, body)
        : await sendAgentMessage(authorizedRequest, activeChatId, body);
      setReplyDraft('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setChatDetail(current =>
        current?.id === activeChatId
          ? {
              ...current,
              messages: current.messages.some(m => m.id === sent.id)
                ? current.messages
                : [...current.messages, sent],
            }
          : current,
      );
      setReload(count => count + 1);
    } catch (err) {
      setError(err.message);
      if (err.status === 409) setReload(count => count + 1);
    } finally {
      setSending(false);
    }
  }

  async function handleCloseChat() {
    if (!activeChatId || busy) return;
    setSending(true);
    setError('');
    try {
      await closeConversation(authorizedRequest, activeChatId);
      setMessage(`Closed chat #${activeChatId}.`);
      showChat(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (!isAgent) return <AccessRequired role="Support agent" />;

  // the name in the open chat, the same rule as in the tables
  const chatName = chatDetail?.customer?.name ?? (chatDetail?.guestName || 'Guest');

  let content;
  if (resource.status === 'loading') {
    content = <Loading>Loading the support queue...</Loading>;
  } else if (resource.status === 'error') {
    content = <RequestError message={`The support queue could not be loaded. ${resource.error}`} onRetry={() => setReload(count => count + 1)} />;
  } else {
    content = <>
      <div className="toolbar"><h2>Waiting chats ({resource.waiting.length})</h2></div>
      {resource.waiting.length === 0
        ? <div className="empty">
          <h2>No chats are waiting</h2>
          <p>New chats from customers and guests show up here by themselves.</p>
        </div>
        : <div className="table-wrap">
          <table className="data-table" aria-label="Waiting chats">
            <thead><tr>
              <th scope="col">Chat</th><th scope="col">Waiting since</th><th scope="col">From</th>
              <th scope="col">Last message</th><th scope="col">Actions</th>
            </tr></thead>
            <tbody>
              {resource.waiting.map(chat => <tr key={chat.id}>
                <th scope="row">#{chat.id}</th>
                <td>{formatTime(chat.startedAt)}</td>
                <ChatFrom chat={chat} />
                <td className="message-cell">{messagePreview(chat.lastMessage)}</td>
                <td><button className="small-button" type="button" disabled={busy} onClick={() => claim(chat)}
                  aria-label={`Claim chat #${chat.id} with ${chat.from}`}>Claim</button></td>
              </tr>)}
            </tbody>
          </table>
        </div>}

      <div className="toolbar"><h2>My chats ({resource.active.length})</h2></div>
      {resource.active.length === 0
        ? <div className="empty"><h2>You have no open chats</h2><p>Claim one from the waiting chats.</p></div>
        : <div className="table-wrap">
          <table className="data-table" aria-label="My chats">
            <thead><tr>
              <th scope="col">Chat</th><th scope="col">Claimed at</th><th scope="col">From</th>
              <th scope="col">Last message</th><th scope="col">Actions</th>
            </tr></thead>
            <tbody>
              {resource.active.map(chat => <tr key={chat.id}>
                <th scope="row">#{chat.id}</th>
                <td>{formatTime(chat.claimedAt)}</td>
                <ChatFrom chat={chat} />
                <td className="message-cell">{messagePreview(chat.lastMessage)}</td>
                <td>
                  <button
                    className="small-button"
                    type="button"
                    disabled={busy}
                    onClick={() => showChat(chat.id)}
                    aria-label={`Open chat #${chat.id} with ${chat.from}`}
                  >
                    Open
                  </button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}

      {activeChatId && !chatDetail && !error && <Loading>Loading chat...</Loading>}
      {activeChatId && chatDetail && (
        <section className="panel agent-chat-panel" ref={chatPanel} aria-label={`Chat #${activeChatId}`}>
          <div className="agent-chat-top">
            <h2>Chat #{chatDetail.id} — {chatName}</h2>
            {isClosed
              ? <button className="small-button" type="button" onClick={() => showChat(null)}>Hide chat</button>
              : <button className="small-button" type="button" disabled={busy} onClick={handleCloseChat}>Close chat</button>}
          </div>

          <div className="agent-chat-layout">
            <div className="agent-chat">
              <ul className="agent-messages" ref={messageList}>
                {(chatDetail.messages ?? []).map(msg => (
                  <li key={msg.id} className={`agent-message ${msg.senderType === 'agent' ? 'from-agent' : 'from-customer'}`}>
                    <strong>{msg.senderType === 'agent' ? 'You' : chatName}</strong>
                    {msg.body && <p>{msg.body}</p>}
                    {!msg.body && !msg.attachments?.length && <p>Sent a file</p>}
                    {msg.attachments?.map(att => (
                      <ChatAttachment key={att.id} attachment={att} />
                    ))}
                    <small className="id-note">{formatTime(msg.createdAt)}</small>
                  </li>
                ))}
              </ul>

              {isClosed ? <p className="agent-chat-closed" role="status">This chat is closed.</p> : <form className="agent-reply" onSubmit={handleSendReply}>
                <input
                  type="text"
                  aria-label="Reply"
                  placeholder="Type a reply..."
                  value={replyDraft}
                  onChange={e => setReplyDraft(e.target.value)}
                  disabled={sending}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  aria-label="Attach file"
                  onChange={e => setSelectedFile(e.target.files?.[0] ?? null)}
                  disabled={sending}
                />
                <button className="add" type="submit" disabled={busy || (!replyDraft.trim() && !selectedFile)}>
                  Send
                </button>
              </form>}
            </div>

            {customerContext && (
              <div className="agent-context-box">
                <h3>Customer context</h3>
                <p>
                  {customerContext.profile
                    ? `${customerContext.profile.name} (${customerContext.profile.email})`
                    : 'Guest customer (not signed in)'}
                </p>
                {Array.isArray(customerContext.orders) && (
                  <p>Orders: {customerContext.orders.length}</p>
                )}
                {Array.isArray(customerContext.cart) && (
                  <p>Cart items: {customerContext.cart.length}</p>
                )}
                {Array.isArray(customerContext.wishlist) && (
                  <p>Wishlist items: {customerContext.wishlist.length}</p>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </>;
  }

  return <section className="page" aria-labelledby="support-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="support-title">Support queue</h1>
        <p role="status">{liveTexts[live]}</p>
      </div>
    </div>
    <p className="save-message" role="status">{message}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {content}
  </section>;
}