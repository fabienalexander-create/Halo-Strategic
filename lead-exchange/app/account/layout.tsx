import type { Metadata } from 'next';

// Buyer account area: never indexed by search engines.
export const metadata: Metadata = {
  title: 'Your account | Halo Lead Exchange',
  robots: 'noindex, nofollow',
};

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return children;
}
