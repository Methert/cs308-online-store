import { NavLink } from 'react-router';
import { useShop } from '../state/ShopContext.jsx';

// the staff pages of each role, customers and guests have none
const staffLinks = {
  product_manager: [
    { to: '/manage', label: 'Manage products' },
    { to: '/deliveries', label: 'Delivery list' },
  ],
  sales_manager: [
    { to: '/sales', label: 'Discounts & invoices' },
    { to: '/returns', label: 'Return requests' },
    { to: '/revenue', label: 'Revenue' },
  ],
  support_agent: [
    { to: '/support', label: 'Support queue' },
  ],
};

// Bar under the header with the pages of the signed-in staff member.
// NavLink marks the page that is open with aria-current="page".
export function StaffNav() {
  const { user } = useShop();
  const links = staffLinks[user?.role];
  if (!links) return null;
  return <nav className="staff-nav" aria-label="Staff pages">
    <div className="shell staff-nav-inner">
      <span>Staff</span>
      {links.map(link => <NavLink key={link.to} to={link.to}>{link.label}</NavLink>)}
    </div>
  </nav>;
}
