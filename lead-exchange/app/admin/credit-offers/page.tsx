import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySessionToken, SESSION_COOKIE_NAME } from '../../../lib/adminSession';
import CreditOffersPanel from './CreditOffersPanel';
import AdminLogoutButton from '../AdminLogoutButton';

export default function CreditOffersPage() {
  const session = verifySessionToken(cookies().get(SESSION_COOKIE_NAME)?.value);
  if (!session) redirect('/admin/login');
  return (
    <section>
      <div className="container">
        <div className="eyebrow">Admin</div>
        <h1 style={{ fontSize: '1.6rem', marginBottom: 20 }}>Dashboard offers</h1>
        <CreditOffersPanel />
        <AdminLogoutButton />
      </div>
    </section>
  );
}
