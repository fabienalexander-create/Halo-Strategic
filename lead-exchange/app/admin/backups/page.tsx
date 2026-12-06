import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySessionToken, SESSION_COOKIE_NAME } from '../../../lib/adminSession';
import BackupsPanel from './BackupsPanel';
import AdminLogoutButton from '../AdminLogoutButton';

export default function BackupsPage() {
  const session = verifySessionToken(cookies().get(SESSION_COOKIE_NAME)?.value);
  if (!session) redirect('/admin/login');
  return (
    <section>
      <div className="container">
        <div className="eyebrow">Admin</div>
        <h1 style={{ fontSize: '1.6rem', marginBottom: 20 }}>Backups</h1>
        <BackupsPanel />
        <AdminLogoutButton />
      </div>
    </section>
  );
}
