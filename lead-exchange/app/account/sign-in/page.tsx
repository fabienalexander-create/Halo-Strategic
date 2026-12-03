import SignInForm from './SignInForm';

export const dynamic = 'force-dynamic';

export default function SignInPage({ searchParams }: { searchParams: { [key: string]: string | string[] | undefined } }) {
  const token = typeof searchParams.token === 'string' ? searchParams.token : null;
  const signedOut = searchParams.signed_out === '1';
  return (
    <section>
      <div className="container" style={{ maxWidth: 520 }}>
        <div className="eyebrow">Buyer account</div>
        <SignInForm token={token} signedOut={signedOut} />
      </div>
    </section>
  );
}
