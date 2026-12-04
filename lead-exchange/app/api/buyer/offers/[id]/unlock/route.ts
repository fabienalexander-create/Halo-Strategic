import { offerActionRoute } from '../../../../../../lib/buyerOfferRoutes';

// Unlock an open offer with one credit. One database transaction; any refusal spends nothing.
export const POST = offerActionRoute('unlock');
