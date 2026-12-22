import { LandingPage } from '@/components/landing-page';
import { planOffers } from '@/lib/plan-offers';

// Rendered per request: prices and the state of the checkout are read from the
// billing service while the server runs, never fixed at build time.
export const dynamic = 'force-dynamic';

export default function HomePage(): React.ReactNode {
  return <LandingPage offers={planOffers()} />;
}
