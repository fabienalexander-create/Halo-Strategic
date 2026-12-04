import { offerActionRoute } from '../../../../../../lib/buyerOfferRoutes';

// "Not for us": decline an open offer, freeing the lead. No reason needed.
export const POST = offerActionRoute('decline');
