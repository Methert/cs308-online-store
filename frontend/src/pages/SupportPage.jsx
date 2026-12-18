import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { claimChat, formatTime, loadAgentQueue, watchAgentQueue } from '../state/support-api.js';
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
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const isAgent = user?.role === 'support_agent';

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

  // a claimed chat leaves the queue of every other support agent
  async function claim(chat) {
    setClaiming(chat.id);
    setMessage('');
    setError('');
    try {
      const claimed = await claimChat(authorizedRequest, chat.id);
      setMessage(`You claimed chat #${claimed.id} with ${claimed.from}. It is now in My chats.`);
    } catch (err) {
      // 409 means another agent was faster (or the chat was closed), the next load takes it off the list
      setError(`Chat #${chat.id}: ${err.message}`);
    } finally {
      setClaiming(null);
      // the queue changed either way, load it again without waiting for the stream
      setReload(count => count + 1);
    }
  }

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (!isAgent) return <section className="page empty">
    <h1>Support agent access required</h1><p>Sign in with a support agent account to open this page.</p>
    {!user && <Link className="secondary" to="/sign-in" state={{ from: '/support' }}>Sign in</Link>}
  </section>;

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
              <th scope="col">Last message</th><th scope="col">Action</th>
            </tr></thead>
            <tbody>
              {resource.waiting.map(chat => <tr key={chat.id}>
                <th scope="row">#{chat.id}</th>
                <td>{formatTime(chat.startedAt)}</td>
                <ChatFrom chat={chat} />
                <td className="message-cell">{messagePreview(chat.lastMessage)}</td>
                <td><button className="small-button" type="button" disabled={claiming === chat.id} onClick={() => claim(chat)}
                  aria-label={`Claim chat #${chat.id} with ${chat.from}`}>Claim</button></td>
              </tr>)}
            </tbody>
          </table>
        </div>}

      <div className="toolbar"><h2>My chats ({resource.active.length})</h2></div>
      {resource.active.length === 0
        ? <p className="toolbar-note">You have no open chats. Claim one from the waiting chats.</p>
        : <div className="table-wrap">
          <table className="data-table" aria-label="My chats">
            <thead><tr>
              <th scope="col">Chat</th><th scope="col">Claimed at</th><th scope="col">From</th><th scope="col">Last message</th>
            </tr></thead>
            <tbody>
              {resource.active.map(chat => <tr key={chat.id}>
                <th scope="row">#{chat.id}</th>
                <td>{formatTime(chat.claimedAt)}</td>
                <ChatFrom chat={chat} />
                <td className="message-cell">{messagePreview(chat.lastMessage)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </>;
  }

  return <section className="page" aria-labelledby="support-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="support-title">Support queue</h1>
        <p>Chats from customers and guests wait here, oldest first. When you claim a chat, it leaves the queue of every other support agent.</p>
      </div>
    </div>
    <p className="toolbar-note" role="status">{liveTexts[live]}</p>
    <p className="save-message" role="status">{message}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {content}
  </section>;
}
