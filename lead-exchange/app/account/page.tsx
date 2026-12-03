import AccountHome from './AccountHome';

export const dynamic = 'force-dynamic';

export default function AccountPage() {
  return (
    <section>
      <div className="container" style={{ maxWidth: 720 }}>
        <div className="eyebrow">Buyer account</div>
        <AccountHome />
      </div>
    </section>
  );
}
