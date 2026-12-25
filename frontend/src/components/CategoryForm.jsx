import { useState } from 'react';
import { fieldErrors } from '../state/api.js';
import { Modal } from './Modal.jsx';

// the form keeps everything as text, the API sends null for an empty field
function categoryToValues(category) {
  return {
    name: category?.name ?? '',
    setCode: category?.setCode ?? '',
    series: category?.series ?? '',
    releaseDate: category?.releaseDate ?? '',
    description: category?.description ?? '',
  };
}

// Add or edit one category. category is null when adding a new one.
// onSave sends the category to the server, the form waits for it (like ProductForm).
export function CategoryForm({ category, onSave, onClose }) {
  const [values, setValues] = useState(categoryToValues(category));
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);

  function updateValue(event) {
    setValues({ ...values, [event.target.name]: event.target.value });
  }

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    if (!values.name.trim()) {
      setErrors(['Name is required.']);
      return;
    }
    setErrors([]);
    setSaving(true);
    try {
      // the server saves empty text as null, but an empty date has to be null already
      await onSave({ ...values, releaseDate: values.releaseDate || null });
    } catch (error) {
      const messages = Object.values(fieldErrors(error));
      setErrors(messages.length > 0 ? messages : [error.message]);
      setSaving(false);
    }
  }

  return <Modal open onClose={onClose} titleId="category-form-title" className="product-form-dialog">
    <button className="close" type="button" onClick={onClose} aria-label="Close category form">×</button>
    <h2 id="category-form-title">{category ? `Edit ${category.name}` : 'Add a category'}</h2>
    <form onSubmit={submit} noValidate>
      {errors.length > 0 && <ul className="form-errors" role="alert">
        {errors.map(error => <li key={error}>{error}</li>)}
      </ul>}
      <div className="form-grid">
        <div className="account-field">
          <label htmlFor="category-name">Name</label>
          <input id="category-name" name="name" value={values.name} onChange={updateValue} />
        </div>
        <div className="account-field">
          <label htmlFor="category-set-code">Set code (optional)</label>
          <input id="category-set-code" name="setCode" placeholder="sv03.5" value={values.setCode} onChange={updateValue} />
        </div>
        <div className="account-field">
          <label htmlFor="category-series">Series (optional)</label>
          <input id="category-series" name="series" placeholder="Scarlet & Violet" value={values.series} onChange={updateValue} />
        </div>
        <div className="account-field">
          <label htmlFor="category-release-date">Release date (optional)</label>
          <input id="category-release-date" name="releaseDate" type="date" value={values.releaseDate} onChange={updateValue} />
        </div>
        <div className="account-field wide">
          <label htmlFor="category-description">Description (optional)</label>
          <textarea id="category-description" name="description" value={values.description} onChange={updateValue} />
        </div>
      </div>
      <div className="form-actions">
        <button className="secondary" type="button" onClick={onClose}>Cancel</button>
        <button className="add" type="submit" disabled={saving}>{category ? 'Save changes' : 'Add category'}</button>
      </div>
    </form>
  </Modal>;
}
