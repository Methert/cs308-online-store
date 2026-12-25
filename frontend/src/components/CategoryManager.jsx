import { useState } from 'react';
import { formatDate } from '../state/orders.js';
import { useShop } from '../state/ShopContext.jsx';
import { CategoryForm } from './CategoryForm.jsx';

// Categories tab of the management page (Req. 12). A category is a card set.
// The page already has the list for the product form, onChange gives it the new one.
export function CategoryManager({ categories, onChange, onNotify, onError }) {
  const { authorizedRequest } = useShop();
  // null = form closed, 'new' = adding, a category = editing that category
  const [editing, setEditing] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  // CategoryForm waits for this, if it throws the form shows the error
  async function saveCategory(values) {
    if (editing === 'new') {
      const { category } = await authorizedRequest('/categories', { method: 'POST', body: values });
      onChange([...categories, category]);
      onNotify(`${category.name} was added.`);
    } else {
      const { category } = await authorizedRequest(`/categories/${editing.id}`, { method: 'PATCH', body: values });
      onChange(categories.map(item => (item.id === category.id ? category : item)));
      onNotify(`${category.name} was saved.`);
    }
    setEditing(null);
  }

  async function deleteCategory(category) {
    if (!window.confirm(`Delete the category ${category.name}?`)) return;
    setDeletingId(category.id);
    try {
      await authorizedRequest(`/categories/${category.id}`, { method: 'DELETE' });
      onChange(categories.filter(item => item.id !== category.id));
      onNotify(`${category.name} was deleted.`);
    } catch (err) {
      // the server keeps a category that still has cards and says why
      onError(`${category.name}: ${err.message}`);
    } finally {
      setDeletingId(null);
    }
  }

  return <>
    <div className="toolbar">
      <h2>Categories</h2>
      <button className="add" type="button" onClick={() => setEditing('new')}>Add category</button>
    </div>
    {categories.length === 0 ? <div className="empty"><h2>No categories</h2><p>Add the first card set, every product needs one.</p></div>
      : <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <th scope="col">Name</th><th scope="col">Set code</th><th scope="col">Series</th><th scope="col">Released</th>
            <th scope="col" className="number">Cards on sale</th><th scope="col">Actions</th>
          </tr></thead>
          <tbody>
            {categories.map(category => <tr key={category.id}>
              <th scope="row">{category.name}</th>
              <td>{category.setCode ?? '-'}</td>
              <td>{category.series ?? '-'}</td>
              <td>{category.releaseDate ? formatDate(`${category.releaseDate}T00:00:00`) : '-'}</td>
              <td className="number">{category.productCount}</td>
              <td><div className="row-actions">
                <button className="small-button" type="button" onClick={() => setEditing(category)} aria-label={`Edit ${category.name}`}>Edit</button>
                <button className="small-button danger" type="button" disabled={deletingId === category.id} onClick={() => deleteCategory(category)}
                  aria-label={`Delete ${category.name}`}>Delete</button>
              </div></td>
            </tr>)}
          </tbody>
        </table>
      </div>}
    {editing && <CategoryForm key={editing === 'new' ? 'new' : editing.id} category={editing === 'new' ? null : editing}
      onSave={saveCategory} onClose={() => setEditing(null)} />}
  </>;
}
