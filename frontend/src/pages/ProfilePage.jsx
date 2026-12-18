import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { EmptyState, Loading, RequestError } from '../components/RequestState.jsx';
import { fieldErrors } from '../state/api.js';
import { useShop } from '../state/ShopContext.jsx';

const fields = [
  { name: 'name', label: 'Name', autoComplete: 'name', minLength: 2, maxLength: 100 },
  { name: 'email', label: 'Email address', type: 'email', autoComplete: 'email', maxLength: 254 },
  { name: 'taxId', label: 'Tax ID', inputMode: 'numeric', pattern: '[0-9]{10,11}', maxLength: 11 },
  { name: 'homeAddress', label: 'Home address', autoComplete: 'street-address', minLength: 5, maxLength: 500 },
];

function profileValues(user) {
  return Object.fromEntries(fields.map(({ name }) => [name, user[name] ?? '']));
}

function ProfileForm({ user, updateProfile }) {
  const [values, setValues] = useState(() => profileValues(user));
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const changes = Object.fromEntries(fields.flatMap(({ name }) => {
    const value = values[name].trim();
    return value === (user[name] ?? '') ? [] : [[name, value]];
  }));

  async function save(event) {
    event.preventDefault();
    if (pending.current || !Object.keys(changes).length) return;
    pending.current = true;
    setSaving(true);
    setErrors({});
    setError('');
    setMessage('');
    try {
      setValues(profileValues(await updateProfile(changes)));
      setMessage('Your profile was saved.');
    } catch (failure) {
      setErrors(fieldErrors(failure));
      setError(failure.message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <form className="account-form" onSubmit={save} aria-busy={saving}>
    <fieldset className="account-fields profile-fields" disabled={saving}>
      {fields.map(({ name, label, ...props }) => <div className="account-field" key={name}>
        <label htmlFor={`profile-${name}`}>{label}</label>
        <input id={`profile-${name}`} name={name} {...props} value={values[name]} required={Object.hasOwn(changes, name)}
          aria-invalid={Boolean(errors[name])} aria-describedby={errors[name] ? `profile-${name}-error` : undefined}
          onChange={event => {
            setValues({ ...values, [name]: event.target.value });
            setErrors({ ...errors, [name]: '' });
            setError('');
            setMessage('');
          }} />
        {errors[name] && <p id={`profile-${name}-error`} className="account-error">{errors[name]}</p>}
      </div>)}
      <button className="account-submit" type="submit" disabled={saving || !Object.keys(changes).length}>
        {saving ? 'Saving…' : 'Save profile'}
      </button>
    </fieldset>
    {error && <RequestError message={error} />}
    {message && <p className="save-message" role="status">{message}</p>}
  </form>;
}

export function ProfilePage() {
  const { user, authStatus, retrySession, updateProfile } = useShop();
  return <section className="account" aria-labelledby="profile-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="account-panel">
      <h1 id="profile-title">My profile</h1>
      {authStatus === 'loading' ? <Loading>Loading your profile…</Loading>
        : authStatus === 'error' ? <RequestError message="Your profile could not be loaded." onRetry={retrySession} />
          : user ? <ProfileForm key={user.id} user={user} updateProfile={updateProfile} />
            : <EmptyState title="Sign in to view your profile"><Link className="add" to="/sign-in" state={{ from: '/profile' }}>Sign in</Link></EmptyState>}
    </div>
  </section>;
}
